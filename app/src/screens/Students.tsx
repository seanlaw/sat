import { useCallback, useContext, useEffect, useState } from "react";
import type { Account } from "../account";
import { Conflict } from "../cloud";
import { VaultContext } from "../context";
import type { Attempt } from "../progress";
import { approve, disapprove, logOf, students, type Log, type Student } from "../store";
import { StatsScreen } from "./Stats";

interface Row extends Student, Log {}

const PROBLEM = "That didn’t work. Check your connection and try again.";

/** For the administrator only. The database gives this to no other account. */
export function Students(props: { account: Account; flush: () => Promise<void>; onHome: () => void }) {
  const { account, flush } = props;
  const vault = useContext(VaultContext)!;
  const [rows, setRows] = useState<Row[] | null>(null);
  const [problem, setProblem] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Row | null>(null);

  const load = useCallback(async () => {
    await flush(); // the administrator's own answers count too
    const all = await students(account);
    setRows(
      await Promise.all(
        all.map(async (s) => ({ ...s, ...(s.uid ? await logOf(vault, account, s.uid) : { attempts: [], tries: [] }) })),
      ),
    );
  }, [account, vault, flush]);

  const attempt = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem("");
    try {
      await action();
      await load();
    } catch (error) {
      setProblem(error instanceof Conflict ? "That account is already on the list." : PROBLEM);
    }
    setBusy(false);
  };

  useEffect(() => {
    void attempt(async () => {});
  }, [load]);

  if (open) return <StatsScreen name={open.name ?? open.email} attempts={open.attempts} tries={open.tries} onBack={() => setOpen(null)} />;

  return (
    <div className="screen">
      <header className="bar">
        <h1>Students</h1>
        <button className="small" onClick={props.onHome}>
          Back
        </button>
      </header>
      <main className="scroll">
        {!rows && !problem && <p className="muted">Loading…</p>}
        <ul className="students">
          {rows?.map((s) => (
            <li key={s.email}>
              <button className="student" disabled={!s.attempts.length && !s.tries.length} onClick={() => setOpen(s)}>
                <strong>{s.name ?? s.email}</strong>
                <small>
                  {s.name && s.name !== s.email && <>{s.email}<br /></>}
                  {!s.uid ? "Has not signed in yet" : s.attempts.length ? summary(s.attempts) : "No answers yet"}
                  {s.tries.length > 0 && <><br />{`${s.tries.length} wrong password${s.tries.length === 1 ? "" : "s"}`}</>}
                </small>
              </button>
              {s.admin ? (
                <small>Administrator</small>
              ) : (
                <button
                  className="small"
                  disabled={busy}
                  aria-label={`Remove ${s.email}`}
                  onClick={() =>
                    confirm(`Remove ${s.email}? They can no longer sign in. Their answers are kept.`) &&
                    void attempt(() => disapprove(account, s.email))
                  }
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        <form
          className="add"
          onSubmit={(event) => {
            event.preventDefault();
            void attempt(async () => {
              await approve(account, email);
              setEmail("");
            });
          }}
        >
          <label htmlFor="email">Add a student by their Google account</label>
          <div>
            <input
              id="email"
              type="email"
              required
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              placeholder="name@gmail.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button className="primary" disabled={busy || !email.trim()}>
              Add
            </button>
          </div>
        </form>
        <p className="error" role="alert">
          {problem}
        </p>
      </main>
    </div>
  );
}

function summary(attempts: Attempt[]) {
  const last = attempts[attempts.length - 1].at;
  const count = `${attempts.length} answer${attempts.length === 1 ? "" : "s"}`;
  return last ? `${count}, last on ${new Date(last).toLocaleDateString(undefined, { dateStyle: "medium" })}` : count;
}
