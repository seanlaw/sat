import { useState } from "react";
import { signIn } from "../account";
import { Bubbles } from "./Login";

/** Comes before the password, so that each student's progress is kept apart. */
export function SignIn({ problem }: { problem: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <main className="login">
      <Bubbles />
      <h1>SAT quiz</h1>
      <p className="muted">Sign in, so that your progress is kept apart from everyone else’s.</p>
      <p className="error" role="alert">
        {problem}
      </p>
      <button
        className="primary full"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          signIn();
        }}
      >
        Sign in with Google
      </button>
    </main>
  );
}
