"""Estimate how hard each question is, as a "Difficulty Score" from 1 to 99.

The PDFs only say Easy, Medium or Hard, and hold no data on how students did. So
the score is an estimate, for comparing questions of one section with each other:

  1. A model (ridge regression) learns from the wording, the skill and measures
     such as the length of the explanation which questions the College Board calls
     Easy, Medium or Hard.
  2. It then rates every question without having seen that question's own label:
     the questions are split into parts, and each part is rated by a model that
     learned from the others.
  3. Within each label the questions are put in the order of that rating. Easy ones
     get scores from 1 to 33, Medium from 34 to 66 and Hard from 67 to 99, so the
     score never disagrees with the label.

The same questions always get the same scores. extract_questions.py adds them after
every extraction, and check_questions.py checks them.
"""

import hashlib
import math
import re
from collections import Counter

import numpy as np

FIELD = "Difficulty Score"
LEVELS = ("Easy", "Medium", "Hard")
BAND = 33  # scores per label
PARTS = 20
STRENGTH = 3.0  # of the regularisation

WORD = re.compile(r"\\[a-z]+|[a-z]+(?:['’-][a-z]+)*|[=<>^≤≥]", re.I)


def band(label):
    """The lowest and highest score for a label."""
    first = LEVELS.index(label) * BAND + 1
    return first, first + BAND - 1


def measures(q):
    text, rationale = q["Question"], q["Rationale"]
    choices = list(q["Answers"].values())
    words = re.findall(r"[A-Za-z]{2,}", re.sub(r"\\\(.*?\\\)", " ", text, flags=re.S)) or ["x"]
    formulas = re.findall(r"\\\((.*?)\\\)", " ".join([text, *choices]), re.S)
    solution = re.findall(r"\\\((.*?)\\\)", rationale, re.S)
    first = re.split(r"\n\s*Choice [A-D] is incorrect", rationale)[0]  # how to get the answer
    return [
        math.log(len(words)),
        math.log(len(rationale) + 1),
        math.log(len(first) + 1),
        math.log(len(solution) + 1),
        math.log(sum(map(len, solution)) + 1),
        math.log(len(formulas) + 1),
        math.log(max(map(len, formulas), default=0) + 1),
        math.log(sum(map(len, choices)) + 1),
        sum(map(len, words)) / len(words),
        sum(len(w) >= 9 for w in words) / len(words),
        len(words) / (len(re.findall(r"[.?!](?:\s|$)", text)) or 1) / 10,
        len(set(re.findall(r"(?<![A-Za-z\\])[a-zA-Z](?![A-Za-z])", " ".join(formulas)))),
        len(re.findall(r"\\frac|\\sqrt|\^", " ".join(formulas))) ** 0.5,
        not choices,
        bool(q["Figures"]),
        "\n|" in text,
    ]


def features(questions):
    """One row per question: its measures, its skill and the words it uses, each group equally long."""
    numbers = np.array([measures(q) for q in questions], float)
    numbers = (numbers - numbers.mean(0)) / (numbers.std(0) + 1e-9)
    groups = [numbers / numbers.shape[1] ** 0.5]
    skills = [q["Skill"].lower() for q in questions]
    names = sorted(set(skills))
    groups.append(np.array([[s == n for n in names] for s in skills], float))
    for text in (lambda q: " ".join([q["Question"], *q["Answers"].values()]), lambda q: q["Rationale"]):
        counts = [Counter(w.lower() for w in WORD.findall(text(q))) for q in questions]
        found = Counter(w for c in counts for w in c)
        column = {w: i for i, w in enumerate(sorted(w for w, n in found.items() if n >= 3))}
        table = np.zeros((len(questions), len(column)))
        for row, c in enumerate(counts):
            for w, n in c.items():
                if w in column:
                    table[row, column[w]] = (1 + math.log(n)) * math.log(len(questions) / found[w])
        groups.append(table / (np.linalg.norm(table, axis=1, keepdims=True) + 1e-9))
    return np.hstack(groups)


def ratings(questions):
    """How hard each question looks to a model that has not seen its label, from about 0 to 2."""
    x = features(questions)
    y = np.array([LEVELS.index(q["Difficulty"]) for q in questions], float)
    part = np.array([int(hashlib.sha256(q["Question ID"].encode()).hexdigest(), 16) % PARTS for q in questions])
    similar = x @ x.T
    result = np.zeros(len(questions))
    for p in range(PARTS):
        known, asked = np.flatnonzero(part != p), np.flatnonzero(part == p)
        mean = y[known].mean()
        weights = np.linalg.solve(similar[np.ix_(known, known)] + STRENGTH * np.eye(len(known)), y[known] - mean)
        result[asked] = mean + similar[np.ix_(asked, known)] @ weights
    return result


def add_scores(questions):
    """Give every question of one section its score, right after its label."""
    rated = ratings(questions)
    scores = {}
    for label in LEVELS:
        rows = [i for i, q in enumerate(questions) if q["Difficulty"] == label]
        rows.sort(key=lambda i: (round(rated[i], 6), questions[i]["Question ID"]))
        for place, i in enumerate(rows):
            scores[i] = band(label)[0] + place * BAND // len(rows)
    for i, q in enumerate(questions):
        rest = {k: v for k, v in q.items() if k != FIELD}
        q.clear()
        for key, value in rest.items():
            q[key] = value
            if key == "Difficulty":
                q[FIELD] = scores[i]


def separation(questions):
    """How often the model, without seeing labels, rates a Hard question above an Easy one: 0.5 is chance."""
    rated = ratings(questions)
    easy, hard = (np.array([r for r, q in zip(rated, questions) if q["Difficulty"] == name]) for name in ("Easy", "Hard"))
    return float((hard[:, None] > easy[None, :]).mean())


def check(questions):
    """Return what is wrong with the scores of one section."""
    problems = []
    for q in questions:
        score, (low, high) = q.get(FIELD), band(q["Difficulty"])
        if type(score) is not int or not low <= score <= high:
            problems.append(f"{q['Question ID']}: {FIELD} {score} does not fit {q['Difficulty']}")
    again = [dict(q) for q in questions]
    add_scores(again)
    changed = sum(a[FIELD] != q.get(FIELD) for a, q in zip(again, questions))
    if changed:
        problems.append(f"{changed} difficulty scores differ when worked out again")
    if separation(questions) < 0.8:
        problems.append("the difficulty scores do not tell Easy from Hard questions")
    return problems
