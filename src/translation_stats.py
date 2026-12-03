"""Project throughput from saved model revisions for the selected stage."""

import re
import time
from datetime import datetime


def overview(store, project, period, now=None, *, stage="translate"):
    now = int(time.time() if now is None else now)
    if period not in {"hour", "day", "session"}:
        raise ValueError("Неизвестный период")
    statuses = {"translate": "translated", "review": "edited"}
    if stage not in statuses:
        raise ValueError("Неизвестный этап обработки")
    with store.db() as db:
        if period == "session":
            runs = db.execute(
                "SELECT run_started,run_elapsed,state FROM jobs WHERE project=? "
                "AND stage=? AND run_started>0 ORDER BY run_started DESC",
                (project, stage),
            )
            start = None
            for began, elapsed, state in runs:
                ended = now if state == "running" else began + (elapsed or 0)
                if start is None or ended >= start:
                    start = min(now, int(began))
            start = now if start is None else start
        else:
            start = now - (3600 if period == "hour" else 86400)
        size = 3600 if period == "day" else 180
        first = start - start % size
        bins = [
            {"at": t, "lines": 0, "words": 0, "models": {}}
            for t in range(first, now + 1, size)
        ]
        models = {}
        cutoff = datetime.fromtimestamp(start).strftime("%Y-%m-%d %H:%M:%S")
        for row in db.execute(
            "SELECT h.at,h.text,h.reviewer FROM files f JOIN records r ON r.file=f.id "
            "JOIN history h ON h.record=r.id WHERE f.project=? AND h.status=? "
            "AND h.at>=? AND (h.reviewer LIKE 'local:%' OR h.reviewer LIKE 'cloud:%' OR h.reviewer LIKE 'mcp:%')",
            (project, statuses[stage], cutoff),
        ):
            try:
                stamp = int(
                    datetime.strptime(row["at"], "%Y-%m-%d %H:%M:%S").timestamp()
                )
            except ValueError:
                continue
            if not start <= stamp <= now:
                continue
            words = len(re.findall(r"[^\W_]+(?:[-’'][^\W_]+)*", row["text"]))
            name = row["reviewer"]
            bucket = bins[(stamp - first) // size]
            model = models.setdefault(name, {"lines": 0, "words": 0})
            contribution = bucket["models"].setdefault(name, {"lines": 0, "words": 0})
            for event in (bucket, model, contribution):
                event["lines"] += 1
                event["words"] += words
    return {
        "buckets": bins,
        "models": models,
        "bucket_seconds": size,
        "start": start,
        "end": now,
    }
