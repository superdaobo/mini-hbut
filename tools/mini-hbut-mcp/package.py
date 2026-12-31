"""将独立 MCP 发布文件打包，禁止递归包含本地配置、开发依赖及测试产物。"""
import gzip
import tarfile
from io import BytesIO
from pathlib import Path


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
    # 已安装的旧版 macOS 更新器会误选任意 ZIP。所有文件置于独立目录，避免覆盖同名文档。
    archive = dist / "Mini-HBUT-MCP.tar.gz"
    payloads = {f"Mini-HBUT-MCP/{path.name}": path.read_bytes() for path in files}
    with gzip.GzipFile(archive, "wb", mtime=0) as stream:
        with tarfile.open(fileobj=stream, mode="w") as output:
            for name, data in payloads.items():
                entry = tarfile.TarInfo(name)
                entry.size = len(data)
                output.addfile(entry, BytesIO(data))
    with tarfile.open(archive, "r:gz") as check:
        if check.getnames() != list(payloads) or any(
            not entry.isfile() or check.extractfile(entry).read() != payloads[entry.name]
            for entry in check.getmembers()
        ):
            raise SystemExit("MCP 压缩包验证失败")
    return archive


if __name__ == "__main__":
    print(package())
