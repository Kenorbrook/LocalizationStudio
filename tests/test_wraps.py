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
            ("a\rb", "я ты"),
            ("a\tb\nc", "я\tты он"),
            ("[a b]\nc", "[a b] он"),
            ("a\nb", ""),
        ]:
            self.assertEqual(restore_line_breaks(source, text), text)
        with self.assertRaisesRegex(ValueError, "переносы"):
            validate("a\nb", "я ты")

    def test_windows_wraps(self):
        for candidate in ["раз два три", "раз\nдва три", "раз\r\n два\nтри"]:
            result = restore_line_breaks("aaa\r\n bbb\r\n ccc", candidate)
            self.assertEqual(result, "раз\r\n два\r\n три")
        self.assertEqual(
            restore_line_breaks("a\r\n  b\nc", "я\nты\r\nон"), "я\r\n  ты\nон"
        )
        self.assertEqual(restore_line_breaks("a\r\n\r\nb", "я ты он"), "я ты он")
        self.assertEqual(restore_line_breaks("a\r\n b", "слово"), "слово")
        self.assertEqual(restore_line_breaks("a\r\n b", "x\ty"), "x\ty")

    def test_windows_dialogue(self):
        provider = Mock(kind="local", settings={})
        for candidate in ["Добрый день всем", r"\dДобрый день всем\d"]:
            provider.call.return_value = {"items": [{"id": 1, "text": candidate}]}
            text, note = _process_record_direct(
                provider,
                "translate",
                {"id": 1, "english": "\\dGood day\r\n everyone\\d"},
            )
            self.assertEqual(text.count(r"\d"), 2)
            self.assertIn("\r\n ", text)
            self.assertIn("переносы", note)

    def test_paired_markers_do_not_hide_mixed_words(self):
        from script_validation import mixed_script_word

        self.assertEqual(mixed_script_word(r"\dTest\d", r"\dТест\d"), "")
        self.assertEqual(mixed_script_word(r"\dTest\d", r"\dТеst\d"), "Теst")
        self.assertEqual(mixed_script_word("Test", r"\dТест\d"), "dТест")

    def test_partial_marker_is_not_a_valid_translation(self):
        provider = Mock(kind="local", settings={})
        provider.call.return_value = {"items": [{"id": 1, "text": r"Привет\d"}]}
        with self.assertRaisesRegex(ValueError, "парные метки"):
            _process_record_direct(
                provider, "translate", {"id": 1, "english": r"\dHello\d"}
            )
