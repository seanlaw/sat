// Turns the text of a question (a small part of Markdown, with LaTeX between \( and \)) into a tree.
export type Inline =
  | { type: "text"; text: string }
  | { type: "math"; latex: string }
  | { type: "figure"; path: string }
  | { type: "em" | "strong" | "u" | "sup" | "sub"; children: Inline[] };

export type Block =
  | { type: "paragraph"; lines: Inline[][] }
  | { type: "list"; ordered: boolean; start: number; items: Inline[][] }
  | { type: "table"; head: Inline[][]; rows: Inline[][][] };

const INLINE =
  /\\\((?<latex>.*?)\\\)|!\[[^\]]*\]\((?<figure>[^)]+)\)|<(?<tag>u|sup|sub)>(?<tagged>.*?)<\/\k<tag>>|\*\*(?<strong>(?:\\\(.*?\\\)|[^*]|\*(?!\*))+?)\*\*|\*(?<em>(?:\\\(.*?\\\)|[^*])+)\*/gs;

export function parseInline(source: string): Inline[] {
  const nodes: Inline[] = [];
  let end = 0;
  const text = (to: number) => to > end && nodes.push({ type: "text", text: source.slice(end, to) });
  for (const match of source.matchAll(INLINE)) {
    text(match.index);
    end = match.index + match[0].length;
    const { latex, figure, tag, tagged, strong, em } = match.groups!;
    if (latex !== undefined) nodes.push({ type: "math", latex });
    else if (figure) nodes.push({ type: "figure", path: figure });
    else if (tag) nodes.push({ type: tag as "u" | "sup" | "sub", children: parseInline(tagged) });
    else if (strong) nodes.push({ type: "strong", children: parseInline(strong) });
    else nodes.push({ type: "em", children: parseInline(em) });
  }
  text(source.length);
  // Punctuation after an equation joins it, so that a line never starts with a lone full stop.
  nodes.forEach((node, i) => {
    const next = nodes[i + 1];
    if (node.type !== "math" || next?.type !== "text") return;
    const mark = /^[.,;:?!]+/.exec(next.text)?.[0];
    if (!mark) return;
    node.latex += `\\text{${mark}}`;
    next.text = next.text.slice(mark.length);
  });
  return nodes;
}

/** Splits at the bars that are not inside LaTeX. */
function cells(line: string) {
  const parts = line.trim().replace(/^\||\|$/g, "").match(/(?:\\\(.*?\\\)|[^|])+|(?<=\|)(?=\|)/g) ?? [];
  return parts.map((cell) => parseInline(cell.trim()));
}

const RULE = /^\|(\s*:?-+:?\s*\|)+$/;
const ITEM = /^(?:[-•]|(\d{1,2})[.)])\s+(.*)$/;

export function parseBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null;
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      open = null;
      continue;
    }
    if (line.startsWith("|") && RULE.test(lines[i + 1]?.trim() ?? "")) {
      blocks.push((open = { type: "table", head: cells(line), rows: [] }));
      i++;
      continue;
    }
    if (open?.type === "table" && line.startsWith("|")) {
      open.rows.push(cells(line));
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      if (open?.type !== "list" || open.ordered !== !!item[1])
        blocks.push((open = { type: "list", ordered: !!item[1], start: Number(item[1] ?? 1), items: [] }));
      open.items.push(parseInline(item[2]));
      continue;
    }
    if (open?.type !== "paragraph") blocks.push((open = { type: "paragraph", lines: [] }));
    open.lines.push(parseInline(line));
  }
  return blocks;
}
