import { useContext, useMemo, useState } from "react";
import { VaultContext } from "../context";
import { historyOf, type Past, type Progress } from "../progress";
import { SECTIONS, type Section } from "../questions";
import { Segments } from "./Home";
import { Review } from "./Results";

const PAGE = 20;

/** The user's own past questions with their answers. Statistics are for the administrator only. */
export function History(props: { progress: Progress; section: Section; onBack: () => void }) {
  const { questions } = useContext(VaultContext)!;
  const [section, setSection] = useState(props.section);
  const [show, setShow] = useState<"" | "missed" | "correct">("");
  const [shown, setShown] = useState(PAGE);
  const past = useMemo(
    () => historyOf(props.progress).filter(({ id }) => questions.get(id)?.section === section),
    [props.progress, questions, section],
  );
  const chosen = past.filter(({ correct }) => !show || correct === (show === "correct"));

  return (
    <div className="screen">
      <header className="bar">
        <h1>Past questions</h1>
        <button className="small" onClick={props.onBack}>
          Back
        </button>
      </header>
      <main className="scroll history">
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
          {chosen.slice(0, shown).map(({ id, correct, answers }) => (
            <li key={id}>
              <Review
                question={questions.get(id)!}
                given={answers[0]?.given ?? ""}
                correct={correct}
                detail={describe(correct, answers)}
              />
            </li>
          ))}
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
