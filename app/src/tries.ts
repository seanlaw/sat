// Wrong quiz passwords, for the administrator: who and when, never what was typed.
import type { Account } from "./account";
import * as cloud from "./cloud";

/**
 * They go into the student's log, which only the administrator can read (see firestore.rules). Unlike
 * answers they are not encrypted, because there is no key without the right password.
 */
const MARK = "wrong password at ";
const MOST = 100; // waiting to be sent

interface Try {
  id: string;
  at: number;
}

const waiting = (account: Account) => `sat-quiz-tries:${account.uid}`;

function read(account: Account): Try[] {
  try {
    return JSON.parse(localStorage.getItem(waiting(account)) ?? "[]");
  } catch {
    return [];
  }
}

function keep(account: Account, tries: Try[]) {
  try {
    if (tries.length) localStorage.setItem(waiting(account), JSON.stringify(tries.slice(-MOST)));
    else localStorage.removeItem(waiting(account));
  } catch {
    // Storage is full or off.
  }
}

export function noteWrongPassword(account: Account) {
  keep(account, [...read(account), { id: crypto.randomUUID(), at: Date.now() }]);
  return sendTries(account);
}

/** Sends what is waiting. Without a connection it stays on the device until the next time. */
export async function sendTries(account: Account) {
  const tries = read(account);
  if (!tries.length) return;
  try {
    // Someone who never got in has no entry yet, and the administrator could not tell whose tries these are.
    await cloud
      .write(account, `students/${account.uid}`, { name: account.name, email: account.email, progress: "" }, null)
      .catch((error) => {
        if (!(error instanceof cloud.Conflict)) throw error; // there is one already
      });
    for (const { id, at } of tries) {
      await cloud.write(account, `students/${account.uid}/log/${id}`, { answers: MARK + at });
      keep(
        account,
        read(account).filter((t) => t.id !== id),
      );
    }
  } catch {
    // No connection, or not an approved account.
  }
}

/** The time of a wrong password, if this entry of the log is about one. */
export function triedAt(entry: string): number | null {
  const at = entry.startsWith(MARK) ? Number(entry.slice(MARK.length)) : NaN;
  return Number.isFinite(at) ? at : null;
}
