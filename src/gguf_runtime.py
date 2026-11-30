"""Desktop-owned llama.cpp runtime for local GGUF models."""

import json
import os
import secrets
import socket
import subprocess
import threading
import time
from pathlib import Path


def _read(path, default):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def _write(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    temporary.replace(path)


def catalog(database):
    if not database:
        return {}
    return _read(Path(database).with_name("gguf_models.json"), {})


def connection(database, model, context):
    session = _read(Path(database).with_name("gguf_session.json"), {})
    if session.get("model") != model:
        raise ValueError(
            "Локальная GGUF-модель не запущена. Нажмите «Продолжить» в очереди."
        )
    if context > session["context"]:
        raise ValueError(
            f"GGUF запущена с контекстом {session['context']}. Уменьшите контекст очереди или перезапустите модель с большим окном."
        )
    return f"http://127.0.0.1:{session['port']}", {
        "Authorization": "Bearer " + session["key"]
    }


def wait_ready(store, job, settings, emit):
    from providers import _gguf_ready
    from worker_supervision import process_alive

    url, headers = connection(
        store.path, settings["model"], settings.get("context", 8192)
    )
    session_path = store.path.with_name("gguf_session.json")
    session = _read(session_path, {})
    message = (
        "Загружается локальная модель «"
        + settings["model"].removeprefix("gguf:")
        + "»…"
    )
    if _gguf_ready(url + "/v1/chat/completions", headers):
        return True
    emit(message)
    try:
        with store.db() as db:
            db.execute(
                "UPDATE jobs SET error=? WHERE id=? AND state='running'", (message, job)
            )
        deadline = time.monotonic() + 900
        while time.monotonic() < deadline:
            with store.db() as db:
                if (
                    db.execute("SELECT state FROM jobs WHERE id=?", (job,)).fetchone()[
                        0
                    ]
                    != "running"
                ):
                    return False
            if (
                _read(session_path, {}) != session
                or process_alive(session.get("pid")) is False
            ):
                raise ValueError(
                    "llama.cpp завершила загрузку с ошибкой. Откройте журнал локальной модели."
                )
            if _gguf_ready(url + "/v1/chat/completions", headers):
                return True
            time.sleep(1)
        raise ValueError(
            "Локальная модель не загрузилась за 15 минут. Проверьте журнал модели."
        )
    finally:
        with store.db() as db:
            db.execute(
                "UPDATE jobs SET error='' WHERE id=? AND error=?", (job, message)
            )


class GgufRuntime:
    def __init__(self, store):
        self.store = store
        self.database = store.path
        self.config = self.database.with_name("gguf_models.json")
        self.session = self.database.with_name("gguf_session.json")
        self.session.unlink(missing_ok=True)
        self.log = self.database.with_name("llama-server.log")
        self.lock = threading.RLock()
        self.process = None
        self.active = ""
        self.error = ""

    @staticmethod
    def _file(value, suffix, name=None):
        path = Path(value).expanduser().resolve()
        if (
            not path.is_file()
            or path.suffix.lower() != suffix
            or (name and path.name.lower() != name)
        ):
            raise ValueError(f"Выберите существующий файл {name or suffix}")
        return path

    def save(self, values):
        with self.lock:
            entries = catalog(self.database)
            weights = self._file(values["weights"], ".gguf")
            runtime = self._file(values["runtime"], ".exe", "llama-server.exe")
            with weights.open("rb") as file:
                if file.read(4) != b"GGUF":
                    raise ValueError("У файла нет заголовка GGUF")
            context = int(values.get("context", 8192))
            layers = int(values.get("layers", 12))
            if not 512 <= context <= 262144 or not 0 <= layers <= 999:
                raise ValueError(
                    "Контекст должен быть от 512 до 262144, слои GPU от 0 до 999"
                )
            name = values.get("name", "").strip() or weights.stem
            identity = values.get("id") or "gguf:" + name
            if not values.get("id") and identity in entries:
                raise ValueError("GGUF-модель с таким названием уже добавлена")
            if values.get("id") and identity not in entries:
                raise ValueError("Модель отсутствует")
            if identity == self.active and self.process and self.process.poll() is None:
                raise ValueError("Остановите модель перед изменением настроек")
            entries[identity] = dict(
                name=name,
                weights=str(weights),
                runtime=str(runtime),
                context=context,
                layers=layers,
            )
            _write(self.config, entries)
            return identity

    def _assert_idle(self):
        with self.store.db() as db:
            for (settings,) in db.execute(
                "SELECT settings FROM jobs WHERE state='running' OR worker_active=1"
            ):
                if not str(json.loads(settings or "{}").get("model", "")).startswith(
                    "gguf:"
                ):
                    continue
                raise ValueError(
                    "Поставьте очередь GGUF на паузу и дождитесь завершения запроса"
                )

    def start(self, identity, *, probe=True):
        with self.lock:
            settings = catalog(self.database).get(identity)
            if not settings:
                raise ValueError("GGUF-модель отсутствует")
            if self.process and self.process.poll() is None and self.active == identity:
                return self.status() if probe else None
            self._assert_idle()
            self.dispose()
            runtime = self._file(settings["runtime"], ".exe", "llama-server.exe")
            weights = self._file(settings["weights"], ".gguf")
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = sock.getsockname()[1]
            key = secrets.token_urlsafe(24)
            with self.log.open("wb") as log:
                self.process = subprocess.Popen(
                    [
                        str(runtime),
                        "-m",
                        str(weights),
                        "--host",
                        "127.0.0.1",
                        "--port",
                        str(port),
                        "--api-key",
                        key,
                        "-c",
                        str(settings["context"]),
                        "-np",
                        "1",
                        "-ngl",
                        str(settings["layers"]),
                        "--load-mode",
                        "none",
                        "--no-warmup",
                        "--no-webui",
                        "--reasoning",
                        "off",
                    ],
                    cwd=runtime.parent,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
            self.active = identity
            self.error = ""
            try:
                _write(
                    self.session,
                    dict(
                        model=identity,
                        port=port,
                        key=key,
                        context=settings["context"],
                        pid=self.process.pid,
                    ),
                )
            except OSError:
                self.dispose()
                raise
            return self.status() if probe else None

    def status(self):
        from providers import ServiceUnavailable, json_request

        with self.lock:
            state = "stopped"
            if self.process:
                if self.process.poll() is not None:
                    state = "failed"
                    self.error = f"llama.cpp завершилась с кодом {self.process.returncode}. Откройте журнал."
                    self.session.unlink(missing_ok=True)
                else:
                    config = _read(self.session, {})
                    try:
                        data = json_request(
                            f"http://127.0.0.1:{config['port']}/health",
                            headers={"Authorization": "Bearer " + config["key"]},
                            local=True,
                        )
                        state = "ready" if data.get("status") == "ok" else "loading"
                    except ServiceUnavailable:
                        state = "loading"
            return dict(
                models=catalog(self.database),
                active=self.active,
                state=state,
                error=self.error,
            )

    def stop(self):
        with self.lock:
            self._assert_idle()
            self.dispose()
            return self.status()

    def dispose(self):
        with self.lock:
            self.session.unlink(missing_ok=True)
            if self.process and self.process.poll() is None:
                self.process.terminate()
                self.process.wait(timeout=10)
            self.process = None
            self.active = ""
            self.error = ""
