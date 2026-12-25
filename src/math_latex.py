"""Rebuild LaTeX from equations that a PDF only stores as shapes.

Newer Question Bank equations are MathJax output: every symbol is a filled
outline followed by a hairline stroke of the same outline, and fraction bars
are thin rectangles. recognise() names each outline by comparing it with the
shapes in mathjax_glyphs.json, and layout() turns symbol positions back into
fractions, roots, exponents and so on.

Both this module and equation_images.json use a compact notation in which most
symbols are plain Unicode (x^2≤5π, \\f{1}{2}, √{3}). to_latex() converts that
notation to standard LaTeX, so all equations come out formatted the same way.
"""

import json
import re
from dataclasses import dataclass, field
from pathlib import Path as FilePath

import numpy as np

from pdf_stream import Path

AXIS = 0.25  # height of a fraction bar above the baseline, in ems
DOT = 0.107  # diameter of a full stop, in ems
FUNCTIONS = {"sin", "cos", "tan", "log", "ln"}


@dataclass
class Node:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float
    base: float  # y of the baseline
    size: float  # font size in points
    order: int  # position in the drawing order
    kind: str = "symbol"  # symbol, roman, dot, delimiter or group

    @property
    def middle(self):
        return (self.x0 + self.x1) / 2


@dataclass
class Equation:
    text: str  # compact notation
    box: tuple
    base: float
    run: int = field(default=0)  # equations split across lines share a run


# --- symbol recognition ------------------------------------------------------


def _outline(ops):
    points = np.array([op[-1] for op in ops if op[0] != "h"])
    low = points.min(0)
    size = points.max(0) - low
    points = (points - low) / size.max()
    keep = np.ones(len(points), bool)
    keep[1:] = np.abs(np.diff(points, axis=0)).sum(1) > 0.004
    return points[keep], size / size.max()


class GlyphTable:
    def __init__(self, path):
        self.entries = json.loads(FilePath(path).read_text(encoding="utf-8"))
        for e in self.entries:
            e["points"] = np.array(e["points"])
            e["shape"] = e["points"].max(0)
        self._cache = {}

    def lookup(self, ops):
        points, shape = _outline(ops)
        key = (len(ops), tuple(np.round(points[:6], 2).ravel()))
        if key not in self._cache:
            best, best_error = None, 0.05
            for e in self.entries:
                if np.abs(shape - e["shape"]).sum() > 0.06:
                    continue
                d = np.sqrt(((points[:, None] - e["points"][None]) ** 2).sum(2))
                error = max(d.min(1).max(), d.min(0).max())
                if error < best_error:
                    best, best_error = e, error
            self._cache[key] = best
        return self._cache[key]


def is_symbol(events, i):
    """True if events[i] and events[i + 1] are a fill and stroke of one outline."""
    if i + 1 >= len(events):
        return False
    a, b = events[i], events[i + 1]
    return (
        type(a) is Path
        and type(b) is Path
        and a.paint == "fill"
        and b.paint == "stroke"
        and b.line_width < 0.03
        and all(abs(p - q) < 0.02 for p, q in zip(a.box, b.box))
    )


def is_rule(ev):
    """True for a thin black bar that may belong to a fraction or a root."""
    return (
        type(ev) is Path
        and (ev.paint == "stroke" or max(ev.fill) < 0.05)
        and ev.tag is None
        and len(ev.ops) in (2, 5)
        and ev.box[3] - ev.box[1] < 1.1
        and ev.box[2] - ev.box[0] > 2
    )


def recognise(table, ops, box, order):
    x0, y0, x1, y1 = box
    height, width = y1 - y0, x1 - x0
    if len(ops) == 5:
        return Node(".", x0, y0, x1, y1, y1, width / DOT, order, "dot")
    entry = table.lookup(ops)
    if entry is None:
        raise ValueError(f"unknown equation symbol at {box}")
    symbol = entry["symbol"]
    flat = entry["height"] < entry["width"]
    size = width / entry["width"] if flat else height / entry["height"]
    kind = "delimiter" if symbol in "()|√" else "symbol"
    if symbol.startswith("T:"):
        symbol, kind = symbol[2:], "roman"
    return Node(symbol, x0, y0, x1, y1, y1 - entry["depth"] * size, size, order, kind)


# --- two-dimensional layout --------------------------------------------------


def _group(text, parts, base, size, box=None):
    parts = list(parts)
    x0, y0 = min(p.x0 for p in parts), min(p.y0 for p in parts)
    x1, y1 = max(p.x1 for p in parts), max(p.y1 for p in parts)
    if box:
        x0, y0, x1, y1 = min(x0, box[0]), min(y0, box[1]), max(x1, box[2]), max(y1, box[3])
    return Node(text, x0, y0, x1, y1, base, size, min(p.order for p in parts), "group")


def _touching(nodes, bar, other_bars, above, em):
    """Nodes stacked directly above (or below) a bar, however tall the stack.

    Anything on the far side of another bar belongs to that bar instead.
    """
    x0, y0, x1, y1 = bar
    side = [
        n for n in nodes
        if x0 - 1 <= n.middle <= x1 + 1 and (n.y1 <= y0 + 0.8 if above else n.y0 >= y1 - 0.8)
    ]  # fmt: skip
    for b in other_bars:
        if b[0] < x1 and b[2] > x0:
            if above and b[3] <= y0:
                side = [n for n in side if n.y1 > b[1] + 0.5 or not b[0] <= n.middle <= b[2]]
            elif not above and b[1] >= y1:
                side = [n for n in side if n.y0 < b[3] - 0.5 or not b[0] <= n.middle <= b[2]]
    chosen = [n for n in side if (y0 - n.y1 if above else n.y0 - y1) <= 0.6 * em]
    if chosen:
        limit = min(n.y0 for n in chosen) if above else max(n.y1 for n in chosen)
        chosen = [n for n in side if (n.y1 > limit if above else n.y0 < limit)]
    return chosen


def _main(nodes):
    return [n for n in nodes if n.kind not in ("dot", "delimiter")] or nodes


def _apply_rules(nodes, rules, em):
    """Fold fractions, roots and overlines into single nodes, innermost first."""
    remaining = sorted(rules, key=lambda b: b[2] - b[0])
    while remaining:
        bar = remaining.pop(0)
        x0, y0, x1, y1 = bar
        roots = [n for n in nodes if n.text == "√" and abs(n.x1 - x0) < 1.5 and abs(n.y0 - y0) < 1.5]
        if roots:
            root = roots[0]
            inside = [
                n for n in nodes
                if n is not root and x0 - 0.5 <= n.middle <= x1 + 0.5 and y0 - 0.5 <= n.y0 and n.y1 <= root.y1 + 2.5
            ]  # fmt: skip
            index = [
                n for n in nodes
                if n.kind == "symbol" and n.size < 0.62 * em
                and root.x0 - 4 <= n.middle <= root.x0 + 0.6 * (root.x1 - root.x0)
                and n.y1 < root.y1 - 2 and n.y0 > root.y0 - 4
            ]  # fmt: skip
            size = max(n.size for n in _main(inside))
            base = max((n for n in inside if n.size > 0.85 * size), key=lambda n: -n.x0).base
            head = f"\\sqrt[{index[0].text}]" if index else "√"
            used = [root, *inside, *index]
            node = _group(head + "{" + _linear(inside) + "}", used, base, size, bar)
        else:
            top = _touching(nodes, bar, remaining, True, em)
            bottom = _touching(nodes, bar, remaining, False, em)
            if top and bottom:
                inner = max(n.size for n in _main(top + bottom))
                size = em if inner > 0.6 * em else 0.707 * em
                text = "\\f{" + _linear(top) + "}{" + _linear(bottom) + "}"
                node = _group(text, top + bottom, (y0 + y1) / 2 + AXIS * size, size, bar)
                used = top + bottom
            elif bottom:
                used = bottom
                node = _group("\\ov{" + _linear(bottom) + "}", bottom, bottom[0].base, bottom[0].size, bar)
            else:
                raise ValueError(f"bar with nothing below it at {bar}")
        nodes = [n for n in nodes if n not in used] + [node]
    return nodes


def _linear(nodes):
    """Write one line of nodes, turning raised and lowered ones into scripts."""
    nodes = sorted(nodes, key=lambda n: n.x0)
    size = max(n.size for n in _main(nodes))
    big = [n for n in _main(nodes) if n.size > 0.85 * size]
    base = big[0].base
    out, above, below, roman, previous = [], [], [], "", None

    def flush_scripts():
        for mark, part in (("_", below), ("^", above)):
            if part:
                text = _linear(part)
                if set(text) <= {"′"}:
                    out.append(text)
                elif text == "°":
                    out.append(text)
                else:
                    out.append(f"{mark}{{{text}}}")
            part.clear()

    def flush_roman(trailing=""):
        nonlocal roman
        if roman:
            word = roman.strip()
            out.append(f"\\{word} " if word in FUNCTIONS else f"\\text{{{roman}{trailing}}}")
            roman = ""

    for n in nodes:
        if n.kind == "dot":
            raised = base - n.y1 > 0.12 * size
            if above and n.y1 < base - 0.25 * size and abs(n.y1 - above[-1].base) < 1:
                above.append(n)
                continue
            text, level = ("·" if raised and base - n.y1 > 0.15 * size else "."), 0
        else:
            text = n.text
            rise = base - n.base
            level = 0
            if n.size < 0.85 * size or abs(rise) > 0.3 * size:
                level = 1 if rise > 0.12 * size else -1 if rise < -0.05 * size else 0
        if level:
            flush_roman()
            (above if level > 0 else below).append(n)
            previous = n
            continue
        gap = n.x0 - previous.x1 if previous else 0
        flush_scripts()
        if n.kind == "roman":
            if gap > 0.18 * size and previous is not None and previous.text not in "=<>≤≥≈+-×÷·":
                roman += " "
            roman += text
        else:
            flush_roman(" " if gap > 0.2 * size and text not in "=<>≤≥≈+-×÷·)" else "")
            if out and out[-1] == "," and gap > 0.22 * size:
                out.append(" ")
            out.append(text)
        previous = n
    flush_scripts()
    flush_roman()
    return "".join(out)


def layout(nodes, rules):
    """Turn one run of symbols and bars into a list of single-line equations."""
    em = max(n.size for n in _main(nodes))
    for n in nodes:
        if n.kind == "delimiter" and n.y1 - n.y0 > 1.1 * em:
            n.size, n.base = em, (n.y0 + n.y1) / 2 + AXIS * em
    nodes = sorted(_apply_rules(nodes, rules, em), key=lambda n: n.order)
    lines, current = [], []
    base = right = None
    for n in nodes:
        main = n.size > 0.85 * em and n.kind != "dot"
        if current and (
            n.x0 < right - 1.2 * em
            or n.x0 > right + 1.6 * em
            or (main and base is not None and abs(n.base - base) > 0.75 * em)
        ):
            lines.append(current)
            current, base, right = [], None, None
        current.append(n)
        right = max(right or n.x1, n.x1)
        if main and base is None:
            base = n.base
    lines.append(current)
    result = []
    for line in lines:
        big = [n for n in _main(line) if n.size > 0.85 * em] or line
        box = (min(n.x0 for n in line), min(n.y0 for n in line), max(n.x1 for n in line), max(n.y1 for n in line))
        result.append(Equation(_linear(line), box, min(big, key=lambda n: n.x0).base))
    return result


# --- compact notation to LaTeX -----------------------------------------------

_COMMANDS = {
    "≤": "\\le", "≥": "\\ge", "≠": "\\ne", "≈": "\\approx", "×": "\\times", "÷": "\\div",
    "·": "\\cdot", "±": "\\pm", "π": "\\pi", "θ": "\\theta", "ℓ": "\\ell", "∠": "\\angle",
    "△": "\\triangle", "Δ": "\\Delta", "√": "\\sqrt", "′": "'", "°": "^{\\circ}",
    "$": "\\$", "%": "\\%", "\\f": "\\frac", "\\ov": "\\overline",
}  # fmt: skip
_RELATIONS = set("=<>≤≥≠≈")
_BINARY = set("+-±×÷·")
_TOKENS = re.compile(r"\\text\{[^{}]*\}|\\sqrt\[\w\]|\\[a-zA-Z]+|\\.|\s+|[\d.]*\d(?:\{,\}\d{3})*|.")


def _braced(text, start):
    """Return the {...} group that starts at text[start], and where it ends."""
    depth = 0
    for i in range(start, len(text)):
        if text[i] in "{}" and text[i - 1] != "\\":
            depth += 1 if text[i] == "{" else -1
            if depth == 0:
                return text[start + 1 : i], i + 1
    raise ValueError(f"unbalanced braces in {text!r}")


def _mark_tall_brackets(text):
    """Use \\left( and \\right) around anything that contains a fraction."""
    stack, tall = [], set()
    for i, c in enumerate(text):
        if c == "(" or (c == "{" and text[i - 1] != "\\"):
            stack.append((c, i))
        elif c == ")" and stack and stack[-1][0] == "(":
            _, start = stack.pop()
            if "\\f{" in text[start:i]:
                tall |= {start, i}
        elif c == "}" and text[i - 1] != "\\":
            while stack and stack.pop()[0] != "{":
                pass
    return "".join(
        {"(": "\\left(", ")": "\\right)"}[c] if i in tall else c for i, c in enumerate(text)
    )


def _system(rows, name):
    if any(r.startswith("\\hline") for r in rows):
        body = " \\\\ ".join(rows).replace("\\\\ \\hline", "\\\\ \\hline")
        return f"\\begin{{array}}{{r}} {body} \\end{{array}}"
    aligned = [re.sub(r"(=|<|>|\\le\b|\\ge\b)", r"&\1", r, count=1) for r in rows]
    if name == "cases":
        aligned = rows
    return f"\\begin{{{name}}} " + " \\\\ ".join(aligned) + f" \\end{{{name}}}"


def to_latex(text, from_image=False):
    for prefix, name in (("\\sys{", "aligned"), ("\\cas{", "cases")):
        if text.startswith(prefix):
            inner, _ = _braced(text, len(prefix) - 1)
            return _system([to_latex(r.strip(), from_image) for r in inner.split("\\\\")], name)
    if text.startswith("\\hline"):
        return "\\hline " + to_latex(text[6:].strip(), from_image)

    # Thousands separators: 1,100 is a number, but a lone (1,200) is a point.
    grouped = r"(?<![\d.])(\d{1,3}(?:,\d{3})+)(?!\d)"
    point = re.fullmatch(r"\((\d+),(\d[\d,.]*)\)", text) if from_image else None
    comma = lambda m: m.group(1).replace(",", "{,}")  # noqa: E731
    if point:
        text = f"({point.group(1)}, {re.sub(grouped, comma, point.group(2))})"
    else:
        text = re.sub(grouped, comma, text)
    text = re.sub(r"\\arc\{(\w+)\}", r"\\overset{\\frown}{\1}", text)
    text = _mark_tall_brackets(text)

    out, previous = "", None
    for token in _TOKENS.findall(text):
        if token.isspace():
            continue
        latex = _COMMANDS.get(token, token)
        operand = previous not in (None, "(", "\\left", "\\{", "{", ",", "[", "|") and previous not in _RELATIONS | _BINARY
        if token in _RELATIONS or (token in _BINARY and operand):
            out = out.rstrip() + f" {latex} "
        else:
            if re.search(r"\\[a-zA-Z]+$", out) and latex[0].isalpha():
                out += " "
            if token == "," or token == ")":
                out = out.rstrip()
            out += ", " if token == "," else latex
        previous = token
    out = re.sub(r"\^\{(\w)\}", r"^\1", out)
    out = re.sub(r"_\{(\w)\}", r"_\1", out)
    return re.sub(r" +", " ", out).strip()
