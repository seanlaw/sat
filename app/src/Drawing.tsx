import { useEffect, useRef, useState } from "react";

/** One line as x, y, x, y, … in thousandths of the width of the drawing area. */
export type Stroke = number[];

interface Props {
  strokes: Stroke[];
  onChange: (strokes: Stroke[]) => void;
  /** Collapsed: shows the top of the drawing, and a tap opens it. */
  preview: boolean;
  onOpen: () => void;
}

const UNITS = 1000;

function paint(canvas: HTMLCanvasElement, strokes: Stroke[]) {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width) return;
  const sharpness = window.devicePixelRatio || 1;
  canvas.width = width * sharpness; // also clears it
  canvas.height = height * sharpness;
  const context = canvas.getContext("2d")!;
  const scale = canvas.width / UNITS;
  context.scale(scale, scale);
  context.lineWidth = (2.5 * UNITS) / width;
  context.lineCap = context.lineJoin = "round";
  context.strokeStyle = getComputedStyle(canvas).color;
  for (const s of strokes) {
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
    const scale = UNITS / box.width;
    const moves = event.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const { clientX, clientY } of moves.length ? moves : [event]) {
      const x = Math.round((clientX - box.left) * scale);
      const y = Math.round((clientY - box.top) * scale);
      const n = stroke.length;
      if (!n || Math.hypot(x - stroke[n - 2], y - stroke[n - 1]) >= 4) stroke.push(x, y);
    }
    paint(canvas.current!, [...strokes, stroke]);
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
      {!strokes.length && <p>{preview ? "Tap to draw" : "Draw with your finger"}</p>}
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
