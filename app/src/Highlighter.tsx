import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { addSpan, spanAt, wordsOf, type Span } from "./spans";

const BLOCKS = "p, li, th, td";

interface Piece {
  node: Text;
  start: number;
}

/** The text on the screen, and where paragraphs and cells start in it. */
function readText(box: HTMLElement) {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const pieces: Piece[] = [];
  const breaks = new Set<number>();
  let text = "";
  let block: Element | null | undefined;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement!;
    // The first is gone once the figure is there, the second is for screen readers.
    if (parent.closest(".figure-missing, .katex-mathml")) continue;
    if (block !== (block = parent.closest(BLOCKS))) breaks.add(text.length);
    pieces.push({ node, start: text.length });
    text += node.data;
  }
  return { text, pieces, breaks };
}

/** Where a part of the text is on the screen: a box for each line. */
function boxesOf(pieces: Piece[], [start, end]: Span): DOMRect[] {
  return pieces.flatMap(({ node, start: offset }) => {
    const from = Math.max(0, start - offset);
    const to = Math.min(node.length, end - offset);
    if (from >= to || !node.data.slice(from, to).trim()) return [];
    const range = document.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    return [...range.getClientRects()];
  });
}

/** Finds the word closest to a point, in the page as it is laid out now. */
function wordFinder(box: HTMLElement) {
  const { text, pieces, breaks } = readText(box);
  const top = box.getBoundingClientRect().top;
  const words = wordsOf(text, breaks).flatMap((span) =>
    boxesOf(pieces, span).map((rect) => ({ span, rect })),
  );
  return (x: number, y: number) => {
    const moved = box.getBoundingClientRect().top - top; // the page may scroll meanwhile
    let best: Span | null = null;
    let least = Infinity;
    let far = true;
    for (const { span, rect } of words) {
      const dx = Math.max(rect.left - x, 0, x - rect.right);
      const dy = Math.max(rect.top + moved - y, 0, y - rect.bottom - moved);
      const distance = dy * 1000 + dx; // the closest line first
      if (distance < least) {
        least = distance;
        best = span;
        far = dx > 24 || dy > 16;
      }
    }
    return best && { word: best, far };
  };
}

type Mark = Record<"left" | "top" | "width" | "height", number>;

interface Drag {
  find: ReturnType<typeof wordFinder>;
  from: Span;
  x: number;
  y: number;
  moved: boolean;
}

/**
 * Shows the highlights in its content. While `on`, dragging across words highlights them, tapping a word
 * does so too, and tapping a highlight removes it. A finger moving up or down still scrolls.
 */
export function Highlighter(props: {
  on: boolean;
  spans: Span[];
  onChange: (spans: Span[]) => void;
  children: ReactNode;
}) {
  const { on, spans, onChange } = props;
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<Span | null>(null);

  const [marks, setMarks] = useState<Mark[]>([]);
  const measure = useCallback(() => {
    const { left, top } = box.current!.getBoundingClientRect();
    const { pieces } = readText(box.current!);
    const shown = draft ? addSpan(spans, draft) : spans;
    setMarks(
      shown.flatMap((span) =>
        boxesOf(pieces, span).map((r) => ({ left: r.left - left, top: r.top - top, width: r.width, height: r.height })),
      ),
    );
  }, [spans, draft]);
  useLayoutEffect(() => {
    measure();
    // Lines break elsewhere when the window turns, or a font or figure arrives. Wide tables scroll sideways.
    const element = box.current!;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener("scroll", measure, true);
    let current = true;
    void document.fonts.ready.then(() => current && measure());
    return () => {
      current = false;
      observer.disconnect();
      element.removeEventListener("scroll", measure, true);
    };
  }, [measure]);

  const end = () => {
    drag.current = null;
    setDraft(null);
  };
  const reach = (event: PointerEvent): Span | null => {
    const { find, from } = drag.current!;
    const to = find(event.clientX, event.clientY)?.word;
    return to ? [Math.min(from[0], to[0]), Math.max(from[1], to[1])] : null;
  };

  return (
    <div
      ref={box}
      className={on ? "highlighter on" : "highlighter"}
      onPointerDown={(event) => {
        if (!on || !event.isPrimary || event.button) return;
        const find = wordFinder(box.current!);
        const start = find(event.clientX, event.clientY);
        if (!start || start.far) return;
        event.preventDefault(); // no text selection by mouse
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { find, from: start.word, x: event.clientX, y: event.clientY, moved: false };
      }}
      onPointerMove={(event) => {
        const now = drag.current;
        if (!now) return;
        now.moved ||= Math.hypot(event.clientX - now.x, event.clientY - now.y) > 8;
        if (now.moved) setDraft(reach(event));
      }}
      onPointerUp={(event) => {
        const now = drag.current;
        if (!now) return;
        const tapped = !now.moved && spanAt(spans, now.from);
        const added = now.moved ? reach(event) : now.from;
        if (tapped) onChange(spans.filter((s) => s !== tapped));
        else if (added) onChange(addSpan(spans, added));
        end();
      }}
      onPointerCancel={end} // the finger scrolls
    >
      {props.children}
      {marks.map((mark, i) => (
        <span key={i} className="highlight" style={mark} />
      ))}
    </div>
  );
}
