// Keeps progress on the device and, for a signed-in student, online too. Everything is encrypted with the
// key of the questions before it is stored in either place.
import type { Account } from "./account";
import * as cloud from "./cloud";
import { decrypt, encrypt } from "./crypto";
import { merge, NO_PROGRESS, type Attempt, type Progress } from "./progress";
import { triedAt } from "./tries";
import type { Vault } from "./vault";

/** Also the place of progress from before there were accounts. */
const DEVICE = "sat-quiz-progress";
const PAUSE = 5_000; // between two online saves
const RETRY = 30_000;
const LARGEST = 900_000; // characters; the database takes 1 MiB

export interface Store {
  load(): Promise<Progress>;
  /** Saves on the device at once and online soon after. */
  save(progress: Progress): void;
  /** Adds an answer to the student's log. */
  record(attempt: Attempt): void;
  /** Sends now whatever is waiting to be saved online. */
  flush(): Promise<void>;
}

export async function seal(vault: Vault, value: unknown) {
  const file = await encrypt(vault.key, vault.salt, new TextEncoder().encode(JSON.stringify(value)));
  let text = "";
  for (const byte of file) text += String.fromCharCode(byte);
  return btoa(text);
}

export async function unseal<T>(vault: Vault, sealed: string): Promise<T> {
  const file = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(await decrypt(vault.key, file)));
}

/** Leaves out a quiz with questions that no longer exist. */
function usable(vault: Vault, progress: Progress): Progress {
  return progress.quiz?.ids.every((id) => vault.questions.has(id)) ? progress : { ...progress, quiz: null };
}

/** One place in the browser's storage. */
function place<T>(vault: Vault, name: string) {
  let last: Promise<void> = Promise.resolve();
  return {
    async read(): Promise<T | null> {
      try {
        const stored = localStorage.getItem(name);
        return stored ? await unseal<T>(vault, stored) : null;
      } catch {
        return null; // saved with another password, or storage is off
      }
    },
    /** Saves one at a time, so that an older state never replaces a newer one. */
    write(value: T | null) {
      last = last.then(async () => {
        try {
          if (value === null) localStorage.removeItem(name);
          else localStorage.setItem(name, await seal(vault, value));
        } catch {
          // Storage is full or off: the quiz still works, but is not remembered here.
        }
      });
      return last;
    },
  };
}

export function deviceStore(vault: Vault): Store {
  const here = place<Progress>(vault, DEVICE);
  return {
    load: async () => usable(vault, (await here.read()) ?? NO_PROGRESS),
    save: (progress) => void here.write(progress),
    record: () => {}, // there is nobody to show statistics to
    flush: async () => {},
  };
}

/** Answers that belong in one document of the student's log. */
interface Batch {
  id: string;
  attempts: Attempt[];
}

const newBatch = (): Batch => ({ id: crypto.randomUUID(), attempts: [] });

export function onlineStore(vault: Vault, account: Account): Store {
  const path = `students/${account.uid}`;
  const here = place<Progress>(vault, `${DEVICE}:${account.uid}`);
  const unsent = place<Batch>(vault, `${DEVICE}:${account.uid}:log`); // until it is online
  let version: string | null = null; // of the online copy
  let others: Progress = NO_PROGRESS; // what other devices saved
  let waiting: Progress | null = null;
  let batch = newBatch();
  let sent = 0; // answers of the batch that are online
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy: Promise<void> | null = null;

  async function download() {
    const found = await cloud.read(account, path);
    version = found?.version ?? null;
    if (!found?.fields.progress) return NO_PROGRESS;
    return unseal<Progress>(vault, found.fields.progress).catch(() => NO_PROGRESS); // saved with another password
  }

  async function sendProgress(progress: Progress) {
    for (let tries = 0; ; tries++) {
      let whole = merge(others, progress);
      let sealed = await seal(vault, whole);
      if (sealed.length > LARGEST && whole.quiz) {
        whole = { ...whole, quiz: { ...whole.quiz, notes: {}, drawings: {} } }; // these stay on the device
        sealed = await seal(vault, whole);
      }
      try {
        const fields = { name: account.name, email: account.email, progress: sealed };
        version = (await cloud.write(account, path, fields, version)).version;
        return;
      } catch (error) {
        if (!(error instanceof cloud.Conflict) || tries === 3) throw error;
        others = merge(others, await download()); // another device saved in between
      }
    }
  }

  async function sendLog() {
    const count = batch.attempts.length;
    if (count === sent) return;
    // Replaces the document, which holds only answers from this device since it was unlocked.
    await cloud.write(account, `${path}/log/${batch.id}`, { answers: await seal(vault, batch.attempts) });
    sent = count;
    if (batch.attempts.length === count) await unsent.write(null);
  }

  async function push() {
    clearTimeout(timer);
    timer = undefined;
    while (waiting || batch.attempts.length > sent) {
      const next = waiting;
      waiting = null;
      try {
        await sendLog();
        if (next) await sendProgress(next);
      } catch {
        waiting ??= next;
        timer = setTimeout(flush, RETRY); // no connection, most likely
        return;
      }
    }
  }

  function flush() {
    busy ??= push().finally(() => (busy = null));
    return busy;
  }

  return {
    async load() {
      const saved = (await here.read()) ?? NO_PROGRESS;
      const left = await unsent.read();
      if (left) batch = left;
      try {
        others = await download();
      } catch (error) {
        if (error instanceof cloud.NotApproved) throw error;
        waiting = saved; // no connection: go on with what is on the device
      }
      if ((saved.saved ?? 0) > (others.saved ?? 0)) waiting = saved;
      if (waiting || left) timer = setTimeout(flush, 0);
      return usable(vault, merge(others, saved));
    },
    save(progress) {
      void here.write(progress);
      waiting = progress;
      timer ??= setTimeout(flush, PAUSE);
    },
    record(attempt) {
      batch.attempts.push(attempt);
      void unsent.write(batch);
      timer ??= setTimeout(flush, PAUSE);
    },
    flush,
  };
}

// --- progress from before there were accounts ---

const asked = (account: Account) => `${DEVICE}:${account.uid}:asked`;

/** Such progress, if there is any on this device and the student was not asked about it yet. */
export async function unclaimed(vault: Vault, account: Account) {
  if (localStorage.getItem(asked(account))) return null;
  const progress = await place<Progress>(vault, DEVICE).read();
  return progress && Object.keys(progress.results).length ? usable(vault, progress) : null;
}

/** Remembers whether that progress is this student's. If so, nobody else is asked. */
export function settleClaim(account: Account, theirs: boolean) {
  localStorage.setItem(asked(account), "1");
  if (theirs) localStorage.removeItem(DEVICE);
}

// --- for the administrator ---

export interface Student {
  email: string;
  admin: boolean;
  /** Missing until they first sign in. */
  uid?: string;
  name?: string;
}

/** Everyone who is approved. */
export async function students(account: Account): Promise<Student[]> {
  const [allowed, known] = await Promise.all([cloud.list(account, "allowed"), cloud.list(account, "students")]);
  const byEmail = new Map(known.map((s) => [s.fields.email.toLowerCase(), s]));
  return allowed
    .map((entry): Student => {
      const student = byEmail.get(entry.id);
      return { email: entry.id, admin: entry.fields.role === "admin", uid: student?.id, name: student?.fields.name };
    })
    .sort((a, b) => (a.name ?? a.email).localeCompare(b.name ?? b.email));
}

export interface Log {
  attempts: Attempt[];
  /** Times of wrong quiz passwords. */
  tries: number[];
}

export async function logOf(vault: Vault, account: Account, uid: string): Promise<Log> {
  const tries: number[] = [];
  const batches: Promise<Attempt[]>[] = [];
  for (const { fields } of await cloud.list(account, `students/${uid}/log`)) {
    const at = triedAt(fields.answers);
    if (at !== null) tries.push(at);
    else batches.push(unseal<Attempt[]>(vault, fields.answers).catch(() => [])); // saved with another password
  }
  const attempts = (await Promise.all(batches)).flat();
  return { attempts: attempts.sort((a, b) => a.at - b.at), tries: tries.sort((a, b) => a - b) };
}

export const approve = (account: Account, email: string) =>
  cloud.write(account, `allowed/${encodeURIComponent(email.trim().toLowerCase())}`, { role: "student" }, null);

export const disapprove = (account: Account, email: string) =>
  cloud.remove(account, `allowed/${encodeURIComponent(email)}`);

/** Whether the account is the administrator's. Throws NotApproved if it is on no list. */
export async function isAdmin(account: Account) {
  const entry = await cloud.read(account, `allowed/${encodeURIComponent(account.email.toLowerCase())}`);
  if (!entry) throw new cloud.NotApproved();
  return entry.fields.role === "admin";
}
