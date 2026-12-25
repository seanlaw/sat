"""Turn each PDF page into a flat, ordered list of drawing events.

The Question Bank PDFs use Type 3 fonts without names, draw newer equations as
vector outlines, and embed older equations as small pictures. Ordinary text
extraction drops both kinds of equation, so this module reads the page content
streams directly and keeps text glyphs, vector paths and images side by side.
"""

import hashlib
import re
from collections import namedtuple

# Coordinates are in points with the origin at the top left of the page.
# Text.style is an opaque glyph key until classify_styles() has been applied.
Text = namedtuple("Text", "char x y width size glyph font rotated")
Path = namedtuple("Path", "paint box ops fill line_width tag")
Image = namedtuple("Image", "xref box")

_TOKEN = re.compile(
    rb"\s*(?:(-?\d*\.?\d+)"  # 1 number
    rb"|(/[^\s/\[\]()<>{}%]*)"  # 2 name
    rb"|(\((?:[^()\\]|\\.|\((?:[^()\\]|\\.)*\))*\))"  # 3 string
    rb"|(<<.*?>>)"  # 4 inline dictionary
    rb"|(<[0-9A-Fa-f\s]*>)"  # 5 hex string
    rb"|(\[)|(\])"  # 6, 7 array
    rb"|([A-Za-z'\"*][A-Za-z0-9*'\"]*))",  # 8 operator
    re.S,
)
_ESCAPES = {b"n": b"\n", b"r": b"\r", b"t": b"\t", b"b": b"\b", b"f": b"\f"}
_IGNORED = {b"ET", b"W", b"W*", b"gs", b"M", b"j", b"J", b"d", b"i", b"ri", b"Tr"}


def _unescape(raw):
    def repl(m):
        g = m.group(1)
        if g[:1].isdigit():
            return bytes([int(g, 8) & 255])
        if g in (b"\n", b"\r", b"\r\n"):
            return b""
        return _ESCAPES.get(g, g)

    return re.sub(rb"\\([0-7]{1,3}|\r\n|.)", repl, raw, flags=re.S)


def _multiply(a, b):
    return (
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    )


def _apply(m, x, y):
    return (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])


def _parse_cmap(data):
    mapping, width = {}, 1
    space = re.search(rb"begincodespacerange\s*<([0-9a-fA-F]+)>", data)
    if space:
        width = len(space.group(1)) // 2

    def text(h):
        return bytes.fromhex(h.decode()).decode("utf-16-be", "replace")

    hexa = rb"<([0-9a-fA-F]+)>\s*"
    for block in re.findall(rb"beginbfchar(.*?)endbfchar", data, re.S):
        for src, dst in re.findall(hexa + hexa, block):
            mapping[int(src, 16)] = text(dst)
    for block in re.findall(rb"beginbfrange(.*?)endbfrange", data, re.S):
        for lo, hi, dst in re.findall(hexa * 3, block):
            lo, hi, base = int(lo, 16), int(hi, 16), text(dst)
            for code in range(lo, hi + 1):
                mapping[code] = base[:-1] + chr(ord(base[-1]) + code - lo)
    return mapping, width


class _Font:
    """The parts of a PDF font needed to place and identify its glyphs."""

    def __init__(self, doc, xref, name):
        self.xref, self.unicode, self.code_size = xref, {}, 1
        self.widths, self.glyphs, self.scale, self.name = {}, {}, 0.001, name
        kind, value = doc.xref_get_key(xref, "ToUnicode")
        if kind == "xref":
            self.unicode, self.code_size = _parse_cmap(
                doc.xref_stream(int(value.split()[0]))
            )
        self.type3 = doc.xref_get_key(xref, "Subtype")[1] == "/Type3"
        if not self.type3:
            return

        def resolve(key):
            kind, value = doc.xref_get_key(xref, key)
            return doc.xref_object(int(value.split()[0])) if kind == "xref" else value

        self.scale = float(re.findall(r"[-\d.]+", resolve("FontMatrix"))[0])
        first = int(doc.xref_get_key(xref, "FirstChar")[1])
        for i, w in enumerate(re.findall(r"[-\d.]+", resolve("Widths"))):
            self.widths[first + i] = float(w)
        procs = {
            name: int(ref)
            for name, ref in re.findall(r"/([^\s/]+)\s+(\d+) 0 R", resolve("CharProcs"))
        }
        code = 0
        differences = re.search(r"Differences\s*\[(.*?)\]", resolve("Encoding"), re.S)
        for token in re.findall(r"/[^\s/\]]+|\d+", differences.group(1)):
            if token[0] != "/":
                code = int(token)
                continue
            if token[1:] in procs:
                outline = doc.xref_stream(procs[token[1:]])
                digest = hashlib.md5(outline).hexdigest()[:8]
                self.glyphs[code] = f"{token[1:]}:{digest}"
            code += 1


def _path_event(paint, path, height, state, tag):
    ops = [(op[0], *[(x, height - y) for x, y in op[1:]]) for op in path]
    pts = [p for op in ops for p in op[1:]]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    box = (min(xs), min(ys), max(xs), max(ys))
    width = state["line_width"] * abs(state["ctm"][0] or state["ctm"][1])
    return Path(paint, box, ops, state["fill"], width, tag)


def _resources(doc, xref, kind):
    """Map the resource names of a page or form to object numbers."""
    found, value = doc.xref_get_key(xref, f"Resources/{kind}")
    if found == "xref":
        value = doc.xref_object(int(value.split()[0]))
    return {name: int(ref) for name, ref in re.findall(r"/(\S+?)\s*(\d+) 0 R", value)}


def read_page(doc, page, font_cache):
    """Return the drawing events of one page, in painting order."""
    events = []
    label = f"page {page.number + 1}"
    start = dict(ctm=(1, 0, 0, 1, 0, 0), fill=(0, 0, 0), line_width=1,
                 font=None, size=1, char_space=0)  # fmt: skip
    _interpret(doc, page.xref, page.read_contents(), start, page.rect.height, font_cache, events, label)
    return events


def _interpret(doc, owner, data, state, height, font_cache, events, label):
    """Run one content stream, appending to events. Forms call this recursively."""
    fonts, xobjects = {}, _resources(doc, owner, "XObject")
    for name, xref in _resources(doc, owner, "Font").items():
        if xref not in font_cache:
            font_cache[xref] = _Font(doc, xref, doc.xref_get_key(xref, "BaseFont")[1])
        fonts[name] = font_cache[xref]
    state, stack, tags = dict(state), [], []
    matrix = line = (1, 0, 0, 1, 0, 0)
    leading, path, args, array, pos = 0, [], [], None, 0

    def show(chunk):
        nonlocal matrix
        font, size = state["font"], state["size"]
        for j in range(0, len(chunk), font.code_size):
            code = int.from_bytes(chunk[j : j + font.code_size], "big")
            width = font.widths[code] * font.scale if code in font.widths else 0.5
            m = _multiply(matrix, state["ctm"])
            scale = (m[0] ** 2 + m[1] ** 2) ** 0.5
            events.append(
                Text(
                    font.unicode.get(code, "\ufffd"), m[4], height - m[5],
                    width * size * m[0], size * scale * (10 if font.type3 else 1),
                    font.glyphs.get(code), font.xref if font.type3 else font.name,
                    abs(m[1]) > 1e-3,
                )  # fmt: skip
            )
            advance = width * size + state["char_space"]
            matrix = _multiply((1, 0, 0, 1, advance, 0), matrix)

    while True:
        m = _TOKEN.match(data, pos)
        if not m:
            if data[pos:].strip():
                raise ValueError(f"{label}: cannot parse {data[pos:pos + 60]!r}")
            break
        pos, kind = m.end(), m.lastindex
        raw = m.group(kind)
        target = args if array is None else array
        if kind == 1:
            target.append(float(raw))
        elif kind == 2:
            args.append(raw[1:].decode("latin1"))
        elif kind == 3:
            target.append(_unescape(raw[1:-1]))
        elif kind == 4:
            args.append(raw)
        elif kind == 5:
            target.append(bytes.fromhex(re.sub(rb"\s", b"", raw[1:-1]).decode()))
        elif kind == 6:
            array = []
        elif kind == 7:
            args.append(array)
            array = None
        if kind != 8:
            continue

        ctm = state["ctm"]
        if raw in (b"m", b"l"):
            path.append((raw.decode(), _apply(ctm, *args)))
        elif raw == b"c":
            path.append(("c", *[_apply(ctm, *args[i : i + 2]) for i in (0, 2, 4)]))
        elif raw == b"v":
            path.append(("c", path[-1][-1], *[_apply(ctm, *args[i : i + 2]) for i in (0, 2)]))
        elif raw == b"y":
            a, b = _apply(ctm, *args[:2]), _apply(ctm, *args[2:4])
            path.append(("c", a, b, b))
        elif raw == b"h":
            path.append(("h",))
        elif raw == b"re":
            x, y, w, h = args[-4:]
            corners = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]
            path.extend(("l" if i else "m", _apply(ctm, *c)) for i, c in enumerate(corners))
            path.append(("h",))
        elif raw in (b"f", b"F", b"f*", b"S", b"s", b"B", b"B*", b"b", b"b*", b"n"):
            if path and raw != b"n":
                paint = "fill" if raw[:1] in b"fF" else "stroke" if raw[:1] in b"Ss" else "both"
                events.append(_path_event(paint, path, height, state, tags[-1] if tags else None))
            path = []
        elif raw == b"q":
            stack.append(dict(state))
        elif raw == b"Q":
            state = stack.pop()
        elif raw == b"cm":
            state["ctm"] = _multiply(args, ctm)
        elif raw == b"BT":
            matrix = line = (1, 0, 0, 1, 0, 0)
        elif raw == b"Tf":
            state["font"], state["size"] = fonts[args[0]], args[1]
        elif raw == b"Tm":
            matrix = line = tuple(args)
        elif raw in (b"Td", b"TD"):
            if raw == b"TD":
                leading = -args[1]
            matrix = line = _multiply((1, 0, 0, 1, args[0], args[1]), line)
        elif raw == b"TL":
            leading = args[0]
        elif raw == b"T*":
            matrix = line = _multiply((1, 0, 0, 1, 0, -leading), line)
        elif raw == b"Tc":
            state["char_space"] = args[0]
        elif raw in (b"TJ", b"Tj"):
            for item in args[0] if raw == b"TJ" else args[:1]:
                if isinstance(item, float):
                    shift = -item / 1000 * state["size"]
                    matrix = _multiply((1, 0, 0, 1, shift, 0), matrix)
                else:
                    show(item)
        elif raw == b"Do":
            xref = xobjects[args[0]]
            if doc.xref_get_key(xref, "Subtype")[1] == "/Form":
                matrix_key = doc.xref_get_key(xref, "Matrix")
                m = [float(v) for v in re.findall(r"[-\d.]+", matrix_key[1])] if matrix_key[0] == "array" else None
                inner = dict(state, ctm=_multiply(m, ctm) if m else ctm)
                _interpret(doc, xref, doc.xref_stream(xref), inner, height, font_cache, events, label)
                args = []
                continue
            (x0, y0), (x1, y1) = _apply(ctm, 0, 0), _apply(ctm, 1, 1)
            box = (min(x0, x1), height - max(y0, y1), max(x0, x1), height - min(y0, y1))
            events.append(Image(xref, box))
        elif raw in (b"rg", b"g"):
            state["fill"] = tuple(args) * (3 if raw == b"g" else 1)
        elif raw == b"w":
            state["line_width"] = args[0]
        elif raw in (b"BDC", b"BMC"):
            tags.append(args[0])
        elif raw == b"EMC":
            if tags:
                tags.pop()
        elif raw not in _IGNORED and raw not in (b"RG", b"G"):
            raise ValueError(f"{label}: unsupported operator {raw!r}")
        args = []


def classify_styles(pages):
    """Map each Type 3 glyph key to "regular", "bold", "italic" or None.

    The fonts are anonymous subsets, but every subset holds one style only.
    Glyph outlines that ever share a subset therefore share a style, which
    links the subsets into a few large families. Families are named by how
    often they occur: body text is regular, headings bold, titles italic.
    """
    parent, counts, by_font = {}, {}, {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for events in pages:
        for ev in events:
            if type(ev) is Text and ev.glyph:
                by_font.setdefault(ev.font, set()).add(ev.glyph)
                counts[ev.glyph] = counts.get(ev.glyph, 0) + 1
    for glyphs in by_font.values():
        first, *rest = glyphs
        for g in rest:
            parent[find(g)] = find(first)
    totals = {}
    for g, n in counts.items():
        root = find(g)
        size, uses = totals.get(root, (0, 0))
        totals[root] = (size + 1, uses + n)
    letters = [r for r, (size, _) in totals.items() if size >= 25]
    letters.sort(key=lambda r: -totals[r][1])
    names = dict(zip(letters, ("regular", "bold", "italic", "bold italic")))
    return {g: names.get(find(g)) for g in counts}
