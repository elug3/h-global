package stream

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// ErrBadYouTubeKey means the text is not shaped like a YouTube stream key.
var ErrBadYouTubeKey = errors.New("not a YouTube stream key")

var youtubeKeyPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{8,128}$`)

// YouTubeKeyStore holds the channel's YouTube stream key, entered once in
// Studio. Unlike the RTMP key it is kept as it is, because hg-media must send
// it to YouTube; the file is readable by hg-media only, and the API only ever
// shows its last four characters.
type YouTubeKeyStore struct {
	Path string // empty: kept in memory only (tests)

	mu    sync.Mutex
	key   string
	saved time.Time
}

type youtubeKeyFile struct {
	Key     string    `json:"stream_key"`
	SavedAt time.Time `json:"saved_at"`
}

// YouTubeKeyInfo is what Studio may see about the key.
type YouTubeKeyInfo struct {
	Set     bool       `json:"set"`
	Hint    string     `json:"hint"` // the last four characters, e.g. "…a1b2"
	SavedAt *time.Time `json:"saved_at"`
}

// LoadYouTubeKeyStore reads the key from path, if one was saved.
func LoadYouTubeKeyStore(path string) (*YouTubeKeyStore, error) {
	k := &YouTubeKeyStore{Path: path}
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return k, nil
	}
	if err != nil {
		return nil, err
	}
	var f youtubeKeyFile
	if err := json.Unmarshal(raw, &f); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	k.key, k.saved = f.Key, f.SavedAt
	return k, nil
}

// Get returns the key, or "" when none is saved.
func (k *YouTubeKeyStore) Get() string {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.key
}

// Info describes the key without revealing it.
func (k *YouTubeKeyStore) Info() YouTubeKeyInfo {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.key == "" {
		return YouTubeKeyInfo{}
	}
	at := k.saved
	return YouTubeKeyInfo{Set: true, Hint: "…" + k.key[len(k.key)-4:], SavedAt: &at}
}

// Set saves key, replacing any other; "" removes it.
func (k *YouTubeKeyStore) Set(key string, now time.Time) error {
	key = strings.TrimSpace(key)
	if key != "" && !youtubeKeyPattern.MatchString(key) {
		return ErrBadYouTubeKey
	}
	if k.Path != "" {
		if key == "" {
			if err := os.Remove(k.Path); err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
		} else {
			raw, _ := json.Marshal(youtubeKeyFile{Key: key, SavedAt: now.UTC()})
			if err := os.MkdirAll(filepath.Dir(k.Path), 0o700); err != nil {
				return err
			}
			tmp := k.Path + ".tmp"
			if err := os.WriteFile(tmp, raw, 0o600); err != nil {
				return err
			}
			if err := os.Rename(tmp, k.Path); err != nil {
				return err
			}
		}
	}
	k.mu.Lock()
	k.key, k.saved = key, now.UTC()
	k.mu.Unlock()
	return nil
}
