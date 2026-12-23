"""Translation invariants shared by editing and export."""

import collections, re
from local_editor import refusal_error

TOKEN = re.compile(
    r"\[[^\[\]\n]+\]|\{[^{}\n]+\}|%\([^)]+\)[#0+\-\d.]*[sdif]|%(?:[#0+\-\d.]*[sdif])(?=\W|$)|\\[nrt]"
)


TOKEN_MISMATCH = "Не совпадают теги или переменные"


class TokenMismatch(ValueError):
    def __init__(self, source, text):
        expected = collections.Counter(TOKEN.findall(source))
        actual = collections.Counter(TOKEN.findall(text))
        details = []
        for label, tokens in [
            ("отсутствуют", expected - actual),
            ("лишние", actual - expected),
        ]:
            if tokens:
                details.append(label + " " + ", ".join(tokens.elements()))
        super().__init__(TOKEN_MISMATCH + ": " + "; ".join(details))
        self.candidate = text


def validate(source, text):
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Пустой перевод")
    if collections.Counter(TOKEN.findall(source)) != collections.Counter(
        TOKEN.findall(text)
    ):
        raise TokenMismatch(source, text)
    if any(source.count(c) != text.count(c) for c in "\n\r\t"):
        raise ValueError("Не совпадают переносы строк или табуляция")
    error = refusal_error(source, text)
    if error:
        raise ValueError(error)


def restore_line_breaks(source, text):
    """Replace ordinary spaces with missing dialogue wraps, keeping existing breaks."""
    if not isinstance(text, str) or "\n" not in source:
        return text
    original = source.strip()
    body = text.strip()
    if not body or any(ch in source + text for ch in "\r\t"):
        return text
    missing = original.count("\n") - body.count("\n")
    if (
        missing <= 0
        or original.count("\n") > 32
        or re.search(r"\n *\n", original + "\0" + body)
    ):
        return text
    if TOKEN.search(original) or TOKEN.search(body) or refusal_error(source, text):
        return text

    # Match surviving newlines first. Measure positions in the complete utterance.
    targets = [
        m.start() * len(body) / len(original) for m in re.finditer("\n", original)
    ]
    for match in re.finditer("\n", body):
        targets.remove(min(targets, key=lambda x: abs(x - match.start())))
    spaces = [m.start() for m in re.finditer(r"(?<=\S) (?=\S)", body)]
    if len(spaces) < missing:
        return text
    chars = list(body)
    for target in targets:
        pos = min(spaces, key=lambda x: abs(x - target))
        chars[pos] = "\n"
        spaces.remove(pos)
    start = len(text) - len(text.lstrip())
    return text[:start] + "".join(chars) + text[start + len(body) :]
