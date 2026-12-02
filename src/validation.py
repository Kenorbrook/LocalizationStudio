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
