"""完全离线的两个托管端：未知命令/地址直接让测试失败。"""

import hashlib
import io
import json
import subprocess
import urllib.error
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit


TAG = "v1.5.1"
SHA = "a" * 40
BODY = b"offline installer\n"
DIGEST = "sha256:" + hashlib.sha256(BODY).hexdigest()
NAME = "Mini-HBUT Windows.exe"


def asset(name=NAME, **extra):
    return {"name": name, "state": "uploaded", "size": len(BODY), "digest": DIGEST, **extra}


def attach(name=NAME, **extra):
    return {"name": name, "type": "attach", "size": len(BODY), "digest": DIGEST[7:], **extra}


class Response(io.BytesIO):
    def __init__(self, body=None, status=200, mime="application/json"):
        super().__init__(json.dumps(body).encode() if body is not None else b"")
        self.status = status
        self.headers = {"Content-Type": mime}


def failure(code, headers=None):
    return urllib.error.HTTPError("https://redacted.invalid/", code, "", headers or {}, io.BytesIO())


class World:
    def __init__(self):
        self.source = {"tag_name": TAG, "draft": False, "prerelease": False, "body": "发布说明",
                       "assets": [asset()]}
        self.remote = None
        self.pages = [[{"name": TAG, "commit": {"sha": SHA}}]]
        self.contents = BODY
        self.downloaded = []
        self.req = []
        self.gh = []
        self.upload_error = None
        self.lookup_error = None
        self.gh_status = None
        self.mime = "application/octet-stream"
        self.head_code = None
        self.callback_timeout = False
        self.put_failures = 0
        self.lookup_at_put = []
        self.signature = {"Content-Type": "application/vnd.mini-hbut", "x-obs-acl": "private"}
        self.storage_url = "https://storage.example.invalid/fixture?Signature=opaque"
        self.last_name = None
        self.post_payloads = []

    def run(self, argv, **kwargs):
        self.gh.append(argv)
        assert "GITCODE_TOKEN" not in kwargs["env"]
        if argv[:2] == ["gh", "api"]:
            if argv[-1].endswith("/tags?per_page=100"):
                assert "--paginate" in argv and "--slurp" in argv
                data = self.pages
            else:
                assert argv[-1] == f"repos/superdaobo/mini-hbut/releases/tags/{TAG}"
                if self.gh_status:
                    return subprocess.CompletedProcess(argv, 1, "", f"gh: API (HTTP {self.gh_status})")
                data = self.source
            return subprocess.CompletedProcess(argv, 0, json.dumps(data), "")
        assert argv[:3] == ["gh", "release", "download"]
        assert argv[3] == TAG and "--clobber" in argv
        name = argv[argv.index("--pattern") + 1]
        self.downloaded.append(name)
        (Path(argv[argv.index("--dir") + 1]) / name).write_bytes(self.contents)
        return subprocess.CompletedProcess(argv, 0, "", "")

    def urlopen(self, req, timeout):
        self.req.append((req, timeout))
        url = urlsplit(req.full_url)
        method = req.get_method()
        if url.hostname == "api.gitcode.com":
            if url.path.endswith("/tags/" + TAG):
                if self.lookup_error:
                    raise failure(self.lookup_error)
                if self.remote is None:
                    raise failure(404)
                return Response(self.remote)
            if url.path.endswith("/releases") and method == "POST":
                self.post_payloads.append(json.loads(req.data))
                self.remote = {"tag_name": TAG, "assets": []}
                return Response({}, 201)
            if url.path.endswith("/upload_url") and method == "GET":
                if self.upload_error:
                    raise failure(self.upload_error)
                params = parse_qs(url.query)
                assert "access_token" in params
                self.last_name = params["file_name"][0]
                return Response({"url": self.storage_url,
                                 "headers": self.signature})
        elif url.hostname == "storage.example.invalid" and method == "PUT":
            self.lookup_at_put.append(sum("/tags/" in r.full_url for r, _ in self.req))
            if self.put_failures:
                self.put_failures -= 1
                raise failure(429, {"Retry-After": "35"})
            self.remote["assets"].append(attach(self.last_name))
            if self.callback_timeout:
                self.callback_timeout = False
                raise urllib.error.URLError("回包丢失")
            return Response(status=200)
        elif url.hostname == "gitcode.com" and method in ("HEAD", "GET"):
            assert unquote(url.path).startswith(f"/mini-hbut/releases/releases/download/{TAG}/")
            if self.head_code and method == "HEAD":
                raise failure(self.head_code)
            return Response(status=200 if method == "HEAD" else 206, mime=self.mime)
        raise AssertionError(f"未经 mock 授权的请求：{method} {url.hostname}")
