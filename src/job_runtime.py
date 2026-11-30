"""Job settings validation and worker process launch."""

import json, math, subprocess, sys, time, threading, uuid
from pathlib import Path
from core import APP_HOME, ROOT


def run_limits(settings):
    result = {}
    for key, maximum in [("run_lines", 1000000), ("run_minutes", 10080)]:
        value = float(settings.get(key, 0) or 0)
        if not 0 <= value <= maximum or not math.isfinite(value):
            raise ValueError("Недопустимый лимит запуска")
        if key == "run_lines" and value != int(value):
            raise ValueError("Число строк должно быть целым")
        result[key] = int(value) if key == "run_lines" else value
    return result


def launch(store, jid):
    from contextlib import nullcontext

    with getattr(store, "launch_lock", nullcontext()):
        if getattr(store, "engine_mutation", None):
            raise ValueError("Дождитесь подготовки или сборки копии игры")
        if getattr(store, "hermes_inference", False):
            raise ValueError("Сначала завершите или остановите работу Hermes")
        if getattr(store, "closing", False):
            raise ValueError("Приложение закрывается; очередь сохранена")
        return _launch(store, jid)


def _launch(store, jid):
    from project_workspace import ensure, inside

    if getattr(sys, "frozen", False):
        executable = APP_HOME / "LocalizationWorker.exe"
        pointer = APP_HOME / "worker_version.txt"
        if pointer.is_file():
            name = pointer.read_text(encoding="utf-8-sig").strip()
            if (
                Path(name).name == name
                and name.startswith("LocalizationWorker_")
                and name.endswith(".exe")
                and (APP_HOME / name).is_file()
            ):
                executable = APP_HOME / name
        args = [str(executable)]
    else:
        args = [sys.executable, str(ROOT / "app.py")]
    with store.db() as db:
        job = db.execute(
            "SELECT state,project,provider,settings FROM jobs WHERE id=?",
            (jid,),
        ).fetchone()
    if not job or job["state"] != "queued":
        raise ValueError("Запустить можно только задачу в очереди")
    model = str(json.loads(job["settings"]).get("model", ""))
    if job["provider"] == "local" and model.startswith("gguf:"):
        try:
            runtime = getattr(store, "gguf_runtime", None)
            if runtime is None:
                raise ValueError("Для запуска GGUF откройте Localization Studio.")
            runtime.start(model, probe=False)
        except (OSError, ValueError) as error:
            with store.db() as db:
                db.execute(
                    "UPDATE jobs SET state='paused',error=? WHERE id=? AND state='queued'",
                    (f"Не удалось запустить локальную модель: {error}", jid),
                )
            return
    args += ["--worker", str(jid), "--db", str(store.path)]
    process_log = inside(ensure(store, job["project"]), f"job-{jid}-process.log")
    launch_token = uuid.uuid4().hex
    with store.db() as db:
        db.execute(
            "UPDATE jobs SET worker_active=1,pid=NULL,heartbeat=?,worker_launch=? WHERE id=?",
            (time.time(), launch_token, jid),
        )
    try:
        with process_log.open("ab") as output:
            process = subprocess.Popen(
                args,
                stdin=subprocess.DEVNULL,
                stdout=output,
                stderr=output,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
    except Exception:
        with store.db() as db:
            db.execute(
                "UPDATE jobs SET worker_active=0 WHERE id=? AND worker_launch=?",
                (jid, launch_token),
            )
        raise
    with store.db() as db:
        db.execute(
            "UPDATE jobs SET pid=? WHERE id=? AND pid IS NULL AND worker_launch=?",
            (process.pid, jid, launch_token),
        )
    from worker_supervision import watch_worker

    threading.Thread(
        target=watch_worker, args=(store, jid, process, launch_token), daemon=True
    ).start()


def validate_job_settings(store, pid, provider, settings, old):
    if provider not in {"local", "cloud", "mcp"}:
        raise ValueError("Некорректный провайдер")
    if not isinstance(settings.get("auto_foreign", True), bool):
        raise ValueError("Некорректная настройка определения языка")
    for field in ("analyze_before_translate", "use_project_knowledge"):
        if field in settings and not isinstance(settings[field], bool):
            raise ValueError("Некорректная настройка: " + field)
    if "speaker_profiles" in old:
        settings["speaker_profiles"] = old["speaker_profiles"]
    if len(str(settings.get("review_instruction", ""))) > 4000:
        raise ValueError("Инструкция редактору слишком длинная")
    settings.update(run_limits(settings))
    for key, default, minimum, maximum in [
        ("context", 8192, 1024, 131072),
        ("max_calls", 1000, 1, 1000000),
        ("max_output", 1200, 100, 100000),
    ]:
        value = int(settings.get(key, default))
        if not minimum <= value <= maximum:
            raise ValueError("Недопустимая настройка: " + key)
        settings[key] = value
    if (
        (provider == "local" and not settings.get("model"))
        or not settings.get("source_language")
        or not settings.get("target_language")
    ):
        raise ValueError("Выберите модель и языки")
    if provider == "mcp":
        from mcp_server import connections

        if not any(
            c["session"] == settings.get("mcp_session") and c["sampling"]
            for c in connections(store)
        ):
            raise ValueError(
                "Выбранный MCP-клиент не подключён или не поддерживает генерацию (sampling)"
            )
    if provider == "cloud":
        if not settings.get("endpoint") or not settings.get("cloud_model"):
            raise ValueError("Задайте API URL и облачную модель")
        from cloud_connections import job_key

        if not job_key(store.path, pid, settings):
            raise ValueError("Сначала сохраните API-ключ")
    return settings
