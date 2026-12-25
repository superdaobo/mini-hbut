"""将独立 MCP 发布文件打包，禁止递归包含本地配置、开发依赖及测试产物。"""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def package() -> Path:
    root = Path(__file__).resolve().parent
    dist = root / "dist"
    files = (
        dist / "mini-hbut-mcp.mjs",
        dist / "THIRD-PARTY-NOTICES.txt",
        root / "README.md",
        root.parent.parent / "LICENSE",
    )
    if not all(path.is_file() and not path.is_symlink() for path in files):
        raise SystemExit("缺少必要文件，请先完成 npm run build")
    archive = dist / "Mini-HBUT-MCP.zip"
    with ZipFile(archive, "w") as output:
        for path in files:
            entry = ZipInfo(path.name)
            entry.external_attr = 0o100644 << 16
            output.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED)
    with ZipFile(archive) as check:
        if check.testzip() or check.namelist() != [path.name for path in files]:
            raise SystemExit("MCP 压缩包验证失败")
    return archive


if __name__ == "__main__":
    print(package())
