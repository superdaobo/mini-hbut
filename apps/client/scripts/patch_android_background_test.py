"""Verify regenerated Android project rules using isolated fixtures."""

import tempfile
import unittest
from pathlib import Path

from patch_android_background import (
    R8_BEGIN,
    R8_END,
    patch_background_rules,
    patch_source_sets,
    patch_work_manager_dependency,
)


class BackgroundPatchTests(unittest.TestCase):
    def test_existing_rules_survive_and_patch_is_repeatable(self):
        with tempfile.TemporaryDirectory() as root:
            rules = Path(root) / "proguard-rules.pro"
            original = "# Generated\n-keep class example.Existing { *; }\n"
            rules.write_text(original, encoding="utf-8")
            self.assertTrue(patch_background_rules(rules))
            self.assertFalse(patch_background_rules(rules))
            updated = rules.read_text(encoding="utf-8")
            self.assertTrue(updated.startswith(original))
            self.assertEqual(updated.count(R8_BEGIN), 1)
            self.assertEqual(updated.count(R8_END), 1)
            for name in ("HbutBackgroundPlugin", "GradesCheckWorker", "BusinessChecksWorker"):
                self.assertIn("com.hbut.mini.background." + name, updated)
            self.assertIn("android.webkit.JavascriptInterface", updated)

    def test_absent_file_retains_tauri_defaults_and_malformed_marker_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "proguard-rules.pro"
            self.assertTrue(patch_background_rules(path))
            self.assertIn("app.tauri.", path.read_text(encoding="utf-8"))
            path.write_text(R8_BEGIN, encoding="utf-8")
            with self.assertRaises(ValueError):
                patch_background_rules(path)
            self.assertEqual(path.read_text(encoding="utf-8"), R8_BEGIN)

    def test_gradle_variants_only_add_each_block_once(self):
        for kts in (True, False):
            with self.subTest(kts=kts):
                initial = "android {\n}\ndependencies {\n}\n"
                linked, new = patch_source_sets(initial, kts)
                self.assertTrue(new)
                complete, new = patch_work_manager_dependency(linked, kts)
                self.assertTrue(new)
                self.assertEqual(patch_source_sets(complete, kts), (complete, False))
                self.assertEqual(patch_work_manager_dependency(complete, kts), (complete, False))


if __name__ == "__main__":
    unittest.main()
