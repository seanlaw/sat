import type { Plan } from "./picker";
import type { Stroke } from "./Drawing";
import type { Span } from "./spans";

export interface Quiz {
  /** The questions so far. The last one is not answered yet, unless the quiz is over. */
  ids: string[];
  /** How to choose more questions. Without it, `ids` is the whole quiz. */
  plan?: Plan;
  /** Places in `ids` of questions that came back because they were missed long ago. */
  revisits?: number[];
  /** Answers checked so far, in order. "" means "I don't know". */
  given: string[];
  /** Time spent so far on the question at hand, in milliseconds. */
  spent?: number;
  /** Picked or typed for the question at hand, but not checked yet. */
  draft?: string;
  /** Scratch notes by question. Those of earlier questions are dropped, as there is no way back to them. */
  notes?: Record<string, string>;
  drawings?: Record<string, Stroke[]>;
  highlights?: Record<string, Span[]>;
}

/** An answer the user gave. */
export interface Past {
  id: string;
  at: number;
  /** "" means "I don't know". */
  given: string;
}

/** What the app needs to go on: a student's own device reads it back. */
export interface Progress {
  /** Whether the latest answer to each question was correct. */
  results: Record<string, boolean>;
  /** Every answer, oldest first, for looking back. Missing for questions answered before this was kept. */
  past?: Past[];
  /**
   * Questions saved for later, with the time in milliseconds. A negative time is when one was taken off the
   * list, so that another device does not bring it back.
   */
  later?: Record<string, number>;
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
  const past = new Map([...(older.past ?? []), ...(newer.past ?? [])].map((p) => [`${p.id} ${p.at}`, p]));
  const later = { ...older.later };
  for (const [id, at] of Object.entries(newer.later ?? {}))
    if (Math.abs(at) >= Math.abs(later[id] ?? 0)) later[id] = at;
  return {
    ...newer,
    later,
    results: { ...older.results, ...newer.results },
    past: [...past.values()].sort((a, b) => a.at - b.at).slice(-MOST),
  };
}

/** Saves a question for later, or takes it off the list. */
export function toggleLater(later: Progress["later"] = {}, id: string) {
  return { ...later, [id]: later[id] > 0 ? -Date.now() : Date.now() };
}

/** The ones saved for later, the latest first. */
export const savedForLater = ({ later = {} }: Progress) =>
  Object.keys(later)
    .filter((id) => later[id] > 0)
    .sort((a, b) => later[b] - later[a]);

const MOST = 5000; // answers to look back on, so that they always fit in the database

export const remember = (past: Past[] | undefined, answer: Past) => [...(past ?? []), answer].slice(-MOST);

/** Each answered question once, the latest first, with all answers to it, also the latest first. */
export function historyOf({ results, past = [] }: Progress) {
  const byQuestion = new Map<string, Past[]>();
  for (const answer of past.toReversed()) byQuestion.set(answer.id, [...(byQuestion.get(answer.id) ?? []), answer]);
  for (const id of Object.keys(results)) if (!byQuestion.has(id)) byQuestion.set(id, []);
  return [...byQuestion].map(([id, answers]) => ({ id, correct: results[id], answers }));
}
