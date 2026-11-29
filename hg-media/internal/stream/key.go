package stream

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// KeyStore holds the RTMP stream key PRISM sends with. Only its SHA-256 is
// kept, in a file, so the key is shown once when it is made: whoever loses it
// makes a new one, which replaces the old.
type KeyStore struct {
	Path string // empty: kept in memory only (tests)

	mu      sync.Mutex
	hash    []byte
	created time.Time
}

type keyFile struct {
	SHA256    string    `json:"sha256"`
	CreatedAt time.Time `json:"created_at"`
}

// LoadKeyStore reads the key's hash from path, if one was made.
func LoadKeyStore(path string) (*KeyStore, error) {
	k := &KeyStore{Path: path}
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return k, nil
	}
	if err != nil {
		return nil, err
	}
	var f keyFile
	if err := json.Unmarshal(raw, &f); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	if k.hash, err = hex.DecodeString(f.SHA256); err != nil || len(k.hash) != sha256.Size {
		return nil, fmt.Errorf("%s: bad sha256", path)
	}
	k.created = f.CreatedAt
	return k, nil
}

// Info says whether a key exists and when it was made.
func (k *KeyStore) Info() (bool, time.Time) {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.hash != nil, k.created
}

// New makes a key, replacing the old one, and returns it: the only time it
// is seen.
func (k *KeyStore) New(now time.Time) (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	key := hex.EncodeToString(b)
	sum := sha256.Sum256([]byte(key))
	if k.Path != "" {
		raw, _ := json.Marshal(keyFile{SHA256: hex.EncodeToString(sum[:]), CreatedAt: now.UTC()})
		if err := os.MkdirAll(filepath.Dir(k.Path), 0o700); err != nil {
			return "", err
		}
		tmp := k.Path + ".tmp"
		if err := os.WriteFile(tmp, raw, 0o600); err != nil {
			return "", err
		}
		if err := os.Rename(tmp, k.Path); err != nil {
			return "", err
		}
	}
	k.mu.Lock()
	k.hash, k.created = sum[:], now.UTC()
	k.mu.Unlock()
	return key, nil
}

// Check reports whether key is the current one.
func (k *KeyStore) Check(key string) bool {
	sum := sha256.Sum256([]byte(key))
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.hash != nil && subtle.ConstantTimeCompare(sum[:], k.hash) == 1
}
