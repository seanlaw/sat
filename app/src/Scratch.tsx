import { useEffect, useRef, useState } from "react";

interface Props {
  questionId: string;
  value: string;
  onChange: (value: string) => void;
  calculator: boolean;
}

/**
 * Notes for one question, saved with the quiz. Expanding the box makes room and offers the calculator,
 * which takes the place of the notes while it is open: a phone has no room for both.
 */
export function Scratch({ questionId, value, onChange, calculator }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [calculating, setCalculating] = useState(false);
  // Desmos loads when first opened and is then only hidden, so that work in it is kept.
  const [loaded, setLoaded] = useState(false);
  const box = useRef<HTMLElement>(null);
  const showCalculator = expanded && calculating;

  useEffect(() => setExpanded(false), [questionId]);
  useEffect(() => {
    if (expanded) box.current?.scrollIntoView({ block: calculating ? "start" : "nearest" });
  }, [expanded, calculating]);

  return (
    <section className="scratch" ref={box}>
      <div>
        <label htmlFor="scratch">Scratch space</label>
        {calculator && expanded && (
          <button
            className="quiet"
            aria-expanded={calculating}
            onClick={() => {
              setLoaded(true);
              setCalculating(!calculating);
            }}
          >
            {calculating ? "Hide calculator" : "Calculator"}
          </button>
        )}
        <button className="quiet" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Collapse" : "Expand"}
        </button>
      </div>
      <textarea
        id="scratch"
        className={expanded ? "tall" : undefined}
        hidden={showCalculator}
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder="Work it out here"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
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
