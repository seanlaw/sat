"""Find equations that were typed as ordinary text and rewrite them as LaTeX.

Some older explanations contain runs such as "x + 5y = 20" in the body font,
sometimes mixed with equations that were already recovered as \\(...\\). A run
is only converted if it has an operator with something mathematical on both
sides, so prose, units ("1 pound = 16 ounces") and ranges are left alone.
"""

import re

_NUMBER = re.compile(r"\$?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?<=\d)%?°?")
_CHUNK = re.compile(r"\\\((.+?)\\\)", re.S)
_SCRIPT = re.compile(r" ?<(sup|sub)>(.*?)</\1>")
_LETTERS = re.compile(r"\*?([A-Za-z]{1,3})\*?(?![A-Za-z’'])(°?)")
_OPERATOR = re.compile(r" *([=<>≤≥≠±+×÷·]| [-–−] ?|(?<=\))[–−]|[–−](?=\())(?!\w*>) *")
_UNARY = re.compile(r"[-–−±] ?(?=[\w(.\\$*])")
_UNITS = {"cm", "km", "ft"}
_WORDS = set("am an as at be by do go he if in is it me my no of on or so to up us we".split())
_LATEX = {
    "≤": "\\le", "≥": "\\ge", "≠": "\\ne", "±": "\\pm", "×": "\\times", "÷": "\\div", "·": "\\cdot",
    "–": "-", "−": "-", "-": "-",
}  # fmt: skip


def _escape(text):
    text = re.sub(r"(?<=\d),(?=\d{3})", "{,}", text)
    return text.replace("$", "\\$").replace("%", "\\%").replace("°", "^{\\circ}")


def _group(text, pos):
    """( expression ) or ( expression, expression )"""
    parts, count, pos = [], 0, pos + 1
    while True:
        inner = _expression(text, pos)
        if inner is None:
            return None
        parts.append(inner[0])
        count += inner[2]
        pos = inner[1]
        separator = re.compile(r" *([,)]) *").match(text, pos)
        if not separator:
            return None
        if separator.group(1) == ")":
            left, right = ("\\left(", "\\right)") if any("\\frac" in p for p in parts) else ("(", ")")
            return left + ", ".join(parts) + right, separator.start(1) + 1, count
        pos = separator.end()


def _operand(text, pos):
    out, count, sign = "", 0, _UNARY.match(text, pos)
    if sign:
        out, pos = _LATEX[sign.group()[0]], sign.end()
        out += " " if out.startswith("\\") else ""
    start = pos
    while pos < len(text):
        chunk = _CHUNK.match(text, pos)
        number = _NUMBER.match(text, pos)
        script = _SCRIPT.match(text, pos) if pos > start else None
        letters = _LETTERS.match(text, pos)
        if chunk:
            out, pos = out + chunk.group(1), chunk.end()
        elif text[pos] == "(":
            group = _group(text, pos)
            if group is None:
                break
            out, pos, count = out + group[0], group[1], count + group[2]
        elif script:
            mark = "^" if script.group(1) == "sup" else "_"
            out, pos = out + mark + "{" + _escape(script.group(2)).replace(" – ", " - ") + "}", script.end()
        elif number and number.group():
            out, pos = out + _escape(number.group()), number.end()
        elif letters and letters.group(1).lower() not in _WORDS and (
            len(letters.group(1)) < 3 or letters.group(1).isupper() or (pos > start and text[pos - 1].isdigit())
        ):
            if re.search(r"\\[a-zA-Z]+$", out):
                out += " "
            name = letters.group(1)
            name = f"\\text{{{name}}}" if name in _UNITS or (name in "CF" and text[pos - 1] == "°") else name
            out, pos = out + name + _escape(letters.group(2)), letters.end()
        else:
            break
    return (out, pos, count) if pos > start else None


def _expression(text, pos):
    """Return LaTeX, end position and number of operators."""
    first = _operand(text, pos)
    if first is None:
        return None
    out, pos, count = first
    while True:
        operator = _OPERATOR.match(text, pos)
        following = _operand(text, operator.end()) if operator else None
        if following is None:
            return out, pos, count
        symbol = operator.group(1).strip()
        out += f" {_LATEX.get(symbol, symbol)} {following[0]}"
        pos, count = following[1], count + following[2] + 1


def convert(text):
    text = re.sub(r"(?<![\w*])\*(?=\S)([^*\n]*[=+][^*\n]*)(?<=\S)\*(?![\w*])", r"\1", text)
    out, pos = "", 0
    while pos < len(text):
        if text[pos] == "!" and text.startswith("![", pos):  # figure link
            end = text.index(")", pos) + 1
            out, pos = out + text[pos:end], end
            continue
        boundary = pos == 0 or not (text[pos - 1].isalnum() or text[pos - 1] in "\\{,.’'-")
        found = _expression(text, pos) if boundary and not text[pos].isspace() else None
        has_script = found and re.search(r"</su[bp]>", text[pos : found[1]])
        is_range = found and re.fullmatch(r"[\d{},.]+ - [\d{},.]+", found[0])
        if found and (found[2] or has_script) and not is_range:
            latex = re.sub(r"([_^])\{(\w)\}", r"\1\2", found[0])
            out, pos = out + f"\\({latex}\\)", found[1]
            continue
        chunk = _CHUNK.match(text, pos)
        end = chunk.end() if chunk else pos + 1
        out, pos = out + text[pos:end], end
    return out
