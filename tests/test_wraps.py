import unittest
from unittest.mock import Mock

from core import validate
from providers import _process_record_direct
from validation import restore_line_breaks


class WrapTests(unittest.TestCase):
    def test_translation_reuses_answer_and_logs_repair(self):
        provider = Mock(kind="local", settings={})
        provider.call.return_value = {"items": [{"id": 1, "text": "Добрый день всем"}]}
        text, note = _process_record_direct(
            provider, "translate", {"id": 1, "english": "Good day\neveryone"}
        )
        self.assertEqual(text, "Добрый\nдень всем")
        self.assertIn("переносы", note)
        provider.call.assert_called_once()

    def test_existing_breaks_and_outer_whitespace(self):
        self.assertEqual(
            restore_line_breaks("\naaa\nbbb\nccc\n", "\nраз два\nтри\n"),
            "\nраз\nдва\nтри\n",
        )
        self.assertEqual(restore_line_breaks("a\nb\nc", "я ты он"), "я\nты\nон")

    def test_unsafe_or_unnecessary_wraps(self):
        for source, text in [
            ("a\nb", "Слово"),
            ("a\nb", "я\nты\nон"),
            ("a\nb", "я\nты"),
            ("a\n\nb", "я ты он"),
            ("a\r\nb", "я ты"),
            ("a\tb\nc", "я\tты он"),
            ("[a b]\nc", "[a b] он"),
            ("a\nb", ""),
        ]:
            self.assertEqual(restore_line_breaks(source, text), text)
        with self.assertRaisesRegex(ValueError, "переносы"):
            validate("a\nb", "я ты")
