"""Check the generated app can be patched twice without duplicating provider declarations."""
import unittest
import xml.etree.ElementTree as ET

from patch_android_native import (
    APP, BROWSER, CONTAINER_KEEP_BEGIN, CONTAINER_KEEP_END, KOTLIN, JAVA, MARKER, OLD_MARKER, SERVICE,
    patch_gradle, patch_manifest, patch_proguard_rules,
)

ANDROID = "http://schemas.android.com/apk/res/android"


class AppCenterBrowserTests(unittest.TestCase):
    def test_adds_only_one_query_and_preserves_others(self):
        package = '<package android:name="test.existing" />'
        for queries in ["", "<queries/>", f"<queries>{package}</queries>"]:
            with self.subTest(queries=queries):
                source = f'<manifest xmlns:android="{ANDROID}">{queries}<application /></manifest>'
                result = patch_manifest(source)
                self.assertEqual(patch_manifest(result), result)
                tree = ET.fromstring(result)
                self.assertEqual(len(tree.findall("./queries")), 1)
                self.assertEqual(len(tree.findall("./queries/intent/action")), 1)
                self.assertEqual(tree.find("./queries/intent/action").get(f"{{{ANDROID}}}name"), SERVICE)
                if package in source:
                    self.assertIn(package, result)

    def test_gradle_source_is_reusable_and_kept_for_jni(self):
        original = "android { }\n"
        patched = patch_gradle(original)
        self.assertEqual(patch_gradle(patched), patched)
        self.assertEqual(patched.count(BROWSER), 1)
        self.assertIn(KOTLIN, patched)
        self.assertIn(JAVA, patched)
        prior = patched.replace(MARKER, OLD_MARKER).replace("        " + JAVA + "\n", "")
        self.assertEqual(patch_gradle(prior), patched)
        vault = APP.parents[2] / "mobile/java/com/hbut/mini/storage/AndroidVault.java"
        self.assertRegex(vault.read_text(encoding="utf-8"), r"@Keep\s+public final class AndroidVault")
        source = APP.parents[2] / "mobile/android/ApprovedBrowser.kt"
        kotlin = source.read_text(encoding="utf-8")
        self.assertRegex(kotlin, r"@Keep\s+object ApprovedBrowser")
        self.assertRegex(kotlin, r"@JvmStatic\s+fun launch\(")
        container = APP.parents[2] / "mobile/android/PlaygroundNativeContainer.kt"
        kt = container.read_text(encoding="utf-8")
        self.assertRegex(kt, r"@Keep\s+object PlaygroundNativeContainer")
        self.assertIn("external fun nativeOnEvent(action: String, detail: String)", kt)
        self.assertNotIn("addJavascriptInterface(", kt)
        rules = patch_proguard_rules("# Generated\n")
        self.assertIn("PlaygroundNativeContainer", rules)
        self.assertNotIn("external ", rules)
        self.assertIn("-keep class com.hbut.mini.appcenter.PlaygroundNativeContainer {\n    *;\n}", rules)
        self.assertEqual(patch_proguard_rules(rules), rules)
        self.assertEqual(rules.count(CONTAINER_KEEP_BEGIN), 1)

    def test_sdk_jni_entry_points_survive_rule_generation_and_upgrade(self):
        sdk = (APP.parents[2] / "mobile/android/SdkContainer.kt").read_text(encoding="utf-8")
        self.assertRegex(sdk, r"@Keep\s+object SdkContainer")
        self.assertRegex(sdk, r"@JvmStatic\s+fun dispatch\(")
        self.assertRegex(sdk, r"@JvmStatic\s+private external fun nativeEvent\(")
        self.assertNotIn("addJavascriptInterface(", sdk)
        old = "-keep class com.hbut.mini.appcenter.PlaygroundNativeContainer {\n    *;\n}"
        keep = "-keep class com.hbut.mini.appcenter.SdkContainer {\n    *;\n}"
        prior = f"# before\n{CONTAINER_KEEP_BEGIN}\n{old}\n{CONTAINER_KEEP_END}\n# after\n"
        for original in ("", prior):
            with self.subTest(original=original):
                rules = patch_proguard_rules(original)
                self.assertEqual(rules.count(old), 1)
                self.assertEqual(rules.count(keep), 1)
                self.assertEqual(patch_proguard_rules(rules), rules)
                if original:
                    self.assertTrue(rules.startswith("# before\n"))
                    self.assertTrue(rules.endswith("# after\n"))

    def test_incomplete_projects_do_not_claim_success(self):
        with self.assertRaises(ValueError):
            patch_gradle(MARKER)
        with self.assertRaises(ValueError):
            patch_manifest("<manifest/>")


if __name__ == "__main__":
    unittest.main()
