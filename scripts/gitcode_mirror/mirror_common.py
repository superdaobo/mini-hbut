"""镜像通用约束、错误分类与脱敏输出，均不依赖第三方包。"""

import contextlib
import datetime as dt
import email.utils
import html
import os
import random
import re
import time
from pathlib import Path
from urllib.parse import quote, quote_plus


class MirrorError(Exception):
    pass


class HTTPFailure(MirrorError):
    def __init__(self, stage, status=None, retry_after=None):
        self.status = status
        self.retry_after = retry_after
        self.retryable = status is None or status == 429 or 500 <= status <= 599
        # 不保存 URL、响应正文、请求头或异常字符串：它们可能含临时签名。
        super().__init__(f"{stage}：{f'HTTP {status}' if status else '网络连接失败'}")


def secret_variants():
    items = set()
    for key in ("GITCODE_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"):
        secret = os.environ.get(key)
        if secret:
            items.update((secret, quote(secret, safe=""), quote_plus(secret)))
    return sorted(items, key=len, reverse=True)


def redact(value):
    text = str(value)
    for item in secret_variants():
        text = text.replace(item, "***")
    text = re.sub(r"(?i)https?://[^\s<>]*[?&](?:signature|x-(?:amz|obs)-signature)=[^\s<>]*",
                  "[签名地址已隐藏]", text)
    text = re.sub(r"(?i)([?&](?:access_token|auth_key)=)[^&#\s<>]+", r"\1***", text)
    return re.sub(r"(?i)(https?://)[^/@\s]+:[^/@\s]+@", r"\1***@", text)


class Report:
    def __init__(self):
        self.notes = []
        self.rows = {}

    def note(self, text):
        safe = redact(text)
        self.notes.append(safe)
        print(safe, flush=True)

    def file(self, name, status):
        self.rows[name] = status

    def finish(self):
        def cell(text):
            return html.escape(redact(text)).replace("|", "&#124;").replace("\n", " ")

        lines = ["## GitCode 安装包镜像", "", *self.notes]
        if self.rows:
            lines += ["", "| 安装包 | 结果 |", "|---|---|"]
            lines += [f"| {cell(k)} | {cell(v)} |" for k, v in self.rows.items()]
            for k, v in self.rows.items():
                print(redact(f"  {k}: {v}"))
        path = os.environ.get("GITHUB_STEP_SUMMARY")
        if path:
            # 不重置其他步骤已有的说明。
            with Path(path).open("a", encoding="utf-8") as stream:
                stream.write(redact("\n".join(lines)) + "\n")


TAG = re.compile(r"v[0-9]+\.[0-9]+\.[0-9]+", re.ASCII)
SHA = re.compile(r"[0-9a-fA-F]{40}")
DIGEST = re.compile(r"(?:sha256:)?([0-9a-f]{64})", re.IGNORECASE)
SLUG = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._-]*")


def stable_tag(tag):
    if not isinstance(tag, str) or not TAG.fullmatch(tag):
        raise MirrorError("拒绝同步：tag 必须严格匹配 vX.Y.Z。")
    return tag


def slug(value):
    if not isinstance(value, str) or not SLUG.fullmatch(value):
        raise MirrorError("仓库或组织路径无效。")
    return value


def seconds_after(value):
    if not value:
        return 0
    with contextlib.suppress(ValueError):
        return max(0, int(value))
    with contextlib.suppress(ValueError, TypeError, OverflowError):
        return max(0, email.utils.parsedate_to_datetime(value).timestamp() - dt.datetime.now().timestamp())
    return 0


def retry(operation, *, retry_window=None):
    # 首次加三次重试；写操作的 operation 必须先重新读取远端状态。
    deadline = time.monotonic() + retry_window if retry_window is not None else None
    for attempt in range(4):
        try:
            return operation()
        except HTTPFailure as err:
            if not err.retryable or attempt == 3:
                raise
            delay = (5, 15, 30)[attempt] + random.uniform(0, 1)
            delay = max(delay, seconds_after(err.retry_after))
            # 超出窗口时直接交给调用方回查结果，不提前重试或忽略 Retry-After。
            if deadline is not None and time.monotonic() + delay >= deadline:
                raise
            time.sleep(delay)
