import type { Question } from "./questions";

interface Fraction {
  top: bigint;
  bottom: bigint;
  /** Digits after the point, for a decimal. */
  places?: number;
}

/** Reads -3, 1,200, .25 or 5/4. Gives null for anything else, such as 3 1/2. */
export function parseNumber(text: string): Fraction | null {
  let s = text.trim().replace(/[−–]/g, "-");
  if (/^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replaceAll(",", "");
  const fraction = /^(-?\d+)\/(\d+)$/.exec(s);
  if (fraction) {
    const bottom = BigInt(fraction[2]);
    return bottom === 0n ? null : { top: BigInt(fraction[1]), bottom };
  }
  const decimal = /^(-?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!decimal || !(decimal[2] || decimal[3])) return null;
  const places = decimal[3]?.length ?? 0;
  const top = BigInt(decimal[2] + (decimal[3] ?? ""));
  return { top: decimal[1] ? -top : top, bottom: 10n ** BigInt(places), places };
}

const same = (a: Fraction, b: Fraction) => a.top * b.bottom === b.top * a.bottom;
const size = (n: bigint) => (n < 0n ? -n : n);

/**
 * The SAT takes a long decimal that is cut off or rounded once it fills the
 * answer box, which has five places besides a minus sign: 2/3 may be .6666,
 * .6667, 0.666 or 0.667, but not 0.67.
 */
function fillsTheBox(given: Fraction, typed: string, exact: Fraction) {
  if (!given.places || typed.trim().replace(/[-−–,]/g, "").length < 5) return false;
  if (given.top < 0n !== exact.top < 0n) return false;
  const scaled = size(exact.top) * given.bottom;
  const cut = scaled / exact.bottom;
  const rounded = (2n * scaled + exact.bottom) / (2n * exact.bottom);
  return size(given.top) === cut || size(given.top) === rounded;
}

export function isCorrect(question: Question, given: string) {
  if (question.choices.length) return given === question.answer;
  const number = parseNumber(given);
  if (!number) return false;
  // Every accepted answer is listed: "3/2, 1.5", or "2, 8" when either solution counts.
  return question.answer.split(", ").some((text) => {
    const accepted = parseNumber(text);
    return !!accepted && (same(number, accepted) || (text.includes("/") && fillsTheBox(number, given, accepted)));
  });
}
