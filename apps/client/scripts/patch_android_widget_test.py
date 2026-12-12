import unittest

from patch_android_widget import patch_activity_context

BASE = """class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
  }
}
"""


class ApplicationContextTests(unittest.TestCase):
    def test_attach_once_before_host_restoration(self):
        patched = patch_activity_context(BASE)
        self.assertEqual(patch_activity_context(patched), patched)
        self.assertLess(patched.index("System.loadLibrary"), patched.index("initNdkContext(this)"))
        self.assertLess(patched.index("initNdkContext(this)"), patched.index("super.onCreate"))

    def test_existing_late_hook_moves_before_super(self):
        late = BASE.replace("  override", "  private external fun initNdkContext(activity: android.app.Activity)\n  override")
        late = late.replace("super.onCreate(savedInstanceState)", """super.onCreate(savedInstanceState)

    // #1029：TauriActivity 完成 attach 后注入 JNI 上下文；
    // 失败只让 Widget 桥返回可诊断错误，不影响 App 启动。
    initNdkContext(this)""")
        updated = patch_activity_context(late)
        self.assertEqual(updated.count("initNdkContext(this)"), 1)
        self.assertLess(updated.index("initNdkContext(this)"), updated.index("super.onCreate"))

    def test_reject_incomplete_or_conflicting_setup(self):
        for text in [BASE.replace("super.", "other."), BASE + "initNdkContext(this)", BASE + "// Mini-HBUT application context"]:
            with self.subTest(text=text), self.assertRaises(ValueError):
                patch_activity_context(text)


if __name__ == "__main__":
    unittest.main()
