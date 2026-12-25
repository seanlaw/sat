export type Section = "math" | "reading_writing";
export type Difficulty = "Easy" | "Medium" | "Hard";

export interface Question {
  id: string;
  section: Section;
  domain: string;
  skill: string;
  difficulty: Difficulty;
  /** Estimated difficulty from 1 to 99, in line with the label: see src/difficulty.py. */
  score: number;
  text: string;
  /** Empty when the answer is typed in. */
  choices: [letter: string, text: string][];
  answer: string;
  rationale: string;
}

export const SECTIONS: Record<Section, string> = { math: "Math", reading_writing: "Reading & Writing" };

interface RawQuestion {
  "Question ID": string;
  Domain: string;
  Skill: string;
  Difficulty: Difficulty;
  "Difficulty Score": number;
  Question: string;
  Answers: Record<string, string>;
  "Correct Answer": string;
  Rationale: string;
}

/** A few explanations in the PDF argue for another choice than the listed answer. The quiz leaves those questions out. */
function contradictsItself(q: RawQuestion) {
  const named = /Choice ([A-D]) is (?:the )?(?:correct|best)/.exec(q.Rationale)?.[1];
  return q["Correct Answer"] in q.Answers && !!named && named !== q["Correct Answer"];
}

export function parseQuestions(raw: RawQuestion[], section: Section): Question[] {
  // One skill is spelled with different capitals in a few questions: the first spelling is used for all.
  const skills = new Map<string, string>();
  return raw.filter((q) => !contradictsItself(q)).map((q) => {
    const name = q.Skill.toLowerCase();
    if (!skills.has(name)) skills.set(name, q.Skill);
    return {
      id: q["Question ID"],
      section,
      domain: q.Domain,
      skill: skills.get(name)!,
      difficulty: q.Difficulty,
      score: q["Difficulty Score"],
      text: q.Question,
      choices: Object.entries(q.Answers),
      answer: q["Correct Answer"],
      rationale: q.Rationale,
    };
  });
}
