import { useEffect, useRef, useState } from "react";
import { WrongPassword } from "../crypto";
import { preload } from "../vault";

export function Login({ onSubmit }: { onSubmit: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    preload().catch(() => {}); // reported at login, if it still fails then
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!password) {
      setError("Enter the password.");
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSubmit(password);
    } catch (e) {
      setBusy(false);
      setError(
        e instanceof WrongPassword
          ? "That password isn’t right. Try again."
          : "The questions couldn’t be loaded. Check your connection and try again.",
      );
      input.current?.focus();
    }
  }

  return (
    <main className="login">
      <div className="bubbles" aria-hidden="true">
        <span>S</span>
        <span>A</span>
        <span>T</span>
      </div>
      <h1>SAT quiz</h1>
      <p className="muted">The questions are encrypted. Enter the password to open them.</p>
      <form onSubmit={submit}>
        {/* Lets a password manager save the password under a name. */}
        <input type="text" name="username" autoComplete="username" value="SAT quiz" readOnly hidden />
        <label htmlFor="password">Password</label>
        <div className="password">
          <input
            ref={input}
            id="password"
            type={visible ? "text" : "password"}
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!error}
            aria-describedby="login-error"
          />
          <button type="button" className="quiet" onClick={() => setVisible(!visible)}>
            {visible ? "Hide" : "Show"}
          </button>
        </div>
        <p id="login-error" className="error" role="alert">
          {error}
        </p>
        <button className="primary" disabled={busy}>
          {busy ? "Unlocking…" : "Unlock"}
        </button>
      </form>
    </main>
  );
}
