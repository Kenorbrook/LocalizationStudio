import json
import tempfile
import unittest
from pathlib import Path

from tools.package_release import package_files
from tools.stage_resource_release import overlay_resources, resource_only
from update_package import REQUIRED


class ResourceReleaseTests(unittest.TestCase):
    def test_ui_changes_are_eligible_but_program_and_dependency_changes_are_not(self):
        ui = ["src/app-version.txt", "src/ui/appearance.css", "docs/RELEASE_NOTES.md"]
        self.assertTrue(resource_only(ui))
        self.assertTrue(
            resource_only(
                ui + ["tools/workspace_basics_probe.js", "tests/test_theme.py"]
            )
        )
        self.assertFalse(resource_only([]))
        for path in ["src/version.py", "requirements-dev.txt", "packaging/Studio.spec"]:
            self.assertFalse(resource_only(ui + [path]), path)

    def test_overlay_preserves_binary_hashes_and_removes_old_resources(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            bundle = root / "bundle"
            for name in REQUIRED | {"release-manifest.json"}:
                path = bundle / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"base " + name.encode())
            marker = bundle / "_internal/app-version.txt"
            marker.write_text("1.2.3\n", encoding="ascii")
            (bundle / "_internal/ui/old-theme.css").write_bytes(b"obsolete")
            source = root / "source"
            (source / "ui").mkdir(parents=True)
            (source / "app-version.txt").write_text("1.2.4\n", encoding="ascii")
            (source / "ui/index.html").write_bytes(b"base _internal/ui/index.html")
            (source / "ui/new-theme.css").write_bytes(b"new theme")

            previous, _ = package_files(bundle, root / "old-index", "1.2.3")
            overlay_resources(bundle, source)
            (bundle / "release-manifest.json").write_bytes(b"new manifest")
            current, _ = package_files(bundle, root / "new-index", "1.2.4")
            before = json.loads(previous.read_text(encoding="utf-8"))["files"]
            after = json.loads(current.read_text(encoding="utf-8"))["files"]
            self.assertEqual(
                {name for name, entry in after.items() if before.get(name) != entry},
                {
                    "_internal/app-version.txt",
                    "_internal/ui/new-theme.css",
                    "release-manifest.json",
                },
            )
            self.assertEqual(
                before.keys() - after.keys(), {"_internal/ui/old-theme.css"}
            )
