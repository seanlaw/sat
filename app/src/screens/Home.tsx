import { useContext, useMemo } from "react";
import type { Account } from "../account";
import { VaultContext } from "../context";
import { matching, type Filter, type Plan } from "../picker";
import type { Progress } from "../progress";
import { SECTIONS, type Difficulty, type Section } from "../questions";
import { Who } from "./Login";

export interface Choices extends Filter {
  /** 0 for no limit */
  count: number;
}

export const DEFAULTS: Choices = { section: "math", topic: "", difficulty: "", missedOnly: false, count: 10 };

interface Props {
  progress: Progress;
  choices: Choices;
  onChoose: (choices: Choices) => void;
  onStart: (plan: Plan) => void;
  onContinue: () => void;
  onHistory: () => void;
  /** For the administrator only. */
  onStudents?: () => void;
  /** Who is signed in, if progress is kept online. */
  account: Account | null;
  onLogOut: () => void;
  onLock: () => void;
}

export function Segments<T extends string | number>(props: {
  label: string;
  options: [value: T, label: string, spoken?: string][];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="segments">
      <legend>{props.label}</legend>
      <div>
        {props.options.map(([value, label, spoken]) => (
          <label key={value}>
            <input
              type="radio"
              name={props.label}
              aria-label={spoken}
              checked={value === props.value}
              onChange={() => props.onChange(value)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Home({ progress, choices, onChoose, onStart, onContinue, onHistory, onStudents, account, onLogOut, onLock }: Props) {
  const { questions } = useContext(VaultContext)!;
  const set = (change: Partial<Choices>) => onChoose({ ...choices, ...change });

  const { answered, total, topics } = useMemo(() => {
    const all = [...questions.values()].filter((q) => q.section === choices.section);
    const topics = new Map<string, Set<string>>();
    for (const q of all) topics.set(q.domain, (topics.get(q.domain) ?? new Set()).add(q.skill));
    return {
      total: all.length,
      answered: all.filter((q) => q.id in progress.results).length,
      topics,
    };
  }, [questions, progress, choices.section]);

  const pool = matching(questions.values(), choices, progress);
  const missed = matching(questions.values(), { ...choices, missedOnly: true }, progress).length;
  const { count: wanted, ...filter } = choices;
  const size = Math.min(wanted, pool.length);
  const quiz = progress.quiz;

  return (
    <div className="screen">
      <header className="bar">
        <h1>SAT quiz</h1>
        {onStudents && (
          <button className="small" onClick={onStudents}>
            Students
          </button>
        )}
        <button className="small" onClick={onLock}>
          Lock
        </button>
      </header>
      <main className="scroll home">
        {account && <Who account={account} onLogOut={onLogOut} />}
        {quiz && (
          <button className="continue" onClick={onContinue}>
            <strong>Continue your quiz</strong>
            <span>
              {quiz.given.length}
              {quiz.plan?.total === 0 ? "" : ` of ${quiz.plan?.total ?? quiz.ids.length}`} answered
            </span>
          </button>
        )}
        <Segments<Section>
          label="Section"
          options={Object.entries(SECTIONS) as [Section, string][]}
          value={choices.section}
          onChange={(section) => set({ section, topic: "" })}
        />
        <div className="answered">
          <p className="muted stats">
            {answered
              ? `${answered} of ${total} questions answered`
              : `${total} questions, none answered yet`}
          </p>
          {Object.keys(progress.results).length > 0 && (
            <button className="small" onClick={onHistory}>
              Past questions
            </button>
          )}
        </div>
        <div className="field">
          <label htmlFor="topic">Topic</label>
          <select id="topic" value={choices.topic} onChange={(e) => set({ topic: e.target.value })}>
            <option value="">All topics</option>
            {[...topics].map(([domain, skills]) => (
              <optgroup key={domain} label={domain}>
                <option value={`domain:${domain}`}>All of {domain}</option>
                {[...skills].map((skill) => (
                  <option key={skill} value={`skill:${skill}`}>
                    {skill}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <Segments<Difficulty | "">
          label="Difficulty"
          options={[
            ["", "All"],
            ["Easy", "Easy"],
            ["Medium", "Medium"],
            ["Hard", "Hard"],
          ]}
          value={choices.difficulty}
          onChange={(difficulty) => set({ difficulty })}
        />
        <p className="muted stats">
          Adapts to you{choices.difficulty && ` within ${choices.difficulty}`}: a right answer brings a harder
          question, a wrong one an easier one. Now and then, one you missed over a week ago comes back.
        </p>
        <Segments
          label="Number of questions"
          options={[...[5, 10, 20, 30].map((n): [number, string] => [n, String(n)]), [0, "∞", "Unlimited"]]}
          value={choices.count}
          onChange={(count) => set({ count })}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={choices.missedOnly}
            onChange={(e) => set({ missedOnly: e.target.checked })}
          />
          <span>Only questions I missed ({missed})</span>
        </label>
      </main>
      <footer className="actions">
        <button
          className="primary"
          disabled={!pool.length}
          onClick={() => onStart({ filter, total: size })}
        >
          {!pool.length
            ? "No questions match"
            : size
              ? `Start ${size} question${size === 1 ? "" : "s"}`
              : "Start unlimited quiz"}
        </button>
      </footer>
    </div>
  );
}
