import { useContext, useState } from "react";
import { VaultContext } from "../context";
import { isCorrect } from "../grading";
import { Markup } from "../Markup";
import type { Quiz } from "../progress";
import type { Question } from "../questions";
import { Choices, Verdict } from "./QuizScreen";

interface Props {
  quiz: Quiz;
  onRetry: (ids: string[]) => void;
  onHome: () => void;
}

export function Results({ quiz, onRetry, onHome }: Props) {
  const { questions } = useContext(VaultContext)!;
  const answered = quiz.ids.map((id, i) => {
    const question = questions.get(id)!;
    return { question, given: quiz.given[i], correct: isCorrect(question, quiz.given[i]) };
  });
  const missed = answered.filter((a) => !a.correct);
  const right = answered.length - missed.length;

  return (
    <div className="screen">
      <header className="bar">
        <h1>Results</h1>
      </header>
      <main className="scroll">
        <p className="score">
          <strong>
            {right} of {answered.length}
          </strong>{" "}
          correct
        </p>
        <p className="muted">Open a question to see it again with its explanation.</p>
        <ol className="review">
          {answered.map((a, i) => (
            <li key={i}>
              <Review number={i + 1} {...a} />
            </li>
          ))}
        </ol>
      </main>
      <footer className="actions">
        {missed.length > 0 && (
          <button className="secondary" onClick={() => onRetry(missed.map((a) => a.question.id))}>
            Retry {missed.length} missed
          </button>
        )}
        <button className="primary" onClick={onHome}>
          New quiz
        </button>
      </footer>
    </div>
  );
}

export function Review(props: {
  number?: number;
  question: Question;
  given: string;
  correct: boolean;
  /** Instead of whether it was answered correctly. */
  detail?: string;
}) {
  const { number, question, given, correct } = props;
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className={correct ? "mark right" : "mark wrong"}>{correct ? "✓" : "✗"}</span>
        <span>
          {number && `${number}. `}
          {question.skill}
          <small>
            {question.difficulty}, level {question.score},{" "}
            {props.detail ?? (correct ? "correct" : given ? "missed" : "not answered")}
          </small>
        </span>
      </summary>
      {open && (
        <div>
          <Markup text={question.text} section={question.section} />
          {question.choices.length ? (
            <Choices question={question} selected={given} checked />
          ) : (
            given && <p>Your answer: {given}</p>
          )}
          <Verdict question={question} given={given} />
          <Markup text={question.rationale} section={question.section} />
        </div>
      )}
    </details>
  );
}
