import { useContext, useMemo, useState, type ReactNode } from "react";
import { VaultContext } from "../context";
import { historyOf, savedForLater, type Past, type Progress } from "../progress";
import { SECTIONS, type Section } from "../questions";
import { Segments } from "./Home";
import { Review } from "./Results";

const PAGE = 20;

/** The user's own past questions with their answers. Statistics are for the administrator only. */
export function History(props: { progress: Progress; section: Section; onToggleLater: (id: string) => void; onBack: () => void }) {
  const { questions } = useContext(VaultContext)!;
  const [section, setSection] = useState(props.section);
  const [show, setShow] = useState<"" | "missed" | "correct">("");
  const [shown, setShown] = useState(PAGE);
  const everything = useMemo(
    () => historyOf(props.progress).filter(({ id }) => questions.has(id)),
    [props.progress, questions],
  );
  const past = everything.filter(({ id }) => questions.get(id)!.section === section);
  const later = savedForLater(props.progress).flatMap((id) => everything.find((q) => q.id === id) ?? []);
  const chosen = past.filter(({ correct }) => !show || correct === (show === "correct"));

  const row = ({ id, correct, answers }: (typeof everything)[number]): ReactNode => {
    const question = questions.get(id)!;
    const saved = (props.progress.later?.[id] ?? 0) > 0;
    return (
      <li key={id}>
        <Review
          question={question}
          given={answers[0]?.given ?? ""}
          correct={correct}
          detail={describe(correct, answers)}
        />
        <button
          className="small"
          aria-pressed={saved}
          aria-label={`Save for later: ${question.skill}`}
          onClick={() => props.onToggleLater(id)}
        >
          {saved ? "Saved" : "Save"}
        </button>
      </li>
    );
  };

  return (
    <div className="screen">
      <header className="bar">
        <h1>Past questions</h1>
        <button className="small" onClick={props.onBack}>
          Back
        </button>
      </header>
      <main className="scroll history">
        <details className="later">
          <summary>Saved for later ({later.length})</summary>
          {later.length ? (
            <ol className="review">{later.map(row)}</ol>
          ) : (
            <p className="muted">Tap Save next to a question below to keep it here.</p>
          )}
        </details>
        <Segments<Section>
          label="Section"
          options={Object.entries(SECTIONS) as [Section, string][]}
          value={section}
          onChange={(next) => {
            setSection(next);
            setShown(PAGE);
          }}
        />
        <Segments
          label="Show"
          options={[
            ["", "All"],
            ["missed", "Missed"],
            ["correct", "Correct"],
          ]}
          value={show}
          onChange={(next) => {
            setShow(next);
            setShown(PAGE);
          }}
        />
        <p className="muted">
          {chosen.length
            ? "Latest first. Open a question to see it again with your answer and the explanation."
            : past.length
              ? "None of your past questions match."
              : "No questions answered in this section yet."}
        </p>
        <ol className="review">
          {chosen.slice(0, shown).map(row)}
        </ol>
        {chosen.length > shown && (
          <button className="quiet" onClick={() => setShown(shown + PAGE)}>
            Show more
          </button>
        )}
      </main>
    </div>
  );
}

const said = ({ given }: Past) => (given ? `“${given}”` : "“I don’t know”");

function describe(correct: boolean, [latest, ...earlier]: Past[]) {
  if (!latest) return `${correct ? "correct" : "missed"}, your answer was not saved back then`;
  const day = new Date(latest.at).toLocaleDateString(undefined, { dateStyle: "medium" });
  const before = earlier.length ? `. Before that: ${earlier.map(said).join(", ")}` : "";
  return `you answered ${said(latest)} on ${day}${before}`;
}
