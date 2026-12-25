import { useEffect, useRef, useState } from "react";

/** One line as x, y, x, y, … in thousandths of the width of the drawing area, or less if shrunk to fit. */
export type Stroke = number[];

interface Props {
  strokes: Stroke[];
  onChange: (strokes: Stroke[]) => void;
  /** Collapsed: shows the top of the drawing, and a tap opens it. */
  preview: boolean;
  onOpen: () => void;
}

const UNITS = 1000;

/** How many units the width stands for: more than usual when a drawing made in a taller area must shrink to fit. */
function unitsAcross(width: number, height: number, strokes: Stroke[]) {
  let lowest = 0;
  for (const s of strokes) for (let i = 1; i < s.length; i += 2) lowest = Math.max(lowest, s[i]);
  return Math.max(UNITS, (lowest * width) / height);
}

function paint(canvas: HTMLCanvasElement, strokes: Stroke[], adding?: Stroke) {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width) return;
  const sharpness = window.devicePixelRatio || 1;
  canvas.width = width * sharpness; // also clears it
  canvas.height = height * sharpness;
  const context = canvas.getContext("2d")!;
  const units = unitsAcross(width, height, strokes);
  const scale = canvas.width / units;
  context.scale(scale, scale);
  context.lineWidth = (2.5 * units) / width;
  context.lineCap = context.lineJoin = "round";
  context.strokeStyle = getComputedStyle(canvas).color;
  for (const s of adding ? [...strokes, adding] : strokes) {
    context.beginPath();
    context.moveTo(s[0], s[1]);
    // Curves through the middle of each pair of points look smoother than straight pieces.
    for (let i = 2; i < s.length - 2; i += 2)
      context.quadraticCurveTo(s[i], s[i + 1], (s[i] + s[i + 2]) / 2, (s[i + 1] + s[i + 3]) / 2);
    context.lineTo(s[s.length - 2], s[s.length - 1]); // a tap leaves a dot
    context.stroke();
  }
}

export function Drawing({ strokes, onChange, preview, onOpen }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = useRef<{ pointer: number; stroke: Stroke } | null>(null);
  const shown = useRef(strokes);
  const [cleared, setCleared] = useState<Stroke[] | null>(null);

  useEffect(() => {
    shown.current = strokes;
    paint(canvas.current!, strokes);
  }, [strokes]);

  useEffect(() => {
    const again = () => paint(canvas.current!, shown.current);
    const size = new ResizeObserver(again);
    size.observe(canvas.current!);
    const dark = matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", again);
    return () => {
      size.disconnect();
      dark.removeEventListener("change", again);
    };
  }, []);

  function add(event: React.PointerEvent) {
    const { stroke } = current.current!;
    const box = canvas.current!.getBoundingClientRect();
    const scale = unitsAcross(box.width, box.height, strokes) / box.width;
    const moves = event.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const { clientX, clientY } of moves.length ? moves : [event]) {
      const x = Math.round((clientX - box.left) * scale);
      // Rounded down and kept inside, so that a new line never makes the drawing shrink.
      const y = Math.floor(Math.min(Math.max(clientY - box.top, 0), box.height) * scale);
      const n = stroke.length;
      if (!n || Math.hypot(x - stroke[n - 2], y - stroke[n - 1]) >= 4) stroke.push(x, y);
    }
    paint(canvas.current!, strokes, stroke);
  }

  function finish(event: React.PointerEvent) {
    if (current.current?.pointer !== event.pointerId) return;
    const { stroke } = current.current;
    current.current = null;
    setCleared(null);
    onChange([...strokes, stroke]);
  }

  return (
    <div className={preview ? "drawing preview" : "drawing"}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={strokes.length ? "Your drawing" : "Empty drawing area"}
        onClick={preview ? onOpen : undefined}
        onPointerDown={(event) => {
          if (preview || current.current || event.button !== 0) return; // one finger draws, a resting palm does not
          event.currentTarget.setPointerCapture(event.pointerId);
          current.current = { pointer: event.pointerId, stroke: [] };
          add(event);
        }}
        onPointerMove={(event) => current.current?.pointer === event.pointerId && add(event)}
        onPointerUp={finish}
        onPointerCancel={finish}
      />
      {!strokes.length && <p>{preview ? "Tap to draw" : "Draw here"}</p>}
      {!preview && (
        <div className="scratch-actions">
          <button
            className="quiet"
            disabled={!strokes.length && !cleared}
            onClick={() => {
              onChange(cleared ?? strokes.slice(0, -1));
              setCleared(null);
            }}
          >
            Undo
          </button>
          <button
            className="quiet"
            disabled={!strokes.length}
            onClick={() => {
              setCleared(strokes);
              onChange([]);
            }}
          >
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
