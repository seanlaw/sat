import type { Progress } from "./progress";
import type { Difficulty, Question, Section } from "./questions";

export interface Filter {
  section: Section;
  /** "" for all, "domain:…" or "skill:…" */
  topic: string;
  difficulty: Difficulty | "";
  missedOnly: boolean;
}

/** How a quiz goes on: each question is chosen when the one before it was answered. */
export interface Plan {
  filter: Filter;
  /** The number of questions, or 0 for no limit. */
  total: number;
}

export function matching(questions: Iterable<Question>, filter: Filter, progress: Progress) {
  return [...questions].filter(
    (q) =>
      q.section === filter.section &&
      (!filter.topic || filter.topic === `domain:${q.domain}` || filter.topic === `skill:${q.skill}`) &&
      (!filter.difficulty || filter.difficulty === q.difficulty) &&
      (!filter.missedOnly || progress.results[q.id] === false),
  );
}

/** The scores of each difficulty, as set in src/difficulty.py. A quiz moves up and down within them. */
const RANGES: Record<Difficulty | "", [low: number, high: number]> = {
  "": [1, 99],
  Easy: [1, 33],
  Medium: [34, 66],
  Hard: [67, 99],
};

/** A quiz starts a little below the middle: for all difficulties, with one of the harder Easy questions. */
const START = 0.3;

/**
 * The part of the range to move after an answer. Short quizzes take bigger steps, so that they too can
 * reach the hardest questions.
 */
const stepFor = (total: number) => (total ? Math.min(0.2, Math.max(0.08, 1 / total)) : 0.08);

/**
 * Picks the question to ask after those in `asked`, or none if nothing matches. New questions come first,
 * then missed ones, then ones already answered correctly. None comes back before all others were asked.
 * A right answer leads to a harder question and a wrong one to an easier one, by their scores and within the
 * chosen difficulty.
 */
export function pickNext(all: Map<string, Question>, plan: Plan, asked: string[], progress: Progress) {
  const pool = matching(all.values(), plan.filter, progress);
  const times = new Map<string, number>();
  for (const id of asked) times.set(id, (times.get(id) ?? 0) + 1);

  const last = all.get(asked[asked.length - 1]);
  const direction = last && (progress.results[last.id] ? 1 : -1);
  const [low, high] = RANGES[plan.filter.difficulty];
  const width = high - low + 1;
  const target = last
    ? Math.min(high, Math.max(low, last.score + direction! * stepFor(plan.total) * width))
    : low + START * width;

  const cost = (q: Question) => {
    let sum = 100 * (times.get(q.id) ?? 0) + (q === last ? 50 : 0);
    if (q.id in progress.results) sum += progress.results[q.id] ? 30 : 15;
    sum += Math.abs(q.score - target);
    if (last && (q.score - last.score) * direction! <= 0) sum += 20;
    return sum;
  };
  const costs = pool.map(cost);
  const lowest = Math.min(...costs);
  const good = pool.filter((_, i) => costs[i] <= lowest + width / 20); // some variety among about equally good ones
  return good[Math.floor(Math.random() * good.length)]?.id;
}
