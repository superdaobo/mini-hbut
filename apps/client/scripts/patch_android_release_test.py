"""Check both supported generated Gradle layouts and the R8 prerequisite."""

import tempfile
import unittest
from pathlib import Path

from patch_android_background import patch_background_rules
from patch_android_release import BEGIN, configure, patch_release


class AndroidReleaseTest(unittest.TestCase):
    def test_debug_packaging_does_not_mask_direct_apk_settings(self):
        original = """android {
    buildTypes {
        getByName("debug") {
            isMinifyEnabled = false
            packaging { jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so") }
        }
        getByName("release") {
            proguardFiles(*fileTree(".") { include("**/*.pro") }
                .plus(getDefaultProguardFile("proguard-android-optimize.txt"))
                .toList().toTypedArray())
        }
    }
}
"""
        patched = patch_release(original, True)
        self.assertTrue(patched.startswith(original))
        self.assertIn("isMinifyEnabled = true", patched)
        self.assertIn("isShrinkResources = true", patched)
        self.assertIn("packaging.jniLibs.useLegacyPackaging = true", patched)
        self.assertEqual(patched.count("proguardFiles("), 1)
        self.assertEqual(patch_release(patched, True), patched)

    def test_groovy_and_missing_keep_rules(self):
        with tempfile.TemporaryDirectory() as folder:
            gradle = Path(folder) / "build.gradle"
            original = "android { buildTypes { release { } } }\n"
            gradle.write_text(original, encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "JNI"):
                configure(gradle)
            self.assertEqual(gradle.read_text(encoding="utf-8"), original)
            patch_background_rules(gradle.parent / "proguard-rules.pro")
            self.assertTrue(configure(gradle))
            self.assertFalse(configure(gradle))
            text = gradle.read_text(encoding="utf-8")
            self.assertIn("minifyEnabled = true", text)
            self.assertIn("shrinkResources = true", text)
            self.assertIn('"proguard-rules.pro"', text)
            self.assertIn("proguard-android-optimize.txt", text)

    def test_incomplete_previous_patch_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "Invalid"):
            patch_release(BEGIN, True)


if __name__ == "__main__":
    unittest.main()
