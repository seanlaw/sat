#!/usr/bin/env python3
"""Extract SAT questions from College Board Question Bank PDFs into JSON.

    pip install -r src/requirements.txt
    python src/extract_questions.py               # extract, then check
    python src/extract_questions.py --check-only  # check the saved files again

reads   math/sat-math.pdf and reading_writing/sat-reading-writing.pdf
writes  math/math.json and reading_writing/reading_writing.json,
        plus one PNG per graph or diagram in a figures/ folder beside each.

All of these are encrypted files in encrypted/, with .enc added to their names.
They are decrypted in memory only: see encrypt_files.py, also for how to view or
edit one. The password comes from the variable GITHUB_SAT_DECRYPTION_KEY.

How page content appears in the JSON strings:
  equations        LaTeX between \\( and \\)
  italics, bold    *text* and **text**
  underlining      <u>text</u>
  tables           Markdown tables
  graphs, diagrams ![Figure](figures/<random name>.png)

Every question also gets a "Difficulty Score" from 1 to 99, an estimate that is not
from the PDF: see difficulty.py.

Names of encrypted files are public, so figure names are random and say nothing
about the question. Only the JSON links the two. A new run looks up the names in
the previous JSON and keeps them.

Older equations are small pictures in the PDF. equation_images.json holds their
transcriptions, keyed by a hash of the picture. If a newer export contains a
picture that is not listed, the script saves it as a figure and reports it.

Every run ends with the checks described in check_questions.py. Each problem is
printed with its question ID, and the exit status is 1 if there are any. A line
marked "note" is a contradiction in the PDF itself, copied as it stands.
"""

import argparse
import hashlib
import json
import re
import secrets
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import pymupdf

import check_questions
import difficulty
import encrypt_files
import math_latex
import pdf_stream
import typed_math

HERE = Path(__file__).resolve().parent
SECTIONS = {  # names of files in encrypted/
    "math": ("math/sat-math.pdf", "math/math.json"),
    "reading_writing": ("reading_writing/sat-reading-writing.pdf", "reading_writing/reading_writing.json"),
}
FIELDS = ("Assessment", "Test", "Domain", "Skill", "Difficulty")
LEFT_EDGE, RIGHT_EDGE = 18, 594  # margins of the page body, in points
QUOTE_INDENT = 48  # left margin of quoted passages, which are indented on both sides
FIGURE_DPI = 200

GLYPHS = math_latex.GlyphTable(HERE / "mathjax_glyphs.json")


@lru_cache(maxsize=None)
def pictures():
    """Transcriptions of the equations that are pictures in the PDF."""
    return json.loads(encrypt_files.read("equation_images.json"))


@dataclass
class Item:
    """Something on a line: a piece of text or an equation."""

    x0: float
    x1: float
    top: float
    bottom: float
    text: str
    kind: str = "text"  # text, math (compact notation), picture (same, from an image)
    style: str = "regular"
    underlined: bool = False
    raised: int = 0  # 1 superscript, -1 subscript
    run: int = 0


@dataclass
class Line:
    base: float
    items: list = field(default_factory=list)
    page: int = 0
    bullet: bool = False

    @property
    def x0(self):
        return min(i.x0 for i in self.items)

    @property
    def x1(self):
        return max(i.x1 for i in self.items)

    @property
    def plain(self):
        return "".join(i.text for i in sorted(self.items, key=lambda i: i.x0)).replace("\xa0", " ").strip()


@dataclass
class Block:
    """A figure or a table, which stands on its own between lines."""

    box: tuple
    text: str = ""
    page: int = 0
    rows: list = field(default_factory=list)  # table cells


# --- reading a page ----------------------------------------------------------


def picture_key(doc, xref):
    kind, mask = doc.xref_get_key(xref, "SMask")
    data = doc.xref_stream(xref)
    if kind == "xref":
        data += doc.xref_stream(int(mask.split()[0]))
    return hashlib.md5(data).hexdigest()


def is_body_text(ev):
    return type(ev) is pdf_stream.Text and ev.glyph is not None


def header_bottom(events):
    """Lower edge of the grey metadata table, or 0 on a continuation page."""
    if not any(is_body_text(e) and e.size > 13 for e in events):
        return 0
    grey = [e.box[3] for e in events
            if type(e) is pdf_stream.Path and e.tag == "Table" and 0.5 < e.fill[0] < 0.9]  # fmt: skip
    return max(grey)


def split_events(events):
    """Separate text, equations, table borders, underlines, images and artwork."""
    texts, runs, borders, underlines, images, art = [], [], [], [], [], []
    run, i = ([], []), 0

    def close():
        nonlocal run
        if run[0]:
            runs.append(run)
        else:
            art.extend(run[1])
        run = ([], [])

    while i < len(events):
        ev = events[i]
        if math_latex.is_symbol(events, i):
            run[0].append(math_latex.recognise(GLYPHS, ev.ops, ev.box, i))
            i += 2
            continue
        if type(ev) is pdf_stream.Path and ev.paint == "stroke" and ev.line_width < 0.03:
            i += 1  # invisible: the outline of a symbol that belongs to the next page
            continue
        if math_latex.is_rule(ev):
            if not (run[1] and all(abs(p - q) < 0.02 for p, q in zip(ev.box, run[1][-1]))):  # filled, then stroked
                run[1].append(ev.box)
            i += 1
            continue
        close()
        if is_body_text(ev):
            texts.append(ev)
        elif type(ev) is pdf_stream.Text:
            if ev.char.strip():
                reach = ev.size * 0.8 if ev.rotated else 0  # turned labels grow to the left of their origin
                art.append((ev.x - reach, ev.y - ev.size * 0.8, ev.x + ev.size * 0.6, ev.y + ev.size * 0.2))
        elif type(ev) is pdf_stream.Image:
            images.append(ev)
        elif ev.tag == "Table":
            if max(ev.fill) < 0.05:
                borders.append(ev.box)
        elif ev.tag is not None:
            if max(ev.fill) < 0.05 and ev.box[3] - ev.box[1] < 1.5:
                underlines.append(ev.box)
        else:
            art.append(ev.box)
        i += 1
    close()
    runs = [part for nodes, rules in runs for part in split_at_borders(nodes, rules, borders)]
    return texts, runs, borders, underlines, images, art


def split_at_borders(nodes, rules, borders):
    """Cut a run where a table border passes through it: neighbouring cells can be drawn as one run."""

    def column(box):
        middle, height = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
        return sum(b[2] - b[0] < 2.5 and b[1] <= height <= b[3] and b[0] < middle for b in borders)

    parts = {}
    for kind, entries in enumerate((nodes, rules)):
        for entry in entries:
            box = entry if kind else (entry.x0, entry.y0, entry.x1, entry.y1)
            parts.setdefault(column(box), ([], []))[kind].append(entry)
    if len(parts) == 1 or not all(part[0] for part in parts.values()):
        return [(nodes, rules)]
    return [parts[c] for c in sorted(parts)]


def mark_bullets(art, lines):
    """Turn the dots of a list into Markdown list items; return the remaining artwork."""
    rest = []
    for box in art:
        x0, y0, x1, y1 = box
        middle = (y0 + y1) / 2
        line = None
        if 2 < x1 - x0 < 6 and abs((x1 - x0) - (y1 - y0)) < 0.5:
            line = next((ln for ln in lines if 0 < ln.x0 - x1 < 12 and 0 < ln.base - middle < 6), None)
        if line:
            line.bullet = True
        else:
            rest.append(box)
    return rest


def merge_boxes(boxes, gap):
    merged = []
    for box in boxes:
        box = list(box)
        again = True
        while again:
            again = False
            for other in merged:
                if (box[0] <= other[2] + gap and other[0] <= box[2] + gap
                        and box[1] <= other[3] + gap and other[1] <= box[3] + gap):  # fmt: skip
                    box = [min(box[0], other[0]), min(box[1], other[1]),
                           max(box[2], other[2]), max(box[3], other[3])]  # fmt: skip
                    merged.remove(other)
                    again = True
                    break
        merged.append(box)
    return [tuple(b) for b in merged]


def separate_drawings(art, letters):
    """Group artwork into drawings, keeping the graphs of neighbouring choices apart."""
    # A letter that no stroke crosses lies between two drawings, not beside one.
    cuts = [y for y in letters if not any(b[1] < y - 6 and b[3] > y + 6 for b in art)]
    bands = {}
    for box in art:
        bands.setdefault(sum(box[1] > y - 1 for y in cuts), []).append(box)
    return [d for band in bands.values() for d in merge_boxes(band, 26)]


def make_items(texts, runs, images, underlines, styles, doc, page_number, is_math):
    """Return positioned text and equations, plus pictures that are not equations."""
    placed, others = [], []
    for t in texts:
        style = styles.get(t.glyph)
        char = {"\ufffd": "\u00b7" if is_math else "\u02bb"}.get(t.char, t.char)
        middle = t.x + t.width / 2
        lined = any(b[0] - 0.5 <= middle <= b[2] + 0.5 and -0.5 <= b[1] - t.y <= 3 for b in underlines)
        placed.append((t.y, t.size, Item(t.x, t.x + t.width, t.y - 0.75 * t.size, t.y + 0.2 * t.size,
                                         char, "text", style, lined)))  # fmt: skip
    for n, (nodes, rules) in enumerate(runs):
        for eq in math_latex.layout(nodes, rules):
            x0, y0, x1, y1 = eq.box
            placed.append((eq.base, 0, Item(x0, x1, y0, y1, eq.text, "math", run=page_number * 10000 + n + 1)))
    for im in images:
        text = pictures().get(picture_key(doc, im.xref))
        x0, y0, x1, y1 = im.box
        if text is None or text == "FIG" or text.startswith("TAB "):
            others.append((im.box, text))
        else:
            placed.append((None, 0, Item(x0, x1, y0, y1, text, "picture")))
    return placed, others


def group_lines(placed, page):
    """Put items that share a baseline on one line."""
    lines = []
    small = []
    for base, size, item in sorted((p for p in placed if p[0] is not None), key=lambda p: (p[1] == 0, p[0])):
        if 0 < size < 8:
            small.append((base, item))
            continue
        near = [ln for ln in lines if abs(ln.base - base) < (0.7 if size else 2.2)]
        if near:
            min(near, key=lambda ln: abs(ln.base - base)).items.append(item)
        else:
            lines.append(Line(base, [item], page))
    for base, item in small:  # superscripts and subscripts
        near = [ln for ln in lines if abs(ln.base - base) < 7 and ln.x0 - 9 < item.x0 and item.x1 < ln.x1 + 9]
        if not near:
            lines.append(Line(base, [item], page))
            continue
        line = min(near, key=lambda ln: abs(ln.base - base - 1))
        item.raised = 1 if base < line.base - 0.5 else -1 if base > line.base + 0.5 else 0
        line.items.append(item)
    text_lines = list(lines)
    alone = []
    for base, _, item in placed:
        if base is not None:
            continue
        middle = (item.top + item.bottom) / 2 + 3
        near = [ln for ln in text_lines if item.top - 2 <= ln.base <= item.bottom + 3]
        if near:
            min(near, key=lambda ln: abs(ln.base - middle)).items.append(item)
        else:
            alone.append((middle, item))
    for middle, item in sorted(alone, key=lambda a: a[0]):
        near = [ln for ln in lines if ln not in text_lines and abs(ln.base - middle) < 5]
        if near:
            near[0].items.append(item)
        else:
            lines.append(Line(middle, [item], page))
    for line in lines:
        infer_styles(line)
    return sorted(lines, key=lambda ln: ln.base)


def infer_styles(line):
    """Rare accented letters come in fonts of their own: copy the neighbours' style."""
    line.items.sort(key=lambda i: i.x0)
    text = [i for i in line.items if i.kind == "text"]
    for n, item in enumerate(text):
        if item.style is None:
            around = [text[m] for m in (n - 1, n + 1) if 0 <= m < len(text) and text[m].style and text[m].text.strip()]
            around = [i.style for i in around if i.text.isalnum()] or [i.style for i in around]
            styled = around and all(s == around[0] for s in around)
            item.style = around[0] if styled else "regular"


# --- turning lines into strings ----------------------------------------------


def wrap_style(text, style, underlined):
    head = text[: len(text) - len(text.lstrip())]
    tail = text[len(text.rstrip()) :] if text.strip() else ""
    core = text.strip()
    if not core:
        return text
    if style == "italic" and not re.search(r"\w", core):
        style = "regular"  # a lone italic comma or full stop
    if style == "italic" and core.endswith("-"):
        core, tail = core[:-1], "-" + tail
    mark = {"italic": "*", "bold": "**", "bold italic": "***"}.get(style, "")
    core = f"{mark}{core}{mark}"
    if underlined:
        core = f"<u>{core}</u>"
    return head + core + tail


def render_items(items, plain=False):
    """Join the items of one paragraph. Items are in reading order."""
    out, i = "", 0
    while i < len(items):
        item = items[i]
        if item.kind != "text":
            if re.search(r"[\w,;:.%]$", out) or out.endswith(("*", "</u>")):
                out += " "
            compact, j = item.text, i + 1
            if item.kind == "math":  # rejoin an equation that wrapped onto the next line
                while j < len(items) and (
                    (items[j].kind == "math" and items[j].run == item.run)
                    or (items[j].text.isspace() and j + 1 < len(items) and items[j + 1].run == item.run)
                ):
                    if items[j].kind == "math":
                        compact += (" " if compact.endswith(",") else "") + items[j].text
                    j += 1
            body = math_latex.to_latex(compact, from_image=item.kind == "picture")
            # Sentence punctuation caught inside the equation belongs to the text.
            trail = re.search(r"[,.]$", body)
            body = body[:-1].rstrip() if trail else body
            out += f"\\({body}\\)" + (trail.group() if trail else "")
            i = j
            continue
        j = i
        while j < len(items) and items[j].kind == "text" and (
            (items[j].style, items[j].underlined, items[j].raised) == (item.style, item.underlined, item.raised)
            or (items[j].text.isspace() and items[j].underlined == item.underlined and not item.raised)
        ):
            j += 1
        while j - 1 > i and items[j - 1].text.isspace() and items[j - 1].style != item.style:
            j -= 1
        text = "".join(t.text for t in items[i:j])
        if out.endswith("\\)") and not item.raised:
            if re.match(r"[\w(“]", text):
                out += " "
            elif re.match(r"\s+[,.;:?)]", text):
                text = text.lstrip()
        if item.raised:
            tag = "sup" if item.raised > 0 else "sub"
            out += f"<{tag}>{text.strip()}</{tag}>"
        else:
            out += text if plain else wrap_style(text, item.style, item.underlined)
        i = j
    return re.sub(r"[ \xa0\u2002\u2003]+", " ", out).strip()


def first_word_width(line):
    items = sorted(line.items, key=lambda i: i.x0)
    end = items[0].x1
    for item in items:
        if item.kind == "text" and not item.text.strip():
            break
        end = item.x1
        if item.kind == "text" and item.text in "-—–":
            break
    return end - items[0].x0


def with_spaces(items):
    """Some spaces are only a gap between two letters: put them back."""
    out = []
    for item in items:
        last = out[-1] if out else None
        if (last and last.kind == item.kind == "text" and not last.raised and not item.raised
                and item.x0 - last.x1 > 1.5 and last.text.strip() and item.text.strip()):  # fmt: skip
            out.append(Item(last.x1, item.x0, last.top, last.bottom, " ", style=last.style, underlined=last.underlined and item.underlined))
        out.append(item)
    return out


def paragraphs(lines, right=RIGHT_EDGE, plain=False):
    """Join wrapped lines, keeping real line and paragraph breaks."""
    chunks, current, previous = [], [], None
    in_list = joined = False
    for line in lines:
        items = sorted(line.items, key=lambda i: i.x0)
        separator = None
        if previous is not None:
            quoted = abs(previous.x0 - QUOTE_INDENT) < 2 and not in_list
            edge = right - (QUOTE_INDENT - LEFT_EDGE if quoted else 0)
            wrapped = previous.x1 + 2.2 + first_word_width(line) > edge - 2
            if previous.x0 < LEFT_EDGE + 2 and re.search(r"[a-z,]$", previous.plain):
                wrapped = wrapped or previous.x1 > 350 or joined  # it stops in mid-sentence
            if previous.page == line.page:
                space = min(i.top for i in line.items) - max(i.bottom for i in previous.items)
                near = space < 9.5
            else:
                near = True
            if line.bullet or not wrapped or not near:
                separator = "\n\n" if space_is_wide(previous, line) else "\n"
        if separator:
            chunks.append((current, separator))
            current = []
        elif current:
            last = current[-1]
            if not (last.kind == "text" and (last.text in "-‑—–/" or last.text.isspace())):
                current.append(Item(last.x1, last.x1, 0, 0, " ", style=last.style, underlined=last.underlined))
            elif last.text == "\xad":
                current.pop()
        joined = previous is not None and separator is None
        in_list = line.bullet or (in_list and joined)
        if line.bullet:
            current.append(Item(items[0].x0, items[0].x0, 0, 0, "- "))
        current.extend(with_spaces(items))
        previous = line
    chunks.append((current, ""))

    out, n = "", 0
    while n < len(chunks):
        rows = [chunks[n]]
        only = chunks[n][0]
        if len(only) == 1 and only[0].kind == "math":  # equations stacked in one formula
            while (n + len(rows) < len(chunks) and len(chunks[n + len(rows)][0]) == 1
                   and chunks[n + len(rows)][0][0].run == only[0].run):  # fmt: skip
                rows.append(chunks[n + len(rows)])
        if len(rows) > 1:
            system = "\\sys{" + " \\\\ ".join(r[0][0].text for r in rows) + "}"
            out += f"\\({math_latex.to_latex(system)}\\)" + rows[-1][1]
        else:
            out += render_items(only, plain) + chunks[n][1]
        n += len(rows)
    return out.strip()


def space_is_wide(previous, line):
    if previous.page != line.page:
        return True
    return min(i.top for i in line.items) - max(i.bottom for i in previous.items) > 9


# --- tables ------------------------------------------------------------------


def cluster(values, gap=3):
    groups = []
    for v in sorted(values):
        if groups and v - groups[-1][-1] <= gap:
            groups[-1].append(v)
        else:
            groups.append([v])
    return [sum(g) / len(g) for g in groups]


def table_block(box, borders, placed, page):
    """Build a Markdown table from its borders and whatever lies between them."""
    inside = [b for b in borders if b[0] >= box[0] - 1 and b[2] <= box[2] + 1
              and b[1] >= box[1] - 1 and b[3] <= box[3] + 1]  # fmt: skip
    xs = cluster([(b[0] + b[2]) / 2 for b in inside if b[2] - b[0] < 2.5])
    ys = cluster([(b[1] + b[3]) / 2 for b in inside if b[3] - b[1] < 2.5])
    cells = {}
    for entry in placed:
        item = entry[2]
        x = (item.x0 + item.x1) / 2
        y = entry[0] - 3 if entry[0] is not None else (item.top + item.bottom) / 2
        column = sum(x > v for v in xs) - 1
        row = sum(y > v for v in ys) - 1
        # A cell that spans columns or rows has no border between them: use its first position.
        while column > 0 and not any(abs((b[0] + b[2]) / 2 - xs[column]) < 3 and b[1] <= y <= b[3] for b in inside):
            column -= 1
        while row > 0 and not any(abs((b[1] + b[3]) / 2 - ys[row]) < 3 and b[0] <= x <= b[2] for b in inside):
            row -= 1
        cells.setdefault((row, column), []).append(entry)
    width, rows = max(len(xs) - 1, 1), []
    for r in range(max(len(ys) - 1, 1)):
        row = []
        for c in range(width):
            content = cells.get((r, c), [])
            lines = group_lines(content, page) if content else []
            text = paragraphs(lines, right=0, plain=True) if lines else ""
            row.append(re.sub(r"\s*\n+\s*", " ", text))
        rows.append(row)
    return Block(box, page=page, rows=[r for r in rows if any(r)])


def format_table(rows, title=""):
    if len(rows[0]) == 1:  # a one-column table only stacks equations
        return "\n".join(r[0] for r in rows)
    rows = [[c.replace("|", "\\|") for c in r] for r in rows]
    lines = ["| " + " | ".join(r) + " |" for r in rows]
    lines.insert(1, "|" + " --- |" * len(rows[0]))
    return (title + "\n\n" if title else "") + "\n".join(lines)


def picture_table(text):
    title = ""
    text = text[4:]
    if text.startswith("@"):
        _, title, text = text.split("@", 2)
    return format_table([row.split("|") for row in text.split("//")], title)


# --- one question ------------------------------------------------------------


def read_header(events):
    """Question ID and the metadata table at the top of a question."""
    texts = [e for e in events if is_body_text(e)]
    title = "".join(e.char for e in texts if e.size > 13)
    question_id = re.search(r"Question ID:\s*(\w+)", title.replace("\xa0", " ")).group(1)
    bottom = header_bottom(events)
    cells = [e.box for e in events if type(e) is pdf_stream.Path and e.tag == "TD"
             and min(e.fill) > 0.95 and e.box[3] <= bottom + 1]  # fmt: skip
    meta = {}
    for name, (x0, y0, x1, y1) in zip(FIELDS, sorted(cells)):
        lines = {}
        for t in texts:
            if x0 <= t.x < x1 and y0 <= t.y <= y1:
                lines.setdefault(round(t.y), []).append(t)
        parts = ["".join(t.char for t in sorted(v, key=lambda t: t.x)).strip() for _, v in sorted(lines.items())]
        meta[name] = re.sub(r"\s+", " ", " ".join(parts))
    return question_id, meta


def read_body(doc, page_number, events, styles, is_math):
    """Everything below the header of one page, as lines and blocks in order."""
    top = header_bottom(events)

    def below(ev):
        return (ev.y if type(ev) is pdf_stream.Text else (ev.box[1] + ev.box[3]) / 2) > top

    texts, runs, borders, underlines, images, art = split_events([e for e in events if below(e)])
    placed, others = make_items(texts, runs, images, underlines, styles, doc, page_number, is_math)
    blocks = []

    for box in merge_boxes(borders, 1.5):
        x0, y0, x1, y1 = box

        def within(entry):
            item = entry[2]
            y = entry[0] - 3 if entry[0] is not None else (item.top + item.bottom) / 2
            return x0 <= (item.x0 + item.x1) / 2 <= x1 and y0 <= y <= y1

        table = table_block(box, borders, [e for e in placed if within(e)], page_number)
        if table.rows:
            blocks.append(table)
        placed = [e for e in placed if not within(e)]

    unknown = 0
    for box, text in others:
        if text and text.startswith("TAB "):
            blocks.append(Block(box, picture_table(text), page_number))
        else:
            unknown += text is None
            blocks.append(Block(box, "", page_number))
    lines = group_lines(placed, page_number)
    art = mark_bullets(art, lines)
    letters = [ln.base for ln in lines if ln.x0 < 24 and re.fullmatch(r"[A-D]\.", ln.plain)]
    drawn = set(separate_drawings(art, letters))
    blocks.extend(Block(box, "", page_number) for box in drawn)

    ordered = [(ln.base, 1, ln) for ln in lines]
    for b in blocks:
        beside = [ln.base for ln in lines if b.box[1] <= ln.base <= b.box[3] + 2 and ln.x0 < b.box[0]]
        ordered.append((beside[0] if beside else b.box[1], 2, b))
    elements = []
    for _, _, e in sorted(ordered, key=lambda o: o[:2]):
        last = elements[-1] if elements else None
        if isinstance(e, Block) and isinstance(last, Block) and e.box in drawn and last.box in drawn:
            # Parts of one drawing, such as a chart and its legend.
            last.box = merge_boxes([last.box, e.box], 1000)[0]
            drawn.add(last.box)
        else:
            elements.append(e)
    return elements, unknown


def join_split_tables(elements):
    """Reunite tables that a page break cut in two, then write them out."""
    joined = []
    for e in elements:
        last = joined[-1] if joined else None
        if (isinstance(e, Block) and isinstance(last, Block) and e.rows and last.rows
                and abs(e.box[0] - last.box[0]) < 2 and abs(e.box[2] - last.box[2]) < 2
                and (e.page != last.page or e.box[1] - last.box[3] < 4)):  # fmt: skip
            last.rows += e.rows
            last.box, last.page = e.box, e.page
        else:
            joined.append(e)
    for e in joined:
        if isinstance(e, Block) and e.rows:
            e.text = format_table(e.rows)
    return joined


def save_figure(doc, block, name, lines):
    x0, y0, x1, y1 = block.box
    page = doc[block.page]
    # Leave a margin, but none of the text above or below.
    above = [ln.base + 3 for ln in lines if ln.base < y0 + 4]
    below = [max(min(i.top for i in ln.items) - 1, y1 - 4) for ln in lines if ln.base > y1 - 4]
    clip = pymupdf.Rect(x0 - 4, max([y0 - 4, *above]), x1 + 4, min([y1 + 4, *below])) & page.rect
    picture = page.get_pixmap(dpi=FIGURE_DPI, clip=clip, colorspace=pymupdf.csGRAY)
    encrypt_files.write(name, picture.tobytes("png"))


def render(elements, is_math):
    parts, lines = [], []
    for e in [*elements, None]:
        if isinstance(e, Line):
            lines.append(e)
            continue
        if lines:
            parts.append(paragraphs(lines))
            lines = []
        if e is not None:
            parts.append(e.text)
    text = "\n\n".join(p for p in parts if p)
    return typed_math.convert(text) if is_math else text


def split_choices(elements):
    """Divide the Answer section into choices A to D."""
    choices, waiting = {}, []
    # A drawing sits on the baseline of its letter, so it comes before the letter.
    drawings_first = bool(elements) and isinstance(elements[0], Block)
    for e in elements:
        expected = "ABCD"[len(choices)] if len(choices) < 4 else None
        if expected and isinstance(e, Line) and e.x0 < 24 and e.plain.startswith(f"{expected}."):
            items = sorted(e.items, key=lambda i: i.x0)
            dot = next(n for n, i in enumerate(items) if i.text == ".")
            rest = items[dot + 1 :]
            while rest and rest[0].kind == "text" and rest[0].text.isspace():
                rest.pop(0)
            choices[expected] = waiting + ([Line(e.base, rest, e.page)] if rest else [])
            waiting = []
        elif drawings_first and expected:
            waiting.append(e)
        else:
            choices["ABCD"[len(choices) - 1]].append(e)
    return choices


def answer_from_rationale(rationale, is_choice):
    """About 80 math questions have no Correct Answer line; the rationale states it."""
    if is_choice:
        m = re.search(r"Choice ([A-D]) is (?:the )?(?:correct|best)", rationale)
        return m and m.group(1)
    m = re.search(r"Note that (.+?) (?:are|is an?) examples? of ways to enter a correct answer", rationale)
    if m:
        values = re.findall(r"-?\d*\.?\d+(?:/\d+)?", m.group(1))
        return ", ".join(values)
    m = re.search(r"correct answer is (.+?)\.(?=\s|$)", rationale)
    return m and m.group(1)


def build_question(doc, pages, first_page, styles, is_math, folder, known):
    question_id, meta = read_header(pages[0])
    elements, unknown = [], 0
    for offset, events in enumerate(pages):
        found, missing = read_body(doc, first_page + offset, events, styles, is_math)
        elements += found
        unknown += missing
    elements = join_split_tables(elements)

    figures = []
    for e in elements:
        if isinstance(e, Block) and not e.text:
            names = known.get(question_id, [])
            name = names[len(figures)] if len(figures) < len(names) else f"figures/{secrets.token_hex(8)}.png"
            lines = [ln for ln in elements if isinstance(ln, Line) and ln.page == e.page and ln.items]
            save_figure(doc, e, f"{folder}/{name}", lines)
            figures.append(name)
            e.text = f"![Figure]({figures[-1]})"

    # The body is always Question, Answer (multiple choice only), Correct Answer, Rationale.
    parts, current, correct = {}, None, None
    order = ["Question", "Answer", "Correct Answer", "Rationale"]
    for e in elements:
        label = None
        if isinstance(e, Line) and e.x0 < 20 and all(i.style == "bold" for i in e.items if i.text.strip()):
            m = re.fullmatch(r"(Question|Answer|Rationale|Correct Answer)(?::\s*(.*))?", e.plain)
            label = m and m.group(1)
        if label and label not in parts and (current is None or order.index(label) > order.index(current)):
            current, parts[label] = label, []
            if label == "Correct Answer":
                correct = m.group(2)
        else:
            parts[current].append(e)
    if parts.get("Correct Answer"):  # an answer too long for one line
        correct = " ".join([correct, *(ln.plain for ln in parts["Correct Answer"])]).strip()

    choices = split_choices(parts.get("Answer", []))
    rationale = render(parts.get("Rationale", []), is_math)
    printed = correct is not None
    if not printed:
        correct = answer_from_rationale(rationale, bool(choices))

    question = {
        "Question ID": question_id,
        **meta,
        "Question Type": "Multiple Choice" if choices else "Student-Produced Response",
        "Question": render(parts["Question"], is_math),
        "Answers": {k: render(v, is_math) for k, v in choices.items()},
        "Correct Answer": correct,
        "Correct Answer Source": "Correct Answer line" if printed else "Rationale",
        "Rationale": rationale,
        "Figures": figures,
        "PDF Pages": list(range(first_page + 1, first_page + len(pages) + 1)),
    }
    return question, unknown


# --- whole document ----------------------------------------------------------


def _read_pages(job):
    pdf, start, stop = job
    doc, fonts = check_questions.open_pdf(pdf), {}
    return [pdf_stream.read_page(doc, doc[n], fonts) for n in range(start, stop)]


def _build_questions(job):
    pdf, groups, styles, is_math, folder, known = job
    doc = check_questions.open_pdf(pdf)
    built = []
    for first, pages in groups:
        try:
            built.append(build_question(doc, pages, first, styles, is_math, folder, known))
        except Exception as error:
            raise RuntimeError(f"{pdf}, PDF page {first + 1}: {error}") from error
    return built


def known_figures(output):
    """The figure names that the previous run gave to each question."""
    if not encrypt_files.location(output).is_file():
        return {}
    questions = json.loads(encrypt_files.read(output))
    return {
        q["Question ID"]: q["Figures"]
        for q in questions
        if all(check_questions.FIGURE_NAME.fullmatch(f) for f in q["Figures"])
    }


def extract(pdf, output, is_math, workers):
    total = len(check_questions.open_pdf(pdf))
    jobs = [(pdf, i, min(total, i + 25)) for i in range(0, total, 25)]
    folder = Path(output).parent.as_posix()
    known = known_figures(output)
    with ProcessPoolExecutor(workers) as pool:
        pages = [p for chunk in pool.map(_read_pages, jobs) for p in chunk]
        styles = pdf_stream.classify_styles(pages)
        groups = []
        for n, events in enumerate(pages):
            if header_bottom(events):
                groups.append((n, [events]))
            else:
                groups[-1][1].append(events)
        jobs = [(pdf, groups[i : i + 40], styles, is_math, folder, known) for i in range(0, len(groups), 40)]
        results = [r for chunk in pool.map(_build_questions, jobs) for r in chunk]
    questions = [q for q, _ in results]
    difficulty.add_scores(questions)
    text = json.dumps(questions, ensure_ascii=False, indent=2) + "\n"
    encrypt_files.write(output, text.encode("utf-8"))
    used = {f"{folder}/{f}" for q in questions for f in q["Figures"]}
    for old in encrypt_files.names(f"{folder}/figures"):  # left over from an earlier run
        if old.endswith(".png") and old not in used:
            encrypt_files.location(old).unlink()
    return sum(n for _, n in results)


def words_in_pictures(doc, pages):
    """Text of the tables that these pages hold as pictures, for the wording check."""
    xrefs = {image[0] for n in pages for image in doc[n - 1].get_images(full=True)}
    texts = [pictures().get(picture_key(doc, x)) or "" for x in xrefs]
    return " ".join(t[4:] for t in texts if t.startswith("TAB "))


def main():
    parser = argparse.ArgumentParser(description="Extract SAT Question Bank PDFs into JSON and check the result.")
    parser.add_argument("section", nargs="?", choices=SECTIONS, help="only this section (default: both)")
    parser.add_argument("--check-only", action="store_true", help="check the saved JSON without extracting again")
    parser.add_argument("--workers", type=int, default=None, help="number of processes")
    args = parser.parse_args()

    failed = False
    for section in [args.section] if args.section else SECTIONS:
        pdf, output = SECTIONS[section]
        unknown = 0 if args.check_only else extract(pdf, output, section == "math", args.workers)
        with ProcessPoolExecutor(args.workers) as pool:
            questions, problems = check_questions.check_file(output, pdf, words_in_pictures, pool)
        print(f"{output}: {len(questions)} questions, {sum(len(q['Figures']) for q in questions)} figures")
        if unknown:
            print(f"  {unknown} pictures are not in equation_images.json and were saved as figures")
        for p in problems:
            print("  " + p)
        problems = [p for p in problems if f": {check_questions.NOTE}" not in p]
        print(f"  checks: {f'{len(problems)} problems' if problems else 'all passed'}")
        failed = failed or bool(problems or unknown)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
