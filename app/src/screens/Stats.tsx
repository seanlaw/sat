import { useContext, useMemo, useState } from "react";
import { VaultContext } from "../context";
import type { Attempt } from "../progress";
import { SECTIONS, type Section } from "../questions";
import { clock, ENOUGH, PACE, statsOf, type Tally } from "../stats";
import { Segments } from "./Home";
import { Review } from "./Results";

const PAGE = 20;
const percent = ({ correct, answers }: Tally) => `${Math.round((100 * correct) / answers)}%`;

/** One student's statistics. */
export function StatsScreen(props: { name: string; attempts: Attempt[]; tries: number[]; onBack: () => void }) {
  const { questions } = useContext(VaultContext)!;
  const [section, setSection] = useState<Section>("math");
  const [shown, setShown] = useState(PAGE);
  const stats = useMemo(() => statsOf(props.attempts, questions, section), [props.attempts, questions, section]);
  const weak = stats.topics.filter((t) => t.weak);

  return (
    <div className="screen">
      <header className="bar">
        <h1>{props.name}</h1>
        <button className="small" onClick={props.onBack}>
          Back
        </button>
      </header>
      <main className="scroll stats-page">
        <Segments<Section>
          label="Section"
          options={Object.entries(SECTIONS) as [Section, string][]}
          value={section}
          onChange={(next) => {
            setSection(next);
            setShown(PAGE);
          }}
        />
        {!stats.answers ? (
          <p className="muted">No answers in this section yet.</p>
        ) : (
          <>
            <dl className="figures">
              <div>
                <dt>Level</dt>
                <dd>{stats.level}</dd>
              </div>
              <div>
                <dt>Correct</dt>
                <dd>{percent(stats)}</dd>
              </div>
              <div>
                <dt>Typical time</dt>
                <dd>{stats.seconds === undefined ? "–" : clock(stats.seconds)}</dd>
              </div>
            </dl>
            <p className="muted">
              {stats.answers} answer{stats.answers === 1 ? "" : "s"}. The level is the difficulty, from 1 to 99, at which
              about half are right. The SAT allows about {clock(PACE[section])} per question.
            </p>

            <h2>Trouble topics</h2>
            <p className="muted">
              {weak.length
                ? "Clearly below this student’s overall level, weakest first."
                : "No topic stands out as clearly weaker than the others so far."}
            </p>
            {weak.length > 0 && <Topics topics={weak} />}

            <h2>All topics</h2>
            <p className="muted">Weakest first. A topic needs {ENOUGH} answers to be judged.</p>
            <Topics topics={stats.topics} />

            <h2>Difficulty</h2>
            <table className="tallies">
              <tbody>
                {stats.difficulties.map(([name, t]) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    <td>{t.answers ? `${t.correct} of ${t.answers} right` : "None yet"}</td>
                    <td>{t.seconds === undefined ? "–" : clock(t.seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h2>Missed questions ({stats.missed.length})</h2>
            <p className="muted">The latest answer was wrong. Open one to see the question.</p>
            <ol className="review">
              {stats.missed.slice(0, shown).map(({ question, last, times }, i) => (
                <li key={question.id}>
                  <Review
                    number={i + 1}
                    question={question}
                    given={last.given ?? ""}
                    correct={false}
                    detail={[
                      last.given === undefined ? "missed" : last.given ? `answered ${last.given}` : "did not know",
                      ...(last.seconds === undefined ? [] : [clock(last.seconds)]),
                      ...(times > 1 ? [`missed ${times} times`] : []),
                    ].join(", ")}
                  />
                </li>
              ))}
            </ol>
            {stats.missed.length > shown && (
              <button className="quiet" onClick={() => setShown(shown + PAGE)}>
                Show more
              </button>
            )}
          </>
        )}
        <h2>Wrong quiz passwords ({props.tries.length})</h2>
        {props.tries.length > 0 && (
          <ul className="tries">
            {props.tries
              .slice(-PAGE)
              .reverse()
              .map((at, i) => (
                <li key={i}>{new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</li>
              ))}
          </ul>
        )}
        <p className="muted">
          {props.tries.length > PAGE && `The latest ${PAGE}. `}What was typed is not recorded.
        </p>
      </main>
    </div>
  );
}

function Topics({ topics }: { topics: ReturnType<typeof statsOf>["topics"] }) {
  return (
    <ul className="topics">
      {topics.map((t) => (
        <li key={t.skill}>
          <span>{t.skill}</span>
          <strong>{t.answers < ENOUGH ? "–" : `Level ${t.level}`}</strong>
          <small>
            {t.correct} of {t.answers} right{t.seconds !== undefined && `, ${clock(t.seconds)} each`}
          </small>
        </li>
      ))}
    </ul>
  );
}
