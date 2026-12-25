import type { Plan } from "./picker";
import type { Stroke } from "./Drawing";

export interface Quiz {
  /** The questions so far. The last one is not answered yet, unless the quiz is over. */
  ids: string[];
  /** How to choose more questions. Without it, `ids` is the whole quiz. */
  plan?: Plan;
  /** Answers checked so far, in order. "" means "I don't know". */
  given: string[];
  /** Time spent so far on the question at hand, in milliseconds. */
  spent?: number;
  /** Picked or typed for the question at hand, but not checked yet. */
  draft?: string;
  /** Scratch notes by question. Those of earlier questions are dropped, as there is no way back to them. */
  notes?: Record<string, string>;
  drawings?: Record<string, Stroke[]>;
}

/** What the app needs to go on: a student's own device reads it back. */
export interface Progress {
  /** Whether the latest answer to each question was correct. */
  results: Record<string, boolean>;
  /** The quiz to continue, if one is unfinished. */
  quiz: Quiz | null;
  /** When it was last changed, in milliseconds. */
  saved?: number;
}

export const NO_PROGRESS: Progress = { results: {}, quiz: null };

/** One checked answer, for the statistics. A student's device only sends these and cannot read them back. */
export interface Attempt {
  id: string;
  /** Clock time in milliseconds, or 0 if it was answered before there were accounts. */
  at: number;
  correct: boolean;
  /** "" means "I don't know". */
  given?: string;
  /** Time the question was on the screen. */
  seconds?: number;
}

/** Joins what two devices saved: the results of both, and the quiz of the one used last. */
export function merge(a: Progress, b: Progress): Progress {
  const [older, newer] = (a.saved ?? 0) <= (b.saved ?? 0) ? [a, b] : [b, a];
  return { ...newer, results: { ...older.results, ...newer.results } };
}
