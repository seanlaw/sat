// Everything here is made up: no text from the real questions, and not the real password.
import { expect, test } from "vitest";
import { decrypt, encrypt, importKey, saltOf, WrongPassword } from "./crypto";
import { isCorrect } from "./grading";
import { parseBlocks, parseInline } from "./parse";
import { matching, pick } from "./picker";
import { parseQuestions, type Question } from "./questions";
import { deriveBytes } from "./scrypt";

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

test("new questions come first, then missed ones", () => {
  const all = ["a", "b", "c"].map((id) => ({ id, section: "math", domain: "D", skill: "S", difficulty: "Easy" }) as Question);
  const progress = { results: { a: true, b: false }, quiz: null };
  expect(pick(all, 3, progress)).toEqual(["c", "b", "a"]);
  const filter = { section: "math", topic: "skill:S", difficulty: "", missedOnly: true } as const;
  expect(matching(all, filter, progress).map((q) => q.id)).toEqual(["b"]);
});
