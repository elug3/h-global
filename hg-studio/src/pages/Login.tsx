import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { api, call, errorText } from "../api/client";
import { t } from "../i18n/ko";

/** A same-site path to return to after sign-in; anything else goes to the live page. */
function nextPath(raw: string | null): string {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/live";
}

export default function Login() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = nextPath(params.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The form is in the first HTML. Keep it inert until hydration so a click
  // cannot submit the empty document form before this handler exists.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await call(api.POST("/studio-api/auth/login", { body: { email, password } }));
      navigate(next, { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form className="card login-card" onSubmit={submit}>
        <div className="brand">
          <span className="brand-mark">HG</span>
          <h1>{t.login.title}</h1>
        </div>
        <label className="field">
          <span>{t.login.email}</span>
          <input type="email" autoComplete="username" required disabled={!ready} value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>{t.login.password}</span>
          <input
            type="password"
            autoComplete="current-password"
            required
            disabled={!ready}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary btn-full" disabled={!ready || busy}>
          {busy ? t.login.submitting : t.login.submit}
        </button>
        <p className="muted small">{t.login.hint}</p>
      </form>
    </div>
  );
}
