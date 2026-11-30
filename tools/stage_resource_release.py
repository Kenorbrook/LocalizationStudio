"""Reuse released Windows binaries when the Git changes are limited to UI resources."""

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from update_feed import download, latest, version_tuple
from update_package import extract_bundle
from version import VERSION

VERSION_FILE = "app-version.txt"
RESOURCE_CHANGES = {
    f"src/{VERSION_FILE}",
    "docs/RELEASE_NOTES.md",
    "tools/workspace_basics_probe.js",
}


def resource_only(changes):
    return bool(changes) and all(
        path.startswith(("src/ui/", "tests/")) or path in RESOURCE_CHANGES
        for path in changes
    )


def git_changes(previous):
    tag = f"refs/tags/v{previous}"
    ancestor = subprocess.run(
        ["git", "merge-base", "--is-ancestor", tag, "HEAD"],
        cwd=ROOT,
        capture_output=True,
    )
    if ancestor.returncode:
        return []
    # With rename detection disabled, a move across the UI boundary exposes both paths.
    changed = subprocess.check_output(
        ["git", "diff", "--name-only", "--no-renames", "-z", tag, "HEAD", "--"],
        cwd=ROOT,
    )
    return changed.decode("utf-8").rstrip("\0").split("\0") if changed else []


def overlay_resources(bundle, source):
    internal = bundle / "_internal"
    ui = internal / "ui"
    for old in ui.rglob("*"):
        if old.is_file() and not (source / "ui" / old.relative_to(ui)).is_file():
            old.unlink()
    shutil.copytree(source / "ui", ui, dirs_exist_ok=True)
    shutil.copyfile(source / VERSION_FILE, internal / VERSION_FILE)


def main():
    try:
        previous = latest(current="0.0.0")
    except (OSError, ValueError, KeyError) as error:
        print(f"No verified release baseline: {error}")
        return 2
    base = previous["latest"]
    if (
        not previous["available"]
        or version_tuple(base) >= version_tuple(VERSION)
        or not resource_only(git_changes(base))
    ):
        print("Changes require a complete Windows build")
        return 2

    destination = ROOT / "release/LocalizationStudio"
    destination.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as directory:
        staging = Path(directory)
        try:
            zip_file = download(previous, staging / "baseline.zip")
            bundle = extract_bundle(zip_file, staging / "bundle", base)
            if (bundle / "_internal" / VERSION_FILE).read_text(
                encoding="ascii"
            ).strip() != base:
                raise ValueError(
                    "The baseline does not support a separate release version"
                )
        except (OSError, ValueError, KeyError) as error:
            print(f"Cannot reuse release {base}: {error}")
            return 2
        overlay_resources(bundle, ROOT / "src")
        bundle.rename(destination)
    print(f"Reused verified Windows binaries from v{base} for v{VERSION}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
