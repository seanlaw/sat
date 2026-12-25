import type { Attempt } from "./progress";
import type { Difficulty, Question, Section } from "./questions";

/** Seconds per question on the digital SAT: 70 minutes for 44 questions and 64 minutes for 54. */
export const PACE: Record<Section, number> = { math: 95, reading_writing: 71 };

/** Fewer answers than this say little about a topic. */
export const ENOUGH = 3;

export interface Tally {
  answers: number;
  correct: number;
  /** Typical (median) seconds per question, if any were timed. */
  seconds?: number;
}

export interface Topic extends Tally {
  skill: string;
  domain: string;
  /** The difficulty, from 1 to 99, at which about half of the answers are right. */
  level: number;
  /** Clearly below the student's level in the whole section. */
  weak: boolean;
}

export interface Stats extends Tally {
  level: number;
  /** Weakest first; topics with too few answers come last. */
  topics: Topic[];
  difficulties: [Difficulty, Tally][];
  /** Questions whose latest answer was wrong, latest first. */
  missed: { question: Question; last: Attempt; times: number }[];
}

type Known = Attempt & { question: Question };

function median(values: number[]) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function tally(attempts: Attempt[]): Tally {
  return {
    answers: attempts.length,
    correct: attempts.filter((a) => a.correct).length,
    seconds: median(attempts.flatMap((a) => a.seconds ?? [])),
  };
}

/**
 * Percentages alone would mislead, because an adaptive quiz makes questions harder until about half are
 * missed. So this finds the level that explains the answers best, given how hard the questions were. It
 * starts from what is expected, and few answers move it only a little.
 */
export function levelOf(attempts: Known[], expected: number, spread: number) {
  let best = expected;
  let highest = -Infinity;
  for (let level = 1; level <= 99; level++) {
    let fit = -(((level - expected) / spread) ** 2) / 2;
    for (const { question, correct } of attempts) {
      const chance = 1 / (1 + Math.exp((question.score - level) / 10));
      fit += Math.log(correct ? chance : 1 - chance);
    }
    if (fit > highest) [best, highest] = [level, fit];
  }
  return best;
}

export function statsOf(all: Attempt[], questions: Map<string, Question>, section: Section): Stats {
  const attempts = all.flatMap((a): Known[] => {
    const question = questions.get(a.id);
    return question?.section === section ? [{ ...a, question }] : [];
  });
  const level = levelOf(attempts, 50, 30);

  const bySkill = new Map<string, Known[]>();
  for (const a of attempts) bySkill.set(a.question.skill, [...(bySkill.get(a.question.skill) ?? []), a]);
  const topics = [...bySkill].map(([skill, some]): Topic => {
    const own = levelOf(some, level, 15);
    return {
      ...tally(some),
      skill,
      domain: some[0].question.domain,
      level: own,
      weak: some.length >= ENOUGH && own <= level - 5,
    };
  });
  topics.sort(
    (a, b) =>
      +(a.answers < ENOUGH) - +(b.answers < ENOUGH) ||
      a.level - b.level ||
      a.correct / a.answers - b.correct / b.answers,
  );

  const latest = new Map<string, Known>();
  for (const a of attempts) latest.set(a.id, a);
  return {
    ...tally(attempts),
    level,
    topics,
    difficulties: (["Easy", "Medium", "Hard"] as const).map((d) => [
      d,
      tally(attempts.filter((a) => a.question.difficulty === d)),
    ]),
    missed: [...latest.values()]
      .filter((a) => !a.correct)
      .sort((a, b) => b.at - a.at)
      .map((last) => ({
        question: last.question,
        last,
        times: attempts.filter((a) => a.id === last.id && !a.correct).length,
      })),
  };
}

/** 75 becomes 1:15. */
export const clock = (seconds: number) => {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};
