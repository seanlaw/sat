// Progress stays on the device, encrypted with the same key as the questions.
import type { Plan } from "./picker";
import type { Stroke } from "./Drawing";
import { decrypt, encrypt } from "./crypto";
import type { Vault } from "./vault";

const STORE = "sat-quiz-progress";

export interface Quiz {
  /** The questions so far. The last one is not answered yet, unless the quiz is over. */
  ids: string[];
  /** How to choose more questions. Without it, `ids` is the whole quiz. */
  plan?: Plan;
  /** Answers checked so far, in order. "" means "I don't know". */
  given: string[];
  /** Picked or typed for the question at hand, but not checked yet. */
  draft?: string;
  /** Scratch notes by question. Those of earlier questions are dropped, as there is no way back to them. */
  notes?: Record<string, string>;
  drawings?: Record<string, Stroke[]>;
}

export interface Progress {
  /** Whether the latest answer to each question was correct. */
  results: Record<string, boolean>;
  /** The quiz to continue, if one is unfinished. */
  quiz: Quiz | null;
}

export const NO_PROGRESS: Progress = { results: {}, quiz: null };

export async function loadProgress(vault: Vault): Promise<Progress> {
  try {
    const stored = localStorage.getItem(STORE);
    if (!stored) return NO_PROGRESS;
    const file = Uint8Array.from(atob(stored), (c) => c.charCodeAt(0));
    const progress: Progress = JSON.parse(new TextDecoder().decode(await decrypt(vault.key, file)));
    const known = progress.quiz?.ids.every((id) => vault.questions.has(id));
    return { results: progress.results, quiz: known ? progress.quiz : null };
  } catch {
    return NO_PROGRESS; // saved with another password, or storage is off
  }
}

let last: Promise<void> = Promise.resolve();

/** Saves one at a time, so that an older state never replaces a newer one. */
export function saveProgress(vault: Vault, progress: Progress) {
  last = last.then(async () => {
    try {
      const file = await encrypt(vault.key, vault.salt, new TextEncoder().encode(JSON.stringify(progress)));
      let text = "";
      for (const byte of file) text += String.fromCharCode(byte);
      localStorage.setItem(STORE, btoa(text));
    } catch {
      // Storage is full or off: the quiz still works, but is not remembered.
    }
  });
  return last;
}
