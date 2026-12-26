import { useContext, useEffect, useRef, useState } from "react";
import { VaultContext } from "../context";
import type { Stroke } from "../Drawing";
import { Explain } from "../Explain";
import { isCorrect, parseNumber } from "../grading";
import { Markup } from "../Markup";
import { ROOMY, useMedia } from "../media";
import type { Quiz } from "../progress";
import type { Question } from "../questions";
import { Highlighter } from "../Highlighter";
import { Scratch } from "../Scratch";
import type { Span } from "../spans";
import type { Stopwatch } from "../stopwatch";

interface Props {
  quiz: Quiz;
  /** Times the question at hand. */
  watch: Stopwatch;
  /** Time to save the time spent. */
  onPause: () => void;
  onAnswer: (given: string) => void;
  onDraft: (draft: string) => void;
  onNote: (id: string, note: string) => void;
  onDrawing: (id: string, drawing: Stroke[]) => void;
  onHighlight: (id: string, spans: Span[]) => void;
  onFinish: () => void;
  onExit: () => void;
}

/** One shared list, so that an empty drawing is not a new value each time. */
const NOTHING: Stroke[] = [];
const NO_SPANS: Span[] = [];

export function QuizScreen(props: Props) {
  const { quiz, watch, onPause, onAnswer, onDraft, onNote, onDrawing, onHighlight, onFinish, onExit } = props;
  const { questions } = useContext(VaultContext)!;
  const last = quiz.ids.length - 1; // once a question is answered, the one after it is known
  const total = quiz.plan ? quiz.plan.total : quiz.ids.length;
  const [index, setIndex] = useState(Math.min(quiz.given.length, last));
  const draft = quiz.draft ?? "";
  const [scratching, setScratching] = useState(false);
  const [marking, setMarking] = useState(false);
  const beside = useMedia(ROOMY);
  const [hint, setHint] = useState("");
  const scroll = useRef<HTMLElement>(null);
  const answers = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLHeadingElement>(null);

  const question = questions.get(quiz.ids[index])!;
  const given: string | undefined = quiz.given[index];
  const checked = given !== undefined;
  const spans = quiz.highlights?.[question.id] ?? NO_SPANS;
  const canMark = question.section === "reading_writing";

  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
    setScratching(false);
  }, [index]);

  const pause = useRef(onPause);
  useEffect(() => {
    pause.current = onPause;
  });
  useEffect(() => {
    if (checked) return; // reading the explanation is not counted
    watch.start();
    let ticks = 0;
    const timer = setInterval(() => {
      watch.tick();
      if (++ticks % 15 === 0 && !document.hidden) pause.current();
    }, 1000);
    const change = () => {
      watch.tick();
      if (document.hidden) pause.current();
    };
    document.addEventListener("visibilitychange", change);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", change);
      watch.stop();
    };
  }, [watch, index, checked]);

  function showAnswers() {
    setScratching(false);
    requestAnimationFrame(() => answers.current?.scrollIntoView({ block: "end" }));
  }

  function answer(value: string) {
    if (value && !question.choices.length && !parseNumber(value)) {
      setHint("Enter one number, such as 12, -0.5 or 7/2.");
      return;
    }
    setHint("");
    setScratching(false);
    onAnswer(value);
    requestAnimationFrame(() => {
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      result.current?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
      result.current?.focus({ preventScroll: true });
    });
  }

  function next() {
    if (index === last) return onFinish();
    setIndex(index + 1);
    setHint("");
  }

  return (
    <div className={beside ? "screen beside" : "screen"}>
      <header className="bar">
        <button className="small" onClick={onExit}>
          Exit
        </button>
        {canMark && (
          <button className="small marker" aria-pressed={marking} onClick={() => setMarking(!marking)}>
            Highlight
          </button>
        )}
        {total ? (
          <>
            <progress max={total} value={quiz.given.length} aria-label="Questions answered" />
            <span className="count">
              {index + 1}/{total}
            </span>
          </>
        ) : (
          <>
            <span className="count endless">Question {index + 1}</span>
            <button className="small" onClick={onFinish}>
              Finish
            </button>
          </>
        )}
      </header>
      <main className="scroll" ref={scroll}>
        <p className="muted">
          {question.skill} · {question.difficulty}, level {question.score}
        </p>
        {canMark && marking && (
          <div className="marking">
            <p>Drag across words to highlight them. Tap a highlight to remove it.</p>
            <button className="quiet" disabled={!spans.length} onClick={() => onHighlight(question.id, [])}>
              Clear all
            </button>
          </div>
        )}
        {canMark ? (
          <Highlighter
            key={question.id}
            on={marking}
            spans={spans}
            onChange={(next) => onHighlight(question.id, next)}
          >
            <Markup text={question.text} section={question.section} />
          </Highlighter>
        ) : (
          <Markup text={question.text} section={question.section} />
        )}
        <Scratch
          position={index}
          questionId={question.id}
          note={quiz.notes?.[question.id] ?? ""}
          onNote={(note) => onNote(question.id, note)}
          drawing={quiz.drawings?.[question.id] ?? NOTHING}
          onDrawing={(drawing) => onDrawing(question.id, drawing)}
          expanded={scratching}
          onExpand={setScratching}
          beside={beside}
          calculator={question.section === "math"}
        />
        <div className="answers" ref={answers}>
          {question.choices.length ? (
            <>
              <h2>Choose your answer</h2>
              <Choices question={question} selected={given ?? draft} checked={checked} onSelect={onDraft} />
            </>
          ) : (
            <Entry value={given ?? draft} checked={checked} onChange={onDraft} onEnter={() => draft && answer(draft)} />
          )}
        </div>
        <p className="error" role="alert">
          {hint}
        </p>
        {checked && (
          <section className="explanation">
            <Verdict question={question} given={given} heading={result} />
            <Markup text={question.rationale} section={question.section} />
          </section>
        )}
      </main>
      <footer className="actions quiz">
        {!checked && (
          <button className="secondary" onClick={() => answer("")}>
            I don’t know
          </button>
        )}
        <Explain key={question.id} question={question} given={given} />
        {checked ? (
          <button className="primary" onClick={next}>
            {index === last ? "See results" : "Next question"}
          </button>
        ) : scratching && !beside ? (
          // The open scratch space covers the answers, and a finger on it draws or calculates instead of scrolling.
          <button className="primary" onClick={showAnswers}>
            Show answers
          </button>
        ) : (
          <button className="primary" disabled={!draft} onClick={() => answer(draft)}>
            Check answer
          </button>
        )}
      </footer>
    </div>
  );
}

export function Verdict(props: {
  question: Question;
  given: string;
  heading?: React.Ref<HTMLHeadingElement>;
}) {
  const { question, given } = props;
  const correct = isCorrect(question, given);
  const several = question.answer.includes(", ");
  return (
    <h2 className={correct ? "verdict right" : "verdict wrong"} ref={props.heading} tabIndex={-1}>
      {correct
        ? "Correct"
        : `${given ? "Not quite. " : ""}${several ? "Accepted answers" : "The answer is"}${several ? ":" : ""} ${question.answer}`}
    </h2>
  );
}

export function Choices(props: {
  question: Question;
  selected: string;
  checked: boolean;
  onSelect?: (letter: string) => void;
}) {
  const { question, selected, checked } = props;
  return (
    <div className="choices" role="radiogroup" aria-label="Answers">
      {question.choices.map(([letter, text]) => {
        const state = !checked ? "" : letter === question.answer ? " right" : letter === selected ? " wrong" : "";
        return (
          <button
            key={letter}
            role="radio"
            aria-checked={letter === selected}
            className={`choice${state}`}
            disabled={checked}
            onClick={() => props.onSelect?.(letter)}
          >
            <span className="bubble">{letter}</span>
            <Markup text={text} section={question.section} />
          </button>
        );
      })}
    </div>
  );
}

const KEYS = ["7", "8", "9", "/", "4", "5", "6", "-", "1", "2", "3", ".", "0"];

/** Has its own keys, because the iPhone's number pad has no minus sign or slash and covers the buttons. */
function Entry(props: { value: string; checked: boolean; onChange: (value: string) => void; onEnter: () => void }) {
  const { value, checked, onChange } = props;
  return (
    <div className="entry">
      <label htmlFor="entry">Enter your answer as a number</label>
      <input
        id="entry"
        inputMode="none"
        autoComplete="off"
        maxLength={12}
        value={value}
        readOnly={checked}
        placeholder={checked ? "No answer" : ""}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && !checked && props.onEnter()}
      />
      {!checked && (
        <div className="keys">
          {KEYS.map((key) => (
            <button
              key={key}
              aria-label={{ "/": "Fraction bar", "-": "Minus", ".": "Decimal point" }[key]}
              onClick={() => value.length < 12 && onChange(value + key)}
            >
              {key === "-" ? "−" : key}
            </button>
          ))}
          <button className="wide" onClick={() => onChange("")} disabled={!value}>
            Clear
          </button>
          <button aria-label="Delete" onClick={() => onChange(value.slice(0, -1))} disabled={!value}>
            ⌫
          </button>
        </div>
      )}
    </div>
  );
}
