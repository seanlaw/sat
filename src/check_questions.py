"""Check extracted questions against the PDF they came from.

extract_questions.py runs these checks after every extraction, on the JSON as
saved, and `extract_questions.py --check-only` repeats them at any time. The PDF
is read here with PyMuPDF's own text extraction, not with pdf_stream.py, so a
fault in the extractor does not hide itself.

  coverage      every question ID and every page of the PDF is used exactly once
  fields        nothing is empty, choices are A to D, the correct answer is one
  metadata      Assessment to Difficulty and Correct Answer equal the PDF's
  rationale     the answer the rationale names is the correct answer; where the
                PDF contradicts itself this is a note, not a problem
  wording       no text of the PDF is missing, and no word was added or joined
  LaTeX         braces, environments and arguments are complete, commands known
  escaping      no control characters, which a single backslash would produce
  figures       each figure is mentioned, exists and is not blank; its name is random,
                used once, and no other figures are stored
  difficulty    each score fits the label and is the same when worked out again, and
                the model behind the scores tells Easy from Hard without the labels
"""

import json
import re
from collections import Counter
from functools import lru_cache
from pathlib import Path

import pymupdf

import difficulty
import encrypt_files

FIELDS = ("Assessment", "Test", "Domain", "Skill", "Difficulty")
MATH = re.compile(r"\\\((.*?)\\\)", re.S)
FIGURE = re.compile(r"!\[Figure\]\((.*?)\)")
FIGURE_NAME = re.compile(r"figures/[0-9a-f]{16}\.png")
COMMANDS = {
    "Delta", "angle", "approx", "begin", "cdot", "circ", "cos", "div", "ell", "end", "frac", "frown", "ge",
    "hline", "le", "left", "ln", "log", "ne", "overline", "overset", "pi", "pm", "right", "sin", "sqrt", "tan",
    "text", "theta", "times", "triangle",
}  # fmt: skip
NOTE = "note: "  # marks a contradiction inside the PDF, which is copied as it stands
ARGUMENTS = {"frac": 2, "overset": 2, "sqrt": 1, "overline": 1, "text": 1}


@lru_cache(maxsize=1)
def open_pdf(name):
    """Open an encrypted PDF, decrypted in memory. Each process does this once."""
    return pymupdf.open(stream=encrypt_files.read(name), filetype="pdf")


def strings(question):
    """All text of a question that may hold equations or figures."""
    return [question["Question"], *question["Answers"].values(), question["Rationale"]]


# --- reading the PDF ---------------------------------------------------------


def printed_question(doc, pages):
    """ID, metadata, Correct Answer line and body text as the PDF prints them."""
    words = doc[pages[0] - 1].get_text("words")
    heads = [next(w for w in words if w[4] == name) for name in FIELDS]
    body_top = min(w[1] for w in words if w[4] == "Question" and w[1] > heads[0][3])
    meta = {}
    for n, name in enumerate(FIELDS):
        left = heads[n][0] - 3
        right = heads[n + 1][0] - 3 if n + 1 < len(heads) else 1000
        cell = [w for w in words if left <= w[0] < right and heads[0][3] < w[1] < body_top - 2]
        meta[name] = " ".join(w[4] for w in sorted(cell, key=lambda w: (round(w[1]), w[0])))

    lines = []
    for number in pages:
        for block in doc[number - 1].get_text("dict", flags=pymupdf.TEXT_PRESERVE_WHITESPACE)["blocks"]:
            for line in block.get("lines", []):
                if number == pages[0] and line["bbox"][1] < body_top - 2:
                    continue
                # Labels inside graphs use Open Sans; they are part of the figure.
                lines.append("".join(s["text"] for s in line["spans"] if "OpenSans" not in s["font"]))
    title = " ".join(w[4] for w in words if w[1] < heads[0][1])
    return re.search(r"Question ID:\s*(\w+)", title).group(1), meta, "\n".join(lines)


# --- LaTeX -------------------------------------------------------------------


def latex_problem(tex):
    """Return what is wrong with an equation, or None."""
    tokens = re.findall(r"\\[A-Za-z]+|\\.|[{}^_&$%#]|[^\\{}^_&$%#]", re.sub(r"\s+", " ", tex))
    if not tex.strip():
        return "empty equation"
    if "".join(tokens) != re.sub(r"\s+", " ", tex):
        return "stray backslash"
    open_groups = []
    for n, token in enumerate(tokens):
        following = next((t for t in tokens[n + 1 :] if t != " "), None)
        if token == "{":
            open_groups.append("{")
        elif token == "}":
            if not open_groups or open_groups.pop() != "{":
                return "unbalanced braces"
        elif token in ("^", "_"):
            if following in (None, "}", "^", "_", "&"):
                return f"nothing after {token}"
        elif token in ("$", "%", "#"):
            return f"unescaped {token}"
        elif re.fullmatch(r"\\[A-Za-z]+", token):
            name = token[1:]
            if name not in COMMANDS:
                return f"unknown command {token}"
            if name in ("begin", "left"):
                open_groups.append(name)
            elif name in ("end", "right"):
                if not open_groups or open_groups.pop() != {"end": "begin", "right": "left"}[name]:
                    return f"unmatched {token}"
            rest = "".join(tokens[n + 1 :])
            for _ in range(ARGUMENTS.get(name, 0)):
                rest = re.sub(r"^\s*\[[^\]]*\]", "", rest).lstrip()
                end = _group_end(rest)
                if not end:
                    return f"{token} lacks an argument"
                if end == 2 and name != "text":
                    return f"{token} has an empty argument"
                rest = rest[end:]
    names = re.findall(r"\\begin\{(\w+)\}", tex)
    if Counter(names) != Counter(re.findall(r"\\end\{(\w+)\}", tex)):
        return "begin and end differ"
    return "unclosed group" if open_groups else None


def _group_end(text):
    """Length of the {group} that text starts with, or 0."""
    if not text.startswith("{"):
        return 0
    depth = 0
    for m in re.finditer(r"\\.|[{}]", text):
        depth += {"{": 1, "}": -1}.get(m.group(), 0)
        if depth == 0:
            return m.end()
    return 0


# --- wording -----------------------------------------------------------------


def characters(text):
    return Counter(c for c in text if c.isalnum() or c in ".,;:’“”—?%$")


def words(text):
    return Counter(re.findall(r"[^\W\d_]+", text))


def wording_problems(question, printed, picture_text):
    """Compare the words of a question with the PDF, whatever their order."""
    prose = re.sub(r"</?(?:u|su[bp])>", "", FIGURE.sub("", "\n".join(strings(question))))
    symbols = {r"\\pi\b": "π", r"\\theta\b": "θ", r"\\Delta\b": "Δ", r"\\text\b": " "}
    typed = prose  # equations that the PDF holds as text are LaTeX here
    for pattern, symbol in symbols.items():
        typed = re.sub(pattern, symbol, typed)
    typed = re.sub(r"\\(?!frac|sin|cos|tan|log|ln)[A-Za-z]+", " ", typed)
    printed = printed.replace("\ufffd", "").replace("\xad", "")

    labels = Counter("QuestionRationale") + Counter()
    if question["Answers"]:
        labels += Counter("AnswerABCD....")
    if question["Correct Answer Source"] == "Correct Answer line":
        labels += characters("CorrectAnswer:" + question["Correct Answer"])
    problems = []
    lost = characters(printed) - labels - characters(typed)
    if lost:
        problems.append(f"text of the PDF is missing: {''.join(lost.elements())[:40]!r}")
    added = words(MATH.sub(" ", prose).replace("ʻ", "")) - words(printed) - words(picture_text)
    # PyMuPDF takes tight letter spacing for a gap and reads "par t" and "T otal".
    tight = r"(?<=r)(?=t)|(?<=[TLV])(?=\w)|(?<=\w)(?=[TY])"
    added = [w for w in added if not re.search(re.sub(tight, r"\\s*", w), printed)]
    if added:
        problems.append(f"words not in the PDF: {', '.join(sorted(added))[:80]}")
    joined = re.findall(r"[a-z]{2}[.,;?!”)][*</u>]*[A-Za-z][a-z]+", MATH.sub(" ", prose))
    if joined:
        problems.append(f"no space between words: {', '.join(joined)[:80]}")
    broken = [b for t in strings(question) for b in re.findall(r"[^\n]{70,}[a-z,]\n[a-z][^\n]{20,}", t)]
    if broken:
        problems.append(f"line break inside a sentence: {broken[0][:80]!r}")
    return problems


# --- one question ------------------------------------------------------------


def check_question(question, doc, folder, picture_text=""):
    """Return the problems of one question as a list of strings."""
    problems = []
    for name in (*FIELDS, "Question Type", "Question", "Correct Answer", "Rationale"):
        if not question[name]:
            problems.append(f"{name} is empty")

    choices, correct = question["Answers"], question["Correct Answer"] or ""
    if choices and (list(choices) != list("ABCD") or not all(choices.values())):
        problems.append("answer choices are incomplete")
    if choices and correct not in choices:
        problems.append(f"correct answer {correct!r} is not a choice")
    if bool(choices) != (question["Question Type"] == "Multiple Choice"):
        problems.append("question type does not fit the answers")
    if choices:
        named = set(re.findall(r"Choice ([A-D]) is (?:the )?(?:correct|best)", question["Rationale"]))
        if named != {correct}:
            contradiction = question["Correct Answer Source"] == "Correct Answer line" and len(named) == 1
            problems.append(
                f"{NOTE if contradiction else ''}the Correct Answer is {correct}, "
                f"but the rationale says {', '.join(sorted(named)) or 'nothing'}"
            )

    printed_id, meta, printed = printed_question(doc, question["PDF Pages"])
    if printed_id != question["Question ID"]:
        problems.append(f"the PDF page belongs to question {printed_id}")
    for name in FIELDS:
        if meta[name].replace(" ", "") != question[name].replace(" ", ""):  # see wording_problems
            problems.append(f"{name} is {question[name]!r}, but the PDF says {meta[name]!r}")
    line = re.search(r"Correct Answer:[ \xa0]*(.*)", printed)
    if bool(line) != (question["Correct Answer Source"] == "Correct Answer line"):
        problems.append("the source of the correct answer is wrong")
    elif line and not correct.startswith(line.group(1).strip()):
        problems.append(f"correct answer is {correct!r}, but the PDF says {line.group(1)!r}")
    problems += wording_problems(question, printed, picture_text)

    for text in strings(question):
        if re.search(r"[\x00-\x09\x0b-\x1f\x7f]", text):
            problems.append("control character in the text")
        unmarked = MATH.sub("M", text)
        if any(line.count("*") % 2 for line in unmarked.split("\n")) or re.search(r"[*]xy-", unmarked):
            problems.append("italics or bold do not pair up")
        if len(re.findall(r"\\\(", text)) != len(MATH.findall(text)) or text.count("\\(") != text.count("\\)"):
            problems.append("equation delimiters do not pair up")
        for tex in MATH.findall(text):
            problem = latex_problem(tex)
            if problem:
                problems.append(f"{problem} in {tex[:60]!r}")

    if FIGURE.findall("\n".join(strings(question))) != question["Figures"]:
        problems.append("figures listed and figures mentioned differ")
    for name in question["Figures"]:
        if not FIGURE_NAME.fullmatch(name):
            problems.append(f"{name} is not a random name")
        path = f"{folder}/{name}"
        if not encrypt_files.location(path).is_file():
            problems.append(f"{name} does not exist")
            continue
        picture = pymupdf.Pixmap(encrypt_files.read(path))
        if min(picture.width, picture.height) < 40 or picture.is_unicolor:
            problems.append(f"{name} is blank or too small")
    return problems


def check_batch(job):
    """Check some questions in a worker process."""
    pdf, folder, batch = job
    doc = open_pdf(pdf)
    return [f"{q['Question ID']}: {p}" for q, pictures in batch for p in check_question(q, doc, folder, pictures)]


# --- whole file --------------------------------------------------------------


def check_coverage(questions, pdf):
    """Every question and page of the PDF must be in the file, once and in order."""
    problems = []
    doc = open_pdf(pdf)
    printed = [i for page in doc for i in re.findall(r"Question ID:\s*(\w+)", page.get_text())]
    found = [q["Question ID"] for q in questions]
    for name, ids in (("missing from the JSON", Counter(printed) - Counter(found)),
                      ("not in the PDF, or repeated", Counter(found) - Counter(printed))):  # fmt: skip
        problems += [f"{i}: {name}" for i in ids]
    if not problems and printed != found:
        problems.append("the questions are not in the order of the PDF")
    if [n for q in questions for n in q["PDF Pages"]] != list(range(1, len(doc) + 1)):
        problems.append("some PDF pages are unused or used twice")
    return problems


def check_file(output, pdf, picture_text, pool):
    """Check a saved JSON file. picture_text(doc, pages) gives the words of tables kept as pictures."""
    questions = json.loads(encrypt_files.read(output))
    folder = Path(output).parent.as_posix()
    doc = open_pdf(pdf)
    batch = [(q, picture_text(doc, q["PDF Pages"])) for q in questions]
    jobs = [(pdf, folder, batch[i : i + 40]) for i in range(0, len(batch), 40)]
    problems = check_coverage(questions, pdf)
    problems += difficulty.check(questions)
    listed = Counter(f"{folder}/{name}" for q in questions for name in q["Figures"])
    problems += [f"{name}: used by more than one figure" for name, n in listed.items() if n > 1]
    problems += [f"{name}: belongs to no question" for name in encrypt_files.names(f"{folder}/figures") if name not in listed]
    return questions, problems + [p for found in pool.map(check_batch, jobs) for p in found]
