// Everything here is made up: no text from the real questions, and not the real password.
import { expect, test } from "vitest";
import { decrypt, encrypt, importKey, saltOf, WrongPassword } from "./crypto";
import { isCorrect } from "./grading";
import { parseBlocks, parseInline } from "./parse";
import { pickNext, type Filter } from "./picker";
import { historyOf, merge, savedForLater, toggleLater, type Attempt, type Progress } from "./progress";
import { addSpan, spanAt, wordsOf } from "./spans";
import { clock, statsOf } from "./stats";
import { Stopwatch } from "./stopwatch";
import { triedAt } from "./tries";
import { parseQuestions, type Question } from "./questions";
import { deriveBytes } from "./scrypt";
import { figuresOf, tutorLink, tutorPrompt } from "./tutor";

// Written by src/encrypt_files.py. It must stay readable for as long as the app exists.
const FILE = Uint8Array.from(
  atob(
    "U0FURU5DMDEAAQIDBAUGBwgJCgsMDQ4PAAECAwQFBgcICQoLPO1ElnSmblXWZPHcg7GZymXjk6F1kStfOaD5suwhQO7C9yU7iM/+YOzKDVIUTfzJSmkp",
  ),
  (c) => c.charCodeAt(0),
);

test("reads files from encrypt_files.py, only with the right password", async () => {
  const salt = saltOf(FILE);
  const key = await importKey(deriveBytes("test only: pässword", salt));
  const text = new TextDecoder().decode(await decrypt(key, FILE));
  expect(text).toBe("made-up text, not from the PDFs ✓");

  const wrong = await importKey(deriveBytes("test only: password", salt));
  await expect(decrypt(wrong, FILE)).rejects.toThrow(WrongPassword);

  const data = new TextEncoder().encode("progress");
  const sealed = await encrypt(key, salt, data);
  expect(await decrypt(key, sealed)).toEqual(data);
  sealed[sealed.length - 1] ^= 1;
  await expect(decrypt(key, sealed)).rejects.toThrow(WrongPassword);
}, 30_000);

const typed = (answer: string) => ({ choices: [], answer }) as unknown as Question;

test.each([
  ["3/2, 1.5", ["3/2", "1.5", "1.50", "6/4", " 1.5 "], ["1.4", "", "3/0", "1 1/2", "-1.5", "abc"]],
  [".1666, .1667, 1/6", [".1666", "0.1667", "0.167", "0.166", ".16667"], [".17", ".167", ".1665", "-.1666"]],
  ["-.3266, -.3267, -49/150", ["-.3266", "−0.3267", "-0.327", "-49/150"], [".3266", "-0.33"]],
  ["2, 8", ["2", "8", "8.0"], ["2, 8", "28", "5"]],
  ["3,540", ["3540", "3,540"], ["3", "540", "3.540"]],
  ["598.1, 598.2", ["598.1", "598.2"], ["598", "598.15"]],
  ["0", ["0", "0.0"], [".", "-", "1"]],
])("typed answer %s", (answer, right, wrong) => {
  for (const given of right) expect(isCorrect(typed(answer), given), given).toBe(true);
  for (const given of wrong) expect(isCorrect(typed(answer), given), given).toBe(false);
});

test("text with nested styles and LaTeX", () => {
  expect(parseInline(String.raw`the *x \(a*b\) y* and <u>*z*</u> cost $5`)).toEqual([
    { type: "text", text: "the " },
    {
      type: "em",
      children: [
        { type: "text", text: "x " },
        { type: "math", latex: "a*b" },
        { type: "text", text: " y" },
      ],
    },
    { type: "text", text: " and " },
    { type: "u", children: [{ type: "em", children: [{ type: "text", text: "z" }] }] },
    { type: "text", text: " cost $5" },
  ]);
});

test("punctuation stays with the equation before it", () => {
  expect(parseInline(String.raw`is \(x\), or`)).toEqual([
    { type: "text", text: "is " },
    { type: "math", latex: String.raw`x\text{,}` },
    { type: "text", text: " or" },
  ]);
});

test("tables keep empty cells and bars inside LaTeX", () => {
  const [table, paragraph] = parseBlocks("| a | b |\n| --- | --- |\n| \\(|x|\\) |  |\n\nafter\nthat");
  expect(table).toEqual({
    type: "table",
    head: [[{ type: "text", text: "a" }], [{ type: "text", text: "b" }]],
    rows: [[[{ type: "math", latex: "|x|" }], []]],
  });
  expect(paragraph).toMatchObject({ type: "paragraph", lines: [[{ text: "after" }], [{ text: "that" }]] });
});

test("questions whose explanation names another answer are left out", () => {
  const raw = (id: string, answer: string, rationale: string, Answers = { A: "1", B: "2" }) =>
    ({ "Question ID": id, Skill: "S", Answers, "Correct Answer": answer, Rationale: rationale }) as never;
  const questions = parseQuestions(
    [
      raw("kept", "A", "Choice A is correct. Choice B is incorrect."),
      raw("dropped", "A", "Choice B is correct. Choice A is incorrect."),
      raw("typed", "5", "The correct answer is 5.", {} as never),
    ],
    "math",
  );
  expect(questions.map((q) => q.id)).toEqual(["kept", "typed"]);
});

test("lists", () => {
  expect(parseBlocks("Notes:\n\n- one\n- two\n\n2. three")).toMatchObject([
    { type: "paragraph" },
    { type: "list", ordered: false, items: [[{ text: "one" }], [{ text: "two" }]] },
    { type: "list", ordered: true, start: 2 },
  ]);
  expect(parseBlocks("1929. For one")).toMatchObject([{ type: "paragraph" }]); // a year, not item 1929
});

/** Made-up questions named after their score. */
const bank = (scores: number[]) =>
  new Map(
    scores.map((score) => {
      const difficulty = score > 66 ? "Hard" : score > 33 ? "Medium" : "Easy";
      return [`q${score}`, { id: `q${score}`, section: "math", domain: "D", skill: "S", difficulty, score } as Question];
    }),
  );
const all = { section: "math", topic: "skill:S", difficulty: "", missedOnly: false } as const;

test("new questions come first, then missed ones, and none twice before all were asked", () => {
  const questions = bank([10, 11, 12]);
  const progress = { results: { q10: true, q11: false }, quiz: null };
  const plan = { filter: { ...all, difficulty: "Easy" as const }, total: 0 };
  const asked: string[] = [];
  for (let i = 0; i < 6; i++) asked.push(pickNext(questions, plan, asked, progress)!.id);
  expect(asked.slice(0, 3)).toEqual(["q12", "q11", "q10"]);
  expect(new Set(asked.slice(3)).size).toBe(3);
  const missed = { filter: { ...all, missedOnly: true }, total: 0 };
  expect(pickNext(questions, missed, [], progress)?.id).toBe("q11");
  expect(pickNext(questions, missed, ["q11"], { results: { q11: true }, quiz: null })).toBeUndefined();
});

test("right answers lead to harder questions, wrong ones to easier ones", () => {
  const questions = bank(Array.from({ length: 99 }, (_, i) => i + 1));
  const run = (total: number, count: number, ability: (score: number) => boolean) => {
    const asked: string[] = [];
    const results: Record<string, boolean> = {};
    for (let i = 0; i < count; i++) {
      const id = pickNext(questions, { filter: all, total }, asked, { results, quiz: null })!.id;
      asked.push(id);
      results[id] = ability(questions.get(id)!.score);
    }
    return asked.map((id) => questions.get(id)!.score);
  };
  for (const total of [5, 10, 30]) {
    const up = run(total, 5, () => true);
    // Unless the end of the scale is reached, where nothing harder may be left.
    expect(up.every((score, i) => i === 0 || score > up[i - 1] || up[i - 1] > 93)).toBe(true);
    expect(run(total, total, () => true).some((s) => s > 85)).toBe(true);
    const down = run(total, 3, () => false);
    expect(down.every((score, i) => i === 0 || score < down[i - 1] || down[i - 1] < 7)).toBe(true);
  }
  // Someone who can answer everything up to 60 stays around 60.
  const settled = run(0, 30, (score) => score <= 60).slice(8);
  expect(Math.min(...settled)).toBeGreaterThan(35);
  expect(Math.max(...settled)).toBeLessThan(85);
});

test("a chosen difficulty adapts within its own scores", () => {
  const questions = bank(Array.from({ length: 99 }, (_, i) => i + 1));
  for (const [difficulty, low] of [["Easy", 1], ["Medium", 34], ["Hard", 67]] as const) {
    const high = low + 32;
    for (const total of [5, 10, 30, 0]) {
      for (const right of [true, false]) {
        const asked: string[] = [];
        const results: Record<string, boolean> = {};
        for (let i = 0; i < 5; i++) {
          const id = pickNext(questions, { filter: { ...all, difficulty }, total }, asked, { results, quiz: null })!.id;
          asked.push(id);
          results[id] = right;
        }
        const scores = asked.map((id) => questions.get(id)!.score);
        expect(scores.every((s) => s >= low && s <= high)).toBe(true);
        for (let i = 1; i < scores.length; i++) {
          const before = scores[i - 1];
          if (right ? before < high - 5 : before > low + 5) expect(scores[i] > before).toBe(right);
        }
      }
    }
  }
});

test("a question missed over a week ago can come back after a right answer", () => {
  const questions = bank(Array.from({ length: 99 }, (_, i) => i + 1));
  const day = 24 * 60 * 60 * 1000;
  const ago = (id: string, days: number) => ({ id, at: Date.now() - days * day, given: "" });
  const past = [ago("q5", 9), ago("q6", 9), ago("q7", 8), ago("q8", 6), ago("q80", 20), ago("q6", 2), ago("q50", 0)];
  const results = { q5: false, q6: false, q7: true, q8: false, q80: false, q50: true };
  const progress = { results, past, quiz: null };
  const plan = { filter: all, total: 0 };
  const lucky = () => 0;
  const pick = (asked: string[], p = progress, revisits: number[] = [], random = lucky, filter: Filter = all) =>
    pickNext(questions, { ...plan, filter }, asked, p, revisits, random)!;
  // Only q5 and q80 were last missed over a week ago: q6 and q8 are too recent, q7 was right.
  const seen = new Set<string>();
  for (let i = 0; i < 10; i++) {
    let call = 0;
    const next = pick(["q50"], progress, [], () => (call++ ? i / 10 : 0));
    expect(next.revisit).toBe(true);
    seen.add(next.id);
  }
  expect([...seen].sort()).toEqual(["q5", "q80"]);
  expect(pick(["q50"], progress, [], lucky, { ...all, difficulty: "Hard" }).id).toBe("q80"); // stays in the choice
  expect(pick(["q5", "q80", "q50"]).revisit).toBe(false); // not twice in a quiz
  expect(pick(["q50"], progress, [], () => 0.15).revisit).toBe(false);
  expect(pick([]).revisit).toBe(false); // only after an answer
  expect(pick(["q50"], { ...progress, results: { ...results, q50: false } }).revisit).toBe(false); // a right one
  // The quiz goes on from its level before the revisit, not from the score of the question that came back.
  const after = (q5: boolean) =>
    questions.get(pick(["q50", "q5"], { ...progress, results: { ...results, q5 } }, [1], () => 0.5).id)!.score;
  expect(after(true)).toBeGreaterThan(50);
  expect(after(false)).toBeLessThan(50);
  expect(after(false)).toBeGreaterThan(35);
});

test("the message for Claude", () => {
  const question = {
    section: "math",
    skill: "S",
    difficulty: "Easy",
    text: "What is \\(1 + 1\\) & why?\n\n![Figure](figures/a.png)",
    choices: [["A", "2"], ["B", "![Figure](figures/b.png)"]],
    answer: "A",
    rationale: "Choice A is correct.",
  } as unknown as Question;
  expect(figuresOf(question)).toEqual([
    { name: "Question", path: "math/figures/a.png" },
    { name: "Choice B", path: "math/figures/b.png" },
  ]);
  const { prompt, url } = tutorLink(question, "B");
  expect(new URL(url).searchParams.get("q")).toBe(prompt);
  expect(prompt).toMatch(/^\(Paste the figure/);
  expect(prompt).toContain("My answer was B.");
  expect(prompt).toContain("Official explanation: Choice A is correct.");
  expect(prompt).not.toContain(".png");
  expect(tutorPrompt(question, undefined)).toContain("I haven’t answered it yet.");
  const long = tutorLink({ ...question, rationale: "x".repeat(20_000) }, "");
  expect(long.prompt).toContain("Correct answer: A");
  expect(long.url.length).toBeLessThan(12_000);
});

test("two devices' progress is joined", () => {
  const quiz = { ids: ["a"], given: [] };
  const older = { results: { a: false, b: true }, quiz, saved: 1 };
  const newer = { results: { a: true, c: true }, quiz: null, saved: 2 };
  const both = { results: { a: true, b: true, c: true }, quiz: null, saved: 2 };
  expect(merge(older, newer)).toMatchObject(both);
  expect(merge(newer, older)).toMatchObject(both);
  expect(merge({ results: { a: false }, quiz }, newer).results).toEqual({ a: true, c: true }); // from before `saved`
});

test("the stopwatch leaves out sleep and time in the background", () => {
  const watch = new Stopwatch();
  watch.start(1000);
  watch.tick(true, 2000);
  watch.tick(true, 3000);
  expect(watch.ms).toBe(2000);
  watch.tick(true, 3_600_000); // the device slept
  expect(watch.ms).toBe(4000);
  watch.tick(false, 3_601_000); // another app is in front
  watch.tick(false, 3_700_000);
  watch.tick(true, 3_700_500);
  expect(watch.ms).toBe(4500);
  watch.stop();
  watch.tick(true, 9_000_000);
  expect(watch.ms).toBe(4500);
});

test("statistics find the weak topic, not the one with harder questions", () => {
  const questions = new Map<string, Question>();
  const attempts: Attempt[] = [];
  const ask = (skill: string, score: number, correct: boolean) => {
    const id = `${skill}${score}`;
    questions.set(id, { id, section: "math", domain: "D", skill, difficulty: "Medium", score } as Question);
    attempts.push({ id, at: attempts.length + 1, correct, given: "A", seconds: 60 + score });
  };
  for (const s of [30, 40, 50, 60, 70]) ask("strong", s, true);
  for (const s of [80, 85, 88, 90, 95]) ask("strong", s, s % 2 === 0); // half of the hardest ones
  for (const s of [10, 15, 20, 25, 30, 35]) ask("weak", s, s % 2 === 0); // half of the easy ones
  ask("new", 50, false);
  const stats = statsOf(attempts, questions, "math");
  expect(stats.topics.map((t) => [t.skill, t.weak])).toEqual([["weak", true], ["strong", false], ["new", false]]);
  expect(stats.topics[0].level).toBeLessThan(stats.level);
  expect(stats.answers).toBe(17);
  expect(stats.missed[0].question.skill).toBe("new");
  expect(statsOf(attempts, questions, "reading_writing").answers).toBe(0);
  // A later right answer takes a question off the list.
  attempts.push({ id: "new50", at: 99, correct: true });
  expect(statsOf(attempts, questions, "math").missed.some((m) => m.question.id === "new50")).toBe(false);
  expect(clock(95)).toBe("1:35");
});

test("wrong passwords are told apart from answers in the log", () => {
  expect(triedAt("wrong password at 1798248424478")).toBe(1798248424478);
  expect(triedAt("wrong password at noon")).toBe(null);
  expect(triedAt(btoa("SATENC01"))).toBe(null);
});

test("past questions keep every answer, also from two devices", () => {
  const first = { id: "a", at: 1, given: "B" };
  const phone = { results: { a: false, old: true }, past: [first, { id: "b", at: 3, given: "" }], quiz: null, saved: 3 };
  const laptop = { results: { a: true }, past: [first, { id: "a", at: 5, given: "C" }], quiz: null, saved: 5 };
  const seen = historyOf(merge({ ...phone, results: { ...phone.results, b: false } }, laptop));
  expect(seen.map((q) => [q.id, q.correct, q.answers.map((p) => p.given)])).toEqual([
    ["a", true, ["C", "B"]],
    ["b", false, [""]],
    ["old", true, []], // answered before answers were kept
  ]);
});

test("questions saved for later stay so, or not, on both devices", () => {
  const phone: Progress = { results: {}, later: { a: 10, b: 20, c: 30 }, quiz: null, saved: 30 };
  const laptop: Progress = { results: {}, later: { a: 10, b: -40, d: 5 }, quiz: null, saved: 40 };
  for (const both of [merge(phone, laptop), merge(laptop, phone)]) expect(savedForLater(both)).toEqual(["c", "a", "d"]);
  const again = merge({ ...phone, later: { b: 50 }, saved: 1 }, laptop); // the later change wins, not the later device
  expect(savedForLater(again)).toEqual(["b", "a", "d"]);
  const on = toggleLater(undefined, "x");
  expect(on.x).toBeGreaterThan(0);
  expect(toggleLater(on, "x").x).toBeLessThan(0);
});

test("highlights join, and words end where a paragraph does", () => {
  expect(addSpan([[10, 15], [30, 35]], [16, 20])).toEqual([[10, 20], [30, 35]]);
  expect(addSpan([[10, 15], [30, 35]], [12, 40])).toEqual([[10, 40]]);
  expect(addSpan([[10, 15]], [0, 4])).toEqual([[0, 4], [10, 15]]);
  expect(spanAt([[10, 20]], [15, 17])).toEqual([10, 20]);
  expect(spanAt([[10, 20]], [20, 25])).toBeUndefined();
  expect(wordsOf("one two.Three  four", new Set([0, 8]))).toEqual([[0, 3], [4, 8], [8, 13], [15, 19]]);
});
