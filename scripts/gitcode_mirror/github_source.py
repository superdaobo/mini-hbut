"""只读 GitHub CLI：解析提交、查正式 Release 并核验逐个安装包。"""

import hashlib
import json
import os
import re
import subprocess
from pathlib import Path

from mirror_common import DIGEST, HTTPFailure, MirrorError, SHA, TAG, retry, slug, stable_tag


def gh(args, *, operation="GitHub 元数据查询", timeout=60):
    def call():
        # gh 只需 GitHub 凭证；不把 GitCode 写凭证交给子进程。
        env = {k: v for k, v in os.environ.items() if k != "GITCODE_TOKEN"}
        env["GH_PROMPT_DISABLED"] = "1"
        try:
            result = subprocess.run(["gh", *args], capture_output=True, check=False, env=env,
                                    encoding="utf-8", errors="replace", timeout=timeout)
        except subprocess.TimeoutExpired:
            raise HTTPFailure(operation) from None
        except OSError:
            raise MirrorError("无法执行 GitHub CLI (gh)，请检查安装。") from None
        if result.returncode:
            # 外部错误正文可能带签名链接，不直接转入日志。
            status = re.search(r"\bHTTP(?:/\S+)?\s+(\d{3})\b", result.stderr, re.I)
            if status:
                raise HTTPFailure(operation, int(status[1]))
            if re.search(r"timeout|timed out|connection|network|temporary|reset by peer|unexpected EOF",
                         result.stderr, re.I):
                raise HTTPFailure(operation)
            raise MirrorError(f"{operation}失败（gh 退出码 {result.returncode}）。")
        return result.stdout
    return retry(call)


def api(path, *, pages=False):
    output = gh(["api", *(["--paginate", "--slurp"] if pages else []), path])
    try:
        return json.loads(output)
    except (TypeError, ValueError):
        raise MirrorError("GitHub API 没有返回有效 JSON。") from None


def repo_name(repo):
    parts = repo.split("/")
    if len(parts) != 2:
        raise MirrorError("GitHub 仓库必须为 owner/repo。")
    return "/".join(slug(part) for part in parts)


def resolve_tag(repo, sha):
    if not isinstance(sha, str) or not SHA.fullmatch(sha):
        raise MirrorError("触发工作流的 commit SHA 无效。")
    # Tags 列表的 commit.sha 已解引用 annotated tag；不能比较 git/ref 的 tag 对象 SHA。
    pages = api(f"repos/{repo}/tags?per_page=100", pages=True)
    if not isinstance(pages, list) or not all(isinstance(page, list) for page in pages):
        raise MirrorError("GitHub tags 分页结果不完整。")
    matches = {tag["name"] for page in pages for tag in page if TAG.fullmatch(tag.get("name", ""))
               and tag.get("commit", {}).get("sha", "").lower() == sha.lower()}
    return matches.pop() if len(matches) == 1 else None


def release(repo, tag, *, optional=False):
    try:
        value = api(f"repos/{repo}/releases/tags/{stable_tag(tag)}")
    except HTTPFailure as err:
        if optional and err.status == 404:
            return None
        raise
    if value.get("tag_name") != tag or value.get("draft") is not False or value.get("prerelease") is not False:
        if optional:
            return None
        raise MirrorError("找不到指定标签的已公开正式 GitHub Release。")
    if not isinstance(value.get("assets"), list):
        raise MirrorError("GitHub Release 缺少附件清单。")
    return value


def installers(assets, include_mcp=False):
    selected = []
    seen = set()
    for asset in assets:
        name = asset.get("name", "")
        if asset.get("state") != "uploaded" or not isinstance(name, str):
            continue
        if not (name.lower().endswith((".apk", ".exe", ".msi", ".dmg", ".ipa", ".appimage")) or
                (include_mcp and name == "Mini-HBUT-MCP.tar.gz")):
            continue
        # gh --pattern 接收 glob，而不是字面量；拒绝 glob、路径与 Windows 特殊名称。
        if (re.search(r'[\x00-\x1f\x7f/\\:*?"<>|\[\]{}]', name) or name.startswith(("-", "."))
                or name.endswith((" ", ".")) or re.match(r"(?i)^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])\.", name)):
            raise MirrorError("Release 包含不安全的安装包文件名。")
        if name.casefold() in seen:
            raise MirrorError("GitHub 安装包同名或仅大小写不同。")
        seen.add(name.casefold())
        digest = str(asset.get("digest") or "")
        if not digest.startswith("sha256:") or not DIGEST.fullmatch(digest):
            raise MirrorError(f"{name} 缺少可核验的 GitHub SHA-256。")
        if type(asset.get("size")) is not int or asset["size"] <= 0:
            raise MirrorError(f"{name} 的 GitHub 附件大小无效。")
        selected.append(asset)
    return selected


def download(repo, tag, asset, directory):
    name = asset["name"]
    gh(["release", "download", tag, "--repo", repo, "--pattern", name, "--dir", str(directory),
        "--clobber"], operation="GitHub 安装包下载", timeout=600)
    path = Path(directory) / name
    checksum = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(block)
    if path.stat().st_size != asset["size"] or checksum.hexdigest() != asset["digest"][7:].lower():
        raise MirrorError(f"{name} 下载大小或 SHA-256 与 GitHub 不一致，已停止。")
    return path
