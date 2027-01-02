"""GitCode 镜像：认证 API、签名对象上传和匿名下载使用三套独立请求。"""

import http.client
import json
import re
import urllib.error
import urllib.request
from urllib.parse import parse_qsl, quote, urlencode, urlsplit

from mirror_common import DIGEST, HTTPFailure, MirrorError, redact, retry, secret_variants, slug, stable_tag


UA = "Mini-HBUT-Mirror-Bot/1.0"
TIMEOUT = 30
# 单个对象仍允许四次尝试，避免一次上传卡住就耗尽 45 分钟的作业预算。
PUT_TIMEOUT = 180
# 短暂断线仍可重试三次，长时间无响应则给后续文件留出时间。
PUT_RETRY_WINDOW = 240


def https_url(value):
    if not isinstance(value, str):
        raise MirrorError("服务端没有返回安全的 HTTPS 地址。")
    try:
        parts = urlsplit(value)
        # urllib 在真正发请求时才会解析端口，提前把坏地址归为单包错误。
        _ = parts.port
    except ValueError:
        raise MirrorError("服务端返回的 HTTPS 地址格式无效。") from None
    if parts.scheme != "https" or not parts.hostname or parts.username is not None or parts.password is not None:
        raise MirrorError("只允许没有内嵌凭证的 HTTPS 地址。")
    return value


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # 只有公开下载可跟随重定向；凭证、签名查询参数、PUT 数据不得跟到其他服务。
        if not getattr(req, "public_mirror_probe", False):
            raise MirrorError("已拒绝认证 API 或签名上传地址的重定向。")
        out = urllib.request.Request(https_url(newurl), method=req.get_method(),
                                     headers={"User-Agent": UA})
        if req.get_header("Range"):
            out.add_header("Range", req.get_header("Range"))
        out.public_mirror_probe = True
        return out


def configure_http():
    opener = urllib.request.build_opener(SafeRedirect())
    opener.addheaders = []  # 签名 PUT 不额外加默认 User-Agent 或 API 认证头。
    urllib.request.install_opener(opener)


def fetch(req, stage, mode="json", timeout=TIMEOUT):
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            status = response.status
            if not 200 <= status < 300:
                raise HTTPFailure(stage, status, response.headers.get("Retry-After"))
            if mode == "probe":
                return status, response.headers.get("Content-Type", "").lower()
            if mode == "empty":
                return None
            value = json.load(response)
            if not isinstance(value, dict):
                raise MirrorError(f"{stage}：响应结构不符。")
            return value
    except urllib.error.HTTPError as err:
        try:
            raise HTTPFailure(stage, err.code, err.headers.get("Retry-After") if err.headers else None) from None
        finally:
            err.close()
    except (urllib.error.URLError, OSError, http.client.HTTPException):
        raise HTTPFailure(stage) from None
    except (ValueError, UnicodeError):
        raise MirrorError(f"{stage}：响应不是有效 JSON。") from None


def existing(release, asset):
    if release is None:
        return False
    assets = release.get("assets")
    if not isinstance(assets, list) or not all(isinstance(item, dict) for item in assets):
        raise MirrorError("GitCode 未返回完整附件清单；拒绝盲传。")
    name = asset["name"]
    matches = [x for x in assets if x.get("type") == "attach" and x.get("name") == name]
    if not matches:
        return False
    if len(matches) != 1 or type(matches[0].get("size")) is not int or matches[0]["size"] != asset["size"]:
        raise MirrorError(f"{name} 同名附件大小不符或重复；不会覆盖或删除。")
    remote_digest = matches[0].get("digest")
    if remote_digest:
        digest = DIGEST.fullmatch(str(remote_digest))
        if not digest or digest[1].lower() != asset["digest"][7:].lower():
            raise MirrorError(f"{name} 同名附件 SHA-256 不一致；不会覆盖或删除。")
    return True


class Target:
    def __init__(self, owner, repo, tag, token):
        route = f"{slug(owner)}/{slug(repo)}"
        self.tag = stable_tag(tag)
        self.token = token
        self.base = f"https://api.gitcode.com/api/v5/repos/{route}/releases"
        self.public = f"https://gitcode.com/{route}/releases/download/{tag}/"

    def request(self, suffix, label, payload=None):
        req = urllib.request.Request(self.base + suffix, method="GET" if payload is None else "POST",
                                     headers={"User-Agent": UA, "Accept": "application/json"})
        req.add_unredirected_header("PRIVATE-TOKEN", self.token)
        req.add_unredirected_header("Authorization", f"Bearer {self.token}")
        if payload is not None:
            req.add_header("Content-Type", "application/json")
            req.data = json.dumps(payload, ensure_ascii=False).encode()
        return fetch(req, label, mode="json" if payload is None else "empty")

    def lookup(self):
        try:
            result = self.request("/tags/" + self.tag, "GitCode 查询 Release")
        except HTTPFailure as err:
            if err.status == 404:
                return None
            raise
        if result.get("tag_name") != self.tag or not isinstance(result.get("assets"), list):
            raise MirrorError("GitCode 返回的 Release 不匹配或无附件清单。")
        return result

    def ensure_release(self, source, gh_repo):
        def attempt():
            if self.lookup() is not None:
                return
            link = f"https://github.com/{gh_repo}/releases/tag/{self.tag}"
            body = f"本 Release 由 GitHub Actions 自动从 {gh_repo} 同步，仅分发安装包，不含业务源代码快照。\n\n"
            payload = {"tag_name": self.tag, "name": f"Mini-HBUT {self.tag[1:]}",
                       "body": redact(f"{body}原版 Release：{link}\n\n{source.get('body') or ''}"),
                       "target_commitish": "main", "release_status": "latest"}
            try:
                self.request("", "GitCode 创建 Release", payload)
            except HTTPFailure as err:
                if err.status in (409, 422) and self.lookup() is not None:
                    return
                raise
        try:
            retry(attempt)
        except HTTPFailure as err:
            if not err.retryable or retry(self.lookup) is None:
                raise

    def send(self, asset, path):
        def attempt():
            # 上传回包丢失时，先查 attach，确认没有回调成功再取全新的 PUT 签名。
            release = self.lookup()
            if release is None:
                raise MirrorError("目标 Release 不可见；拒绝上传孤立附件。")
            if existing(release, asset):
                return "已存在，内容指标一致"
            query = urlencode({"access_token": self.token, "file_name": asset["name"]})
            spec = self.request(f"/{self.tag}/upload_url?{query}", "GitCode 获取上传地址")
            url = https_url(spec.get("url"))
            secrets = secret_variants()
            keys = {key.lower() for key, _ in parse_qsl(urlsplit(url).query)}
            if any(secret in url for secret in secrets) or keys & {"access_token", "private-token", "authorization", "cookie"}:
                raise MirrorError("签名上传地址含 API 凭证，拒绝转发。")
            headers = spec.get("headers")
            if not isinstance(headers, dict):
                raise MirrorError("签名上传返回的 headers 无效。")
            lowered = set()
            for name, value in headers.items():
                if (not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9-]+", name)
                        or not isinstance(value, str) or "\r" in value or "\n" in value
                        or name.lower() in lowered | {"authorization", "private-token", "cookie",
                                                     "proxy-authorization", "host", "transfer-encoding"}
                        or any(secret in value for secret in secrets)):
                    raise MirrorError("拒绝使用冲突或含凭证的签名上传头。")
                lowered.add(name.lower())
            if "content-type" not in lowered:
                raise MirrorError("签名上传缺少 Content-Type，拒绝猜测。")
            req = urllib.request.Request(url, method="PUT", data=path.read_bytes(), headers=headers)
            fetch(req, "对象存储 PUT", mode="empty", timeout=PUT_TIMEOUT)
            return "已上传"

        try:
            return retry(attempt, retry_window=PUT_RETRY_WINDOW)
        except HTTPFailure as err:
            # 最后一次 PUT 也可能实际成功；只读核实，绝不发第五次 PUT。
            if err.retryable and existing(retry(self.lookup), asset):
                return "服务器已登记（已核实）"
            raise

    def verify_public(self, name):
        url = self.public + quote(name, safe="")

        def probe(method):
            req = urllib.request.Request(url, method=method, headers={"User-Agent": UA})
            req.public_mirror_probe = True
            if method == "GET":
                req.add_header("Range", "bytes=0-0")
            return fetch(req, "匿名下载复核", mode="probe")

        def attempt():
            try:
                status, mime = probe("HEAD")
            except HTTPFailure as err:
                if err.status not in (405, 501):
                    raise
                status, mime = probe("GET")
            if status not in (200, 206) or not mime or "text/html" in mime or "xhtml" in mime:
                raise MirrorError("匿名下载未返回安装包（可能跳转到登录页面）。")
        retry(attempt)
