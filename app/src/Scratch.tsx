import { useEffect, useRef, useState } from "react";
import { Drawing, type Stroke } from "./Drawing";

interface Props {
  questionId: string;
  note: string;
  onNote: (note: string) => void;
  drawing: Stroke[];
  onDrawing: (drawing: Stroke[]) => void;
  calculator: boolean;
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
  /** Beside the question instead of below it, where it is always open. */
  beside: boolean;
}

/**
 * One space with tabs for typed notes, a drawing and the calculator. Notes and drawing are saved with
 * the quiz. The tabs always show, and tapping one opens the space.
 */
export function Scratch(props: Props) {
  const { questionId, note, onNote, drawing, onDrawing, calculator, onExpand, beside } = props;
  const expanded = props.expanded || beside;
  const [tool, setTool] = useState<"type" | "draw">("type");
  const [calculating, setCalculating] = useState(false);
  // Desmos loads when first opened and is then only hidden, so that work in it is kept.
  const [loaded, setLoaded] = useState(false);
  const box = useRef<HTMLElement>(null);
  const showCalculator = expanded && calculating && calculator;

  useEffect(() => {
    // Work saved for this question is what shows first; otherwise the last tool stays chosen.
    if (note && !drawing.length) setTool("type");
    if (drawing.length && !note) setTool("draw");
  }, [questionId]);
  useEffect(() => {
    // Closed, the space previews the notes or drawing.
    if (!expanded) setCalculating(false);
  }, [expanded]);
  useEffect(() => {
    if (expanded && !beside) box.current?.scrollIntoView({ block: calculating ? "start" : "nearest" });
  }, [expanded, beside, calculating, tool]);

  const tab = (label: string, chosen: boolean, choose: () => void) => (
    <button
      className="tab"
      aria-pressed={chosen}
      onClick={() => {
        choose();
        onExpand(true);
      }}
    >
      {label}
    </button>
  );
  const write = (next: typeof tool) => () => {
    setTool(next);
    setCalculating(false);
  };

  return (
    <section className="scratch" ref={box} aria-label="Scratch space">
      <div className="scratch-bar">
        <div role="group" aria-label="Scratch space tools">
          {tab("Type", !calculating && tool === "type", write("type"))}
          {tab("Draw", !calculating && tool === "draw", write("draw"))}
          {calculator &&
            tab("Calculator", calculating, () => {
              setLoaded(true);
              setCalculating(true);
            })}
        </div>
        {!beside && (
          <button className="quiet" aria-expanded={expanded} onClick={() => onExpand(!expanded)}>
            {expanded ? "Collapse" : "Expand"}
          </button>
        )}
      </div>
      {!showCalculator &&
        (tool === "type" ? (
          <Notes key={questionId} value={note} onChange={onNote} expanded={expanded} />
        ) : (
          <Drawing
            key={questionId}
            strokes={drawing}
            onChange={onDrawing}
            preview={!expanded}
            onOpen={() => onExpand(true)}
          />
        ))}
      {loaded && (
        <iframe
          src="https://www.desmos.com/calculator"
          title="Desmos graphing calculator"
          referrerPolicy="no-referrer"
          hidden={!showCalculator}
        />
      )}
    </section>
  );
}

function Notes(props: { value: string; onChange: (value: string) => void; expanded: boolean }) {
  const { value, onChange, expanded } = props;
  const [cleared, setCleared] = useState("");
  return (
    <>
      <textarea
        id="scratch"
        aria-label="Notes"
        className={expanded ? "tall" : undefined}
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder="Work it out here"
        value={value}
        onChange={(e) => {
          setCleared("");
          onChange(e.target.value);
        }}
      />
      {expanded && (
        <div className="scratch-actions">
          <button
            className="quiet"
            disabled={!cleared}
            onClick={() => {
              onChange(cleared);
              setCleared("");
            }}
          >
            Undo clear
          </button>
          <button
            className="quiet"
            disabled={!value}
            onClick={() => {
              setCleared(value);
              onChange("");
            }}
          >
            Clear
          </button>
        </div>
      )}
    </>
  );
}
