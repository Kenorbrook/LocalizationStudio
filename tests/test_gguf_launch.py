import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from commands.jobs import control
from core import Store
from gguf_runtime import _write
from worker import run


class GgufLaunchTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.store = Store(self.root / "test.sqlite3")
        self.project = self.store.project(str(self.root))["id"]
        source = self.root / "text.json"
        source.write_text('[{"source":"The door is open."}]', encoding="utf-8")
        self.store.import_files(self.project, [source])
        self.model = "gguf:Test"
        self.job = self.store.create_job(
            self.project, "translate", "local", {"model": self.model}
        )

    def current_job(self):
        with self.store.db() as db:
            return db.execute("SELECT * FROM jobs WHERE id=?", (self.job,)).fetchone()

    def test_resume_starts_runtime_before_worker(self):
        with self.store.db() as db:
            db.execute("UPDATE jobs SET state='paused' WHERE id=?", (self.job,))
        events = Mock()
        self.store.gguf_runtime = events.runtime
        with (
            patch("job_runtime.subprocess.Popen", events.spawn),
            patch("job_runtime.threading.Thread"),
        ):
            events.spawn.return_value.pid = 1234
            control(self.store, {"id": self.job, "mode": "resume"})
        self.assertEqual(
            [call[0] for call in events.mock_calls], ["runtime.start", "spawn"]
        )
        events.runtime.start.assert_called_once_with(self.model, probe=False)

    def test_worker_waits_for_health_then_translates(self):
        _write(
            self.root / "gguf_session.json",
            dict(
                model=self.model,
                port=12345,
                key="fixture",
                context=8192,
                pid=os.getpid(),
            ),
        )
        provider = Mock()
        provider.last_model = self.model

        def ready(*_):
            return self.current_job()["error"].startswith(
                "Загружается локальная модель"
            )

        with (
            patch("providers._gguf_ready", side_effect=ready) as health,
            patch("worker.process_record", return_value=("Дверь открыта.", None)),
        ):
            run(self.store, self.job, Mock(return_value=provider))
        self.assertEqual(health.call_count, 2)
        self.assertEqual(
            (self.current_job()["state"], self.current_job()["done"]), ("done", 1)
        )
