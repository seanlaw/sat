// Builds the message that the Explain button hands to Claude.
import { SECTIONS, type Question } from "./questions";

const FIGURE = /!\[[^\]]*\]\((figures\/[^)]+)\)/g;

/** Longer links may be cut off or refused on the way to Claude. */
const LONGEST_LINK = 12_000;

export interface NamedFigure {
  name: string;
  path: string;
}

/** The figures of a question, named as the message refers to them. */
export function figuresOf(question: Question): NamedFigure[] {
  const find = (text: string, name: string) =>
    [...text.matchAll(FIGURE)].map((match, i) => ({
      name: name + (i ? ` (${i + 1})` : ""),
      path: `${question.section}/${match[1]}`,
    }));
  return [
    ...find(question.text, "Question"),
    ...question.choices.flatMap(([letter, text]) => find(text, `Choice ${letter}`)),
  ];
}

/** `given` is the checked answer, "" for "I don't know", or undefined before an answer is checked. */
export function tutorPrompt(question: Question, given: string | undefined, withExplanation = true) {
  const plain = (text: string) => text.replace(FIGURE, "[see the attached figure]").trim();
  const figures = figuresOf(question).length > 0;
  const mine =
    given === undefined
      ? "I haven’t answered it yet."
      : given === ""
        ? "I didn’t know how to answer it."
        : `My answer was ${given}.`;

  return [
    figures && "(Paste the figure here before sending. The quiz has already copied it.)",
    `Please be my patient SAT tutor for this ${SECTIONS[question.section]} question. ${mine}`,
    [
      "Work in this order:",
      "1. Walk me through the thought process step by step. Don’t skip any steps, however small, and say why each one makes sense. Don’t just give me the answer: let the steps lead to it. If my answer was wrong, show me where my thinking may have gone off track.",
      "2. Then ask me a few conceptual follow-up questions, one at a time, to test whether I understood what you explained. Wait for my reply each time, and help me with whatever I get wrong.",
      "3. Then offer me new practice questions similar to this one. Give them one at a time, and let me try before you explain.",
      figures && "The figure is part of the question. If no image is attached, ask me to paste it before you start.",
    ]
      .filter(Boolean)
      .join("\n"),
    `QUESTION (${question.skill}, ${question.difficulty})\n${plain(question.text)}`,
    question.choices.length > 0 && question.choices.map(([letter, text]) => `${letter}. ${plain(text)}`).join("\n"),
    `FOR YOU, THE TUTOR (don’t reveal this up front)\nCorrect answer: ${question.answer}` +
      (withExplanation ? `\nOfficial explanation: ${plain(question.rationale)}` : ""),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Opens a new chat with the message filled in. The student reads it and taps Send. */
export function tutorLink(question: Question, given: string | undefined) {
  const link = (withExplanation: boolean) => {
    const prompt = tutorPrompt(question, given, withExplanation);
    return { prompt, url: `https://claude.ai/new?q=${encodeURIComponent(prompt)}` };
  };
  const full = link(true);
  return full.url.length <= LONGEST_LINK ? full : link(false);
}
