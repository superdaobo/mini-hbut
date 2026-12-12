"""Assemble the offline, unsigned storage probe. No signing, device or network access."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[2] / "src-tauri"
TEST = ROOT / "mobile/storage-test"
JAVA = ROOT / "mobile/java/com/hbut/mini/storage/AndroidVault.java"


def run(*args):
    subprocess.run([str(arg) for arg in args], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="New output APK file")
    parser.add_argument("--lib", type=Path, help="Explicit path to the arm64 example .so")
    parser.add_argument("--annotations", type=Path, help="AndroidX annotation-jvm jar")
    parser.add_argument("--api", default="35")
    parser.add_argument("--build-tools", default="36.0.0")
    parser.add_argument("--compile-only", action="store_true", help="Validate Java and resources only")
    args = parser.parse_args()
    target = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target"))
    library = args.lib or target / "aarch64-linux-android/release/examples/libandroid_storage_probe.so"
    if not args.compile_only and (args.out.exists() or not library.is_file()):
        parser.error("Select an unused output path and compile the arm64 probe example first")
    sdk = Path(os.environ["ANDROID_HOME"])
    tools = sdk / "build-tools" / args.build_tools
    platform = sdk / "platforms" / f"android-{args.api}" / "android.jar"
    cache = Path(os.environ.get("GRADLE_USER_HOME", Path.home() / ".gradle"))
    annotations = args.annotations or next(
        (cache / "caches/modules-2/files-2.1/androidx.annotation/annotation-jvm")
        .glob("*/*/annotation-jvm-[0-9]*.jar"), None
    )
    if not annotations:
        parser.error("Use --annotations to specify an AndroidX annotation-jvm jar")
    classpath = [platform, annotations]
    # AndroidX Keep also carries Kotlin annotation metadata.
    stdlib = sorted((cache / "caches/modules-2/files-2.1/org.jetbrains.kotlin/kotlin-stdlib")
                    .glob("*/*/kotlin-stdlib-[0-9]*.jar"))
    if stdlib:
        classpath.append(stdlib[-1])
    windows = os.name == "nt"
    javac = Path(os.environ["JAVA_HOME"]) / "bin" / ("javac.exe" if windows else "javac")
    aapt = tools / ("aapt2.exe" if windows else "aapt2")
    d8 = tools / ("d8.bat" if windows else "d8")
    align = tools / ("zipalign.exe" if windows else "zipalign")
    args.out.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=args.out.parent) as tmp:
        work = Path(tmp)
        classes = work / "classes"
        classes.mkdir()
        run(javac, "--release", "8", "-encoding", "UTF-8", "-proc:none",
            "-classpath", os.pathsep.join(map(str, classpath)),
            "-d", classes, JAVA, TEST / "VaultProbe.java")
        run(d8, "--min-api", "24", "--lib", platform, "--classpath", annotations,
            "--output", work, *classes.rglob("*.class"))
        raw = work / "probe.apk"
        run(aapt, "link", "-I", platform, "--manifest", TEST / "AndroidManifest.xml", "-o", raw)
        if not args.compile_only:
            with ZipFile(raw, "a", compression=ZIP_DEFLATED) as package:
                package.write(work / "classes.dex", "classes.dex")
                package.write(library, "lib/arm64-v8a/libandroid_storage_probe.so")
            run(align, "-p", "4", raw, args.out)


if __name__ == "__main__":
    main()
