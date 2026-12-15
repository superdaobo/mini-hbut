"""Apply the direct-distribution APK policy after Tauri generates the Android app."""

from pathlib import Path

from patch_android_background import BACKGROUND_KEEP_RULES, GRADLE_CANDIDATES


BEGIN = "// BEGIN mini-hbut direct APK (#1456)"
END = "// END mini-hbut direct APK (#1456)"


def patch_release(text: str, is_kts: bool) -> str:
    """Configure the generated DSL without rewriting its debug or plugin blocks."""
    if BEGIN in text or END in text:
        if text.count(BEGIN) != 1 or text.count(END) != 1 or text.index(BEGIN) > text.index(END):
            raise ValueError("Invalid direct APK block in generated app Gradle file")
        start = text.index(BEGIN)
        end = text.index(END) + len(END)
        text = text[:start] + text[end:].lstrip("\n")

    # A second android block is legal in both DSLs. Tauri already generates a
    # packaging block inside debug, which must not mask the app-level setting.
    minify, shrink = ("isMinifyEnabled", "isShrinkResources") if is_kts else ("minifyEnabled", "shrinkResources")
    rules = []
    if "proguard-android-optimize.txt" not in text:
        rules.append('getDefaultProguardFile("proguard-android-optimize.txt")')
    if "proguard-rules.pro" not in text and "**/*.pro" not in text:
        rules.append('"proguard-rules.pro"')
    extra = f"\n        proguardFiles({', '.join(rules)})" if rules else ""
    block = f"""{BEGIN}
android {{
    // APK only: store compressed libraries and let the installer extract them.
    packaging.jniLibs.useLegacyPackaging = true
    buildTypes.getByName("release") {{
        {minify} = true
        {shrink} = true{extra}
    }}
}}
{END}
"""
    return text.rstrip() + "\n\n" + block


def configure(path: Path) -> bool:
    proguard = path.parent / "proguard-rules.pro"
    if not proguard.is_file() or BACKGROUND_KEEP_RULES.strip() not in proguard.read_text(encoding="utf-8"):
        raise ValueError("Run patch_android_background.py before shrinking the APK (JNI and Worker rules missing)")
    original = path.read_text(encoding="utf-8")
    updated = patch_release(original, path.suffix == ".kts")
    if updated == original:
        return False
    path.write_text(updated, encoding="utf-8")
    return True


if __name__ == "__main__":
    gradle = next((p for p in GRADLE_CANDIDATES if p.is_file()), None)
    if not gradle:
        raise SystemExit("Run tauri android init before patching the app Gradle file")
    print(f"Direct APK configuration: {gradle} ({'updated' if configure(gradle) else 'unchanged'})")
