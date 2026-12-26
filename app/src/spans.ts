/** A highlighted part of a question: where it starts and ends in the question's text, in characters. */
export type Span = [start: number, end: number];

/** Adds a part. Parts that touch, or have only a space between them, become one. */
export function addSpan(spans: Span[], added: Span): Span[] {
  const all: Span[] = [];
  for (const [start, end] of [...spans, added].sort((a, b) => a[0] - b[0])) {
    const last = all.at(-1);
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else all.push([start, end]);
  }
  return all;
}

export const spanAt = (spans: Span[], [start, end]: Span) => spans.find((s) => s[0] < end && start < s[1]);

/** The words of a text. `breaks` are places where a new paragraph or cell starts without a space. */
export function wordsOf(text: string, breaks: Set<number>): Span[] {
  const words: Span[] = [];
  for (const { index, 0: word } of text.matchAll(/\S+/g)) {
    let start = index;
    for (let at = index + 1; at < index + word.length; at++)
      if (breaks.has(at)) {
        words.push([start, at]);
        start = at;
      }
    words.push([start, index + word.length]);
  }
  return words;
}
