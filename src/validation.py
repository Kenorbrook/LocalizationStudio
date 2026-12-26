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
    if "\t" in source + text or re.search(r"\r(?!\n)", source + text):
        return text
    original = source.strip()
    body = text.strip()
    breaks = re.findall(r"\r?\n *", original)
    if not body or not 1 <= len(breaks) <= 32 or body.count("\n") > len(breaks):
        return text
    if re.search(r"\n *\r?\n", original + "\0" + body):
        return text
    if TOKEN.search(original) or TOKEN.search(body) or refusal_error(source, text):
        return text

    # Match logical lines independently of Windows CRLF and continuation indentation.
    flat = re.sub(r"\r?\n *", "\n", body)
    if flat.count("\n") < len(breaks):
        flat = _insert_wraps(re.sub(r"\r?\n *", "\n", original), flat)
        if flat.count("\n") != len(breaks):
            return text
    separators = iter(breaks)
    restored = re.sub("\n", lambda _: next(separators), flat)
    start = len(text) - len(text.lstrip())
    return text[:start] + restored + text[start + len(body) :]


def _insert_wraps(original, body):
    missing = original.count("\n") - body.count("\n")
    # Match surviving newlines first. Measure positions in the complete utterance.
    targets = [
        m.start() * len(body) / len(original) for m in re.finditer("\n", original)
    ]
    for match in re.finditer("\n", body):
        targets.remove(min(targets, key=lambda x: abs(x - match.start())))
    spaces = [m.start() for m in re.finditer(r"(?<=\S) (?=\S)", body)]
    if len(spaces) < missing:
        return body
    chars = list(body)
    for target in targets:
        pos = min(spaces, key=lambda x: abs(x - target))
        chars[pos] = "\n"
        spaces.remove(pos)
    return "".join(chars)


def restore_dialogue_quotes(source, text):
    """Only restore unambiguous outer WS2 quotes, never infer inline spans."""
    quote = r"\d"
    if source.startswith(quote) and source.endswith(quote) and source.count(quote) == 2:
        if quote not in text and text.strip() and "\\" not in text:
            if text.startswith("«") and text.endswith("»") and text[1:-1].strip():
                return quote + text[1:-1] + quote
            if text.startswith('"') and text.endswith('"') and text[1:-1].strip():
                return quote + text[1:-1] + quote
            return quote + text + quote
    return text
