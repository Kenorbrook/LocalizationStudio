"""Expose archived Ren'Py scripts to the native translation generator."""

import io
import pickle
import shutil
import zlib
from pathlib import Path

from plugin_package import safe_path

from .filesystem import guard

SOURCE_SUFFIXES = {".rpy", ".rpym"}
COMPILED_SUFFIXES = {".rpyc", ".rpymc"}
INDEX_LIMIT = 64 * 1024 * 1024


def latin1_bytes(value, encoding):
    if encoding != "latin1" or not isinstance(value, str):
        raise pickle.UnpicklingError("Unexpected archive index encoding")
    return value.encode("latin1")


class IndexReader(pickle.Unpickler):
    def find_class(self, module, name):
        if (module, name) == ("_codecs", "encode"):
            return latin1_bytes
        raise pickle.UnpicklingError("Unexpected archive index object")


def read_index(stream):
    header = stream.readline(64).split()
    if not header or header[0] not in {b"RPA-2.0", b"RPA-3.0"}:
        raise ValueError("Неподдерживаемый формат архива Ren’Py")
    offset = int(header[1], 16)
    key = int(header[2], 16) if header[0] == b"RPA-3.0" else 0
    if not stream.tell() <= offset < stream.seek(0, 2):
        raise ValueError("Некорректное смещение индекса")
    stream.seek(offset)
    decoder = zlib.decompressobj()
    payload = decoder.decompress(stream.read(INDEX_LIMIT + 1), INDEX_LIMIT + 1)
    if len(payload) > INDEX_LIMIT or not decoder.eof:
        raise ValueError("Некорректный размер индекса")
    index = IndexReader(io.BytesIO(payload), encoding="bytes").load()
    if not isinstance(index, dict):
        raise ValueError("Некорректный индекс")
    return index, offset, key


def stage_scripts(game, cancelled):
    # Ren'Py gives the last archive in pathname order priority over earlier ones.
    staged = set()
    sources = set()
    compiled = set()
    for archive in sorted((*game.glob("*.rpa"), *game.glob("*.rpi")), reverse=True):
        try:
            with guard(archive).open("rb") as stream:
                index, offset, key = read_index(stream)
                for name, entries in index.items():
                    if cancelled.is_set():
                        raise ValueError("Подготовка остановлена")
                    name = name.decode("utf-8") if isinstance(name, bytes) else name
                    relative = Path(name)
                    suffix = relative.suffix.lower()
                    if suffix not in SOURCE_SUFFIXES | COMPILED_SUFFIXES:
                        continue
                    if relative.parts[0].lower() == "tl":
                        continue
                    safe_path(name)
                    target = guard(game / relative)
                    script = relative.with_suffix("").as_posix().casefold()
                    (sources if suffix in SOURCE_SUFFIXES else compiled).add(script)
                    if not target.exists():
                        extract_script(stream, target, entries, offset, key)
                        staged.add(relative)
        except (
            ValueError,
            KeyError,
            TypeError,
            IndexError,
            OSError,
            EOFError,
            pickle.UnpicklingError,
            zlib.error,
        ) as error:
            raise ValueError(f"{archive.name}: {error}") from error

    missing = [
        script
        for script in sorted(compiled - sources)
        if not any(
            (game / (script + extension)).is_file() for extension in SOURCE_SUFFIXES
        )
    ]
    if missing:
        example = ", ".join(missing[:3])
        raise ValueError(
            f"В архиве {len(missing)} сценариев без исходников .rpy/.rpym ({example}). Штатное извлечение текста для них недоступно."
        )
    return staged


def extract_script(stream, target, entries, index_offset, key):
    if not entries:
        raise ValueError("В индексе отсутствуют данные сценария")
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("xb") as output:
        for start, length, *prefix in entries:
            start ^= key
            length ^= key
            prefix = prefix[0] if prefix else b""
            if not isinstance(prefix, bytes):
                raise ValueError("Некорректный префикс сценария")
            if not 0 <= start <= start + length <= index_offset:
                raise ValueError("Некорректное смещение сценария")
            stream.seek(start)
            output.write(prefix)
            while length:
                data = stream.read(min(length, shutil.COPY_BUFSIZE))
                if not data:
                    raise ValueError("Данные сценария обрываются")
                output.write(data)
                length -= len(data)
