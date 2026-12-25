import type { Progress } from "./progress";
import type { Difficulty, Question, Section } from "./questions";

export interface Filter {
  section: Section;
  /** "" for all, "domain:…" or "skill:…" */
  topic: string;
  difficulty: Difficulty | "";
  missedOnly: boolean;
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

function shuffle<T>(items: T[]) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** New questions come first, then missed ones, then ones already answered correctly. */
export function pick(pool: Question[], count: number, progress: Progress) {
  const rank = (q: Question) => ({ undefined: 0, false: 1, true: 2 })[String(progress.results[q.id])] ?? 0;
  return shuffle([...pool])
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, count)
    .map((q) => q.id);
}
