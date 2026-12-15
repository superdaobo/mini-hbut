"""Include native Android sources in the generated Tauri app and expose Custom Tabs providers."""

from pathlib import Path
import re
import xml.etree.ElementTree as ET

APP = Path(__file__).resolve().parents[1] / "src-tauri/gen/android/app"
SERVICE = "android.support.customtabs.action.CustomTabsService"
BROWSER = "androidx.browser:browser:1.9.0"
MARKER = "// mini-hbut native services (#1455, #1456)"
OLD_MARKER = "// mini-hbut app center browser (#1455)"
KOTLIN = 'kotlin.srcDir("../../../mobile/android")'
JAVA = 'java.srcDir("../../../mobile/java")'


def patch_gradle(source: str) -> str:
    if OLD_MARKER in source:
        source = source.replace(OLD_MARKER, MARKER).replace(KOTLIN, KOTLIN + "\n        " + JAVA, 1)
    if MARKER in source:
        if not all(item in source for item in [BROWSER, KOTLIN, JAVA]):
            raise ValueError("Incomplete native services configuration, regenerate the Android project")
        return source
    return source.rstrip() + f"""

{MARKER}
android {{
    sourceSets.getByName("main") {{
        {KOTLIN}
        {JAVA}
    }}
}}
dependencies {{
    implementation("{BROWSER}")
}}
"""


def patch_manifest(source: str) -> str:
    root = ET.fromstring(source)
    name = "{http://schemas.android.com/apk/res/android}name"
    if any(action.get(name) == SERVICE for action in root.findall("./queries/intent/action")):
        return source
    intent = f'<intent><action android:name="{SERVICE}" /></intent>'
    closing = re.search(r"</queries\s*>", source)
    empty = re.search(r"<queries\s*/>", source)
    if empty:
        result = source[:empty.start()] + "<queries>" + intent + "</queries>" + source[empty.end():]
    elif closing:
        result = source[:closing.start()] + "    " + intent + "\n    " + source[closing.start():]
    else:
        application = re.search(r"<application\b", source)
        if not application:
            raise ValueError("Missing Android application")
        block = f"<queries>\n        {intent}\n    </queries>\n    "
        result = source[:application.start()] + block + source[application.start():]
    if not any(action.get(name) == SERVICE for action in ET.fromstring(result).findall("./queries/intent/action")):
        raise ValueError("Unable to declare the Custom Tabs provider query")
    return result


def main() -> None:
    gradle = next((APP / name for name in ("build.gradle.kts", "build.gradle") if (APP / name).is_file()), None)
    if not gradle:
        raise SystemExit("Run tauri android init first")
    manifest = APP / "src/main/AndroidManifest.xml"
    patches = [(gradle, patch_gradle), (manifest, patch_manifest)]
    updated_files = [(path, patch(path.read_text(encoding="utf-8"))) for path, patch in patches]
    for path, updated in updated_files:
        original = path.read_text(encoding="utf-8")
        if updated != original:
            path.write_text(updated, encoding="utf-8")
            print(f"Configured native Android services to {path.name}")


if __name__ == "__main__":
    main()
