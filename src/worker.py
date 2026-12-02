import json, os, threading, time
from validation import TOKEN_MISMATCH
from core import Store, now, dump
from providers import CloudTemporaryError, Provider, ServiceUnavailable, process_record
from speaker_context import context_entry
from long_text import JobStopped
from script_validation import ScriptRepairFailed
from project_workspace import ensure, inside


def run(store, jid, provider_factory=Provider):
    with store.db() as db:
        ready = db.execute(
            "SELECT project FROM jobs WHERE id=? AND state='queued'", (jid,)
        ).fetchone()
    if not ready:
        raise ValueError("Задача уже запущена или завершена")
    log_path = inside(ensure(store, ready["project"]), f"job-{jid}.log")
    with store.db() as db:
        job = db.execute("SELECT * FROM jobs WHERE id=?", (jid,)).fetchone()
        if not job or job["state"] != "queued":
            raise ValueError("Задача уже запущена или завершена")
        project = dict(
            db.execute(
                "SELECT * FROM projects WHERE id=?", (job["project"],)
            ).fetchone()
        )
        claimed = db.execute(
            "UPDATE jobs SET state='running',worker_active=1,pid=?,heartbeat=?,run_started=?,run_done=0,run_elapsed=0,error='',retry_at=0 WHERE id=? AND state='queued'",
            (os.getpid(), time.time(), time.time(), jid),
        )
        if not claimed.rowcount:
            raise ValueError("Задача уже выполняется в другом окне")
    settings = json.loads(job["settings"])
    settings["_studio_db"] = str(store.path)
    settings["_studio_job"] = jid
    settings["_studio_project"] = job["project"]
    log = log_path.open("a", encoding="utf-8")
    stop = threading.Event()
    started = time.monotonic()
    elapsed = 0
    processed = 0

    def heartbeat():
        while not stop.wait(5):
            with store.db() as db:
                db.execute(
                    "UPDATE jobs SET heartbeat=?,run_elapsed=? WHERE id=?",
                    (time.time(), max(0, time.monotonic() - started), jid),
                )

    thread = threading.Thread(target=heartbeat, daemon=True)
    thread.start()

    def emit(s):
        print(s, flush=True)
        log.write(now() + " " + s + "\n")
        log.flush()

    def create_provider(project, kind, options):
        provider = provider_factory(project, kind, options)
        if kind == "cloud":
            from cloud_retry import wait_before_retry

            provider.cloud_retry = lambda error, attempt, current: wait_before_retry(
                store, jid, current, error, attempt, started, emit
            )
        return provider

    emit(f'JOB {jid} — {job["stage"]} — {project["name"]}')

    def complete_record(rid, outcome):
        nonlocal processed, elapsed
        with store.db() as db:
            changed = db.execute(
                "UPDATE queue SET state=? WHERE job=? AND record=? AND state='pending'",
                (outcome, jid, rid),
            )
            if not changed.rowcount:
                return
            processed += 1
            elapsed = max(0, time.monotonic() - started)
            rate = processed * 60 / max(0.01, elapsed)
            db.execute(
                "UPDATE jobs SET done=done+1,rate=?,run_done=?,run_elapsed=? WHERE id=?",
                (rate, processed, elapsed, jid),
            )
            progress = db.execute(
                "SELECT done,total FROM jobs WHERE id=?", (jid,)
            ).fetchone()
        emit(f"PROGRESS {progress[0]}/{progress[1]} | {rate:.1f} lines/min")

    try:
        if job["provider"] == "local" and str(settings.get("model", "")).startswith(
            "gguf:"
        ):
            from gguf_runtime import wait_ready

            if not wait_ready(store, jid, settings, emit):
                return
        if job["stage"] == "analyze":
            from knowledge_analysis import run_analysis

            run_analysis(store, job, project, settings, create_provider, emit)
            return
        provider = None
        effective_settings = None
        while True:
            with store.db() as db:
                db.execute("BEGIN IMMEDIATE")
                state = db.execute(
                    "SELECT state FROM jobs WHERE id=?", (jid,)
                ).fetchone()[0]
                if state != "running":
                    emit("INCOMPLETE: " + state)
                    return
                q = db.execute(
                    "SELECT record,retry_through_error FROM queue WHERE job=? AND state='pending' ORDER BY priority,record LIMIT 1",
                    (jid,),
                ).fetchone()
                if not q:
                    failed = db.execute(
                        "SELECT count(*) FROM queue WHERE job=? AND state IN ('error','protected')",
                        (jid,),
                    ).fetchone()[0]
                    db.execute(
                        "UPDATE jobs SET state=?,error=? WHERE id=?",
                        (
                            "incomplete" if failed else "done",
                            f"{failed} строк требуют внимания" if failed else "",
                            jid,
                        ),
                    )
                    emit(
                        ("INCOMPLETE" if failed else "DONE")
                        + f" — {failed} строк требуют внимания"
                    )
                    return
                limit_lines = int(settings.get("run_lines", 0))
                limit_minutes = float(settings.get("run_minutes", 0))
                elapsed = max(0, time.monotonic() - started)
                if (limit_lines and processed >= limit_lines) or (
                    limit_minutes and elapsed >= limit_minutes * 60
                ):
                    reason = "Лимит запуска достигнут; очередь сохранена"
                    db.execute(
                        "UPDATE jobs SET state='paused',error=? WHERE id=?",
                        (reason, jid),
                    )
                    emit("PAUSED: " + reason)
                    return
                rid = q[0]
                db.execute(
                    "UPDATE jobs SET current=?,fragment_done=0,fragment_total=0,fragment_preview='' WHERE id=?",
                    (rid, jid),
                )
                prior_failure = None
                retry = q["retry_through_error"] or str(rid) in settings.get(
                    "_error_repair", {}
                )
                if retry:
                    prior_failure = db.execute(
                        "SELECT message FROM errors WHERE project=? AND record=? AND resolved=0 ORDER BY id DESC LIMIT 1",
                        (job["project"], rid),
                    ).fetchone()
                already_fixed = retry and not prior_failure
            if already_fixed:
                emit(f"SKIP #{rid}: ошибка уже исправлена; готовый перевод сохранён")
                complete_record(rid, "done")
                continue
            from foreign_language import check_record

            r = check_record(store, rid, settings, worker_job=jid)
            if r["preserve_kind"]:
                outcome = "done"
                emit(f"LITERAL #{rid}: " + r["preserve_reason"])
            elif r["manual"] and not (
                job["stage"] == "review"
                and settings.get("marked_review")
                and settings.get("review_manual")
            ):
                outcome = "protected"
                emit(f"PROTECTED #{rid}: ручная правка сохранена")
            else:
                if (
                    settings.get("marked_review")
                    and r["flag"] != settings["marked_review"]
                ):
                    complete_record(rid, "protected")
                    emit(f"SKIPPED #{rid}: пометка снята или изменена")
                    continue
                with store.db() as db:
                    override = db.execute(
                        "SELECT settings FROM queue_overrides WHERE job=? AND record=?",
                        (jid, rid),
                    ).fetchone()
                record_settings = {
                    **settings,
                    **(json.loads(override[0]) if override else {}),
                }
                if override:
                    emit(
                        f"PARAMETERS #{rid}: context={record_settings['context']}, before={record_settings['context_before']}, after={record_settings['context_after']}"
                    )
                if record_settings != effective_settings:
                    calls = getattr(provider, "calls", 0)
                    provider = create_provider(
                        project, job["provider"], record_settings
                    )
                    provider.calls = calls
                    provider.progress = emit
                    effective_settings = record_settings
                entry = context_entry(store, rid, settings=record_settings)
                repair = record_settings.get("_error_repair", {}).get(str(rid))
                if prior_failure and (
                    prior_failure[0].startswith(
                        (TOKEN_MISMATCH, "possible softened profanity")
                    )
                    or prior_failure[0]
                    in {
                        "expected exactly one requested id",
                        "response must contain items array",
                    }
                ):
                    entry["validation_feedback"] = prior_failure[0][:500]
                if repair:
                    from script_validation import retry_feedback

                    entry["validation_feedback"] = retry_feedback(repair)
                if r["flag"]:
                    entry["human_review_flag"] = r["flag"]
                emit(f'SOURCE #{rid}: {r["source"]}')
                try:
                    last = None
                    for attempt in range(2):
                        try:
                            translated, reason = process_record(
                                provider, job["stage"], entry
                            )
                            last = None
                            break
                        except ServiceUnavailable:
                            raise
                        except ScriptRepairFailed:
                            raise
                        except (ValueError, KeyError, TypeError) as e:
                            last = e
                            entry["validation_feedback"] = str(e)[:500]
                            if str(e).startswith(
                                "possible softened profanity"
                            ) and getattr(e, "candidate", ""):
                                entry["rejected_translation"] = e.candidate
                                entry[
                                    "validation_feedback"
                                ] += ". Rewrite this rejected translation: distinguish an intensifier, exclamation, and literal verb from context; use a natural equally coarse expression."
                    if last:
                        raise last
                    with store.db() as db:
                        if (
                            db.execute(
                                "SELECT state FROM jobs WHERE id=?", (jid,)
                            ).fetchone()[0]
                            != "running"
                        ):
                            emit("INCOMPLETE: остановлено")
                            return
                    status = {
                        "translate": "translated",
                        "review": "edited",
                        "cloud": "verified",
                    }[job["stage"]]
                    store.update(
                        rid,
                        r["revision"],
                        translated,
                        status,
                        job["provider"]
                        + ":"
                        + (
                            getattr(provider, "last_model", "")
                            or settings.get(
                                (
                                    "cloud_model"
                                    if job["provider"] == "cloud"
                                    else "model"
                                ),
                                "",
                            )
                        ),
                        reason,
                    )
                    emit("TRANSLATION: " + translated)
                    outcome = "done"
                except JobStopped as e:
                    emit("INCOMPLETE: " + str(e))
                    return
                except ServiceUnavailable as e:
                    with store.db() as db:
                        if (
                            db.execute(
                                "SELECT state FROM jobs WHERE id=?", (jid,)
                            ).fetchone()[0]
                            != "running"
                        ):
                            emit("INCOMPLETE: остановлено")
                            return
                    if not isinstance(e, CloudTemporaryError):
                        store.error(jid, rid, str(e))
                    with store.db() as db:
                        db.execute(
                            "UPDATE jobs SET state='paused',error=? WHERE id=? AND state='running'",
                            (str(e), jid),
                        )
                    emit("INCOMPLETE: " + str(e))
                    return
                except Exception as e:
                    with store.db() as db:
                        if (
                            db.execute(
                                "SELECT state FROM jobs WHERE id=?", (jid,)
                            ).fetchone()[0]
                            != "running"
                        ):
                            emit("INCOMPLETE: остановлено")
                            return
                    store.error(jid, rid, str(e), candidate=getattr(e, "candidate", ""))
                    outcome = "error"
                    emit(f"ERROR #{rid}: {e} — продолжаю")
            complete_record(rid, outcome)
    except Exception as e:
        with store.db() as db:
            db.execute(
                "UPDATE jobs SET state='paused',error=? WHERE id=? AND state='running'",
                (str(e)[:1000], jid),
            )
        emit("INCOMPLETE: " + str(e))
    finally:
        stop.set()
        thread.join(timeout=10)
        log.close()
        with store.db() as db:
            if job["stage"] == "analyze":
                db.execute("UPDATE jobs SET worker_active=0 WHERE id=?", (jid,))
            else:
                db.execute(
                    "UPDATE jobs SET worker_active=0,run_done=?,run_elapsed=max(run_elapsed,?) WHERE id=?",
                    (processed, elapsed, jid),
                )
        from job_chain import schedule

        schedule(store, job["project"])
