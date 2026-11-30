"""Application release identity; independent of the translation database."""

from pathlib import Path

VERSION = (
    Path(__file__).with_name("app-version.txt").read_text(encoding="ascii").strip()
)
REPOSITORY = "Kenorbrook/LocalizationStudio"
