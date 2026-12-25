import { useEffect, useRef, useState } from "react";
import { Drawing, type Stroke } from "./Drawing";

interface Props {
  questionId: string;
  note: string;
  onNote: (note: string) => void;
  drawing: Stroke[];
  onDrawing: (drawing: Stroke[]) => void;
  calculator: boolean;
}

/**
 * Typed notes and a drawing for one question, both saved with the quiz. Expanding the box makes room
 * and offers the calculator. One of the three shows at a time: a phone has no room for more.
 */
export function Scratch({ questionId, note, onNote, drawing, onDrawing, calculator }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [tool, setTool] = useState<"type" | "draw">("type");
  const [calculating, setCalculating] = useState(false);
  // Desmos loads when first opened and is then only hidden, so that work in it is kept.
  const [loaded, setLoaded] = useState(false);
  const box = useRef<HTMLElement>(null);
  const showCalculator = expanded && calculating;

  useEffect(() => {
    setExpanded(false);
    // Work saved for this question is what shows first; otherwise the last tool stays chosen.
    if (note && !drawing.length) setTool("type");
    if (drawing.length && !note) setTool("draw");
  }, [questionId]);
  useEffect(() => {
    if (expanded) box.current?.scrollIntoView({ block: calculating ? "start" : "nearest" });
  }, [expanded, calculating, tool]);

  const tab = (label: string, chosen: boolean, choose: () => void) => (
    <button className="tab" aria-pressed={chosen} onClick={choose}>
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
        {expanded ? (
          <div role="group" aria-label="Scratch space tools">
            {tab("Type", !calculating && tool === "type", write("type"))}
            {tab("Draw", !calculating && tool === "draw", write("draw"))}
            {calculator &&
              tab("Calculator", calculating, () => {
                setLoaded(true);
                setCalculating(true);
              })}
          </div>
        ) : (
          <h2>Scratch space</h2>
        )}
        <button className="quiet" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Collapse" : "Expand"}
        </button>
      </div>
      {!showCalculator &&
        (tool === "type" ? (
          <textarea
            id="scratch"
            aria-label="Notes"
            className={expanded ? "tall" : undefined}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Work it out here"
            value={note}
            onChange={(e) => onNote(e.target.value)}
          />
        ) : (
          <Drawing
            key={questionId}
            strokes={drawing}
            onChange={onDrawing}
            preview={!expanded}
            onOpen={() => setExpanded(true)}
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
