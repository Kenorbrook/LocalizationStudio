"""Application appearance and styles contributed by enabled packages."""

import re


def available(manager):
    result = {"print": ""}
    if manager:
        with manager.lock:
            for key, entry in manager.entries.items():
                if entry["provider"].summary()["enabled"]:
                    for item in entry.get("themes", []):
                        result[key + "--" + item["id"]] = (
                            f"/plugins/{key}/{entry['generation']}/{item['css']}"
                        )
    return result


def read_theme(database):
    try:
        theme = database.with_name("appearance.txt").read_text(encoding="utf-8").strip()
    except OSError:
        return "print"
    if theme in {
        "studio",
        "paper",
        "book",
        "console",
        "polar",
        "city",
        "film",
        "garden",
    }:
        return "themes--" + theme
    return theme if re.fullmatch(r"[a-z0-9-]+", theme) else "print"


def write_theme(database, theme):
    path = database.with_name("appearance.txt")
    temporary = path.with_suffix(".tmp")
    temporary.write_text(theme, encoding="utf-8")
    temporary.replace(path)
    return theme
