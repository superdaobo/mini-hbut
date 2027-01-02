"""门禁：python -m unittest discover -s scripts/gitcode_mirror -p 'test_*.py' -v"""

import contextlib
import io
import os
import tempfile
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

import github_source
import sync
from gitcode_target import SafeRedirect
from mirror_common import MirrorError, redact, stable_tag
from mirror_test_world import BODY, NAME, SHA, TAG, World, asset, attach


class MirrorTests(unittest.TestCase):
    def setUp(self):
        self.world = World()
        self.stack = contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        self.dir = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        self.summary = self.dir / "steps.md"
        self.stack.enter_context(mock.patch.dict(os.environ, {
            "GH_TOKEN": "fake-gh/only", "GITCODE_TOKEN": "fake-gc/only",
            "GITHUB_REPOSITORY": "superdaobo/mini-hbut", "GITHUB_STEP_SUMMARY": str(self.summary)
        }, clear=True))
        self.stack.enter_context(mock.patch("subprocess.run", side_effect=self.world.run))
        self.stack.enter_context(mock.patch("urllib.request.urlopen", side_effect=self.world.urlopen))
        self.sleep = self.stack.enter_context(mock.patch("time.sleep"))
        # 确认测试即使误绕过 urllib mock 也不能连网。
        self.stack.enter_context(mock.patch("socket.socket.connect", side_effect=AssertionError("禁止连网")))

    def invoke(self, *args):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            result = sync.main(list(args))
        self.output = output.getvalue()
        return result

    def methods(self):
        return [r.get_method() for r, _ in self.world.req]

    def remote(self, *assets):
        self.world.remote = {"tag_name": TAG, "assets": list(assets)}

    def test_tag_validation(self):
        self.assertEqual(stable_tag(TAG), TAG)
        for bad in ("dev-latest", "v1.5", "v1.5.1-rc1", "v1.5.1\n", "v１.5.1", "../../v1.5.1"):
            with self.subTest(tag=bad), self.assertRaises(MirrorError):
                stable_tag(bad)

    def test_annotated_tags_use_peeled_commit_and_all_pages(self):
        # raw ref 的 SHA 是 tag object；/tags 的 commit.sha 才是原工作流 SHA。
        self.world.pages = [[{"name": "dev-latest", "commit": {"sha": SHA}}],
                            [{"name": TAG, "object": {"sha": "b" * 40}, "commit": {"sha": SHA}}]]
        self.assertEqual(self.invoke("--from-workflow-run-sha", SHA), 0)
        self.assertIn(TAG, self.output)
        self.assertEqual(len(self.world.gh), 2)

    def test_ambiguous_or_missing_tag_skips_without_writes(self):
        for page in ([], [{"name": TAG, "commit": {"sha": SHA}}, {"name": "v1.5.2", "commit": {"sha": SHA}}]):
            self.world.pages = [page]
            self.assertEqual(self.invoke("--apply", "--from-workflow-run-sha", SHA), 0)
            self.assertIn("安全跳过", self.output)
        self.assertFalse(self.world.req)

    def test_deleted_release_skip_only_on_workflow_run(self):
        self.world.gh_status = 404
        self.assertEqual(self.invoke("--apply", "--from-workflow-run-sha", SHA), 0)
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
        self.world.gh_status = 403
        self.assertEqual(self.invoke("--apply", "--from-workflow-run-sha", SHA), 1)
        self.assertFalse(self.world.req)

    def test_skip_prerelease_draft_and_mismatched_release(self):
        for field, value in (("prerelease", True), ("draft", True), ("tag_name", "v1.0.0")):
            with mock.patch.dict(self.world.source, {field: value}):
                self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
                self.assertEqual(self.invoke("--apply", "--from-workflow-run-sha", SHA), 0)
        self.assertFalse(self.world.req)

    def test_installer_filter_and_optional_mcp(self):
        files = [asset("app" + ext) for ext in (".apk", ".EXE", ".msi", ".dmg", ".ipa", ".AppImage")]
        files.extend([asset("a.apk", state="new"), asset("src.zip"), asset("Mini-HBUT-MCP.tar.gz")])
        self.assertEqual(len(github_source.installers(files)), 6)
        self.assertEqual(len(github_source.installers(files, include_mcp=True)), 7)

    def test_reject_unsafe_globs_paths_and_missing_digest(self):
        for bad in (asset("app*.exe"), asset("../escape.exe"), asset("x[1].exe"), asset("C:foo.exe"),
                    asset("nul.exe"), asset(digest=None), asset(size=0)):
            with self.subTest(asset_name=bad["name"]), self.assertRaises(MirrorError):
                github_source.installers([bad])

    def test_missing_token_skip_and_summary_no_requests(self):
        del os.environ["GITCODE_TOKEN"]
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 0)
        self.assertIn("未配置 GITCODE_TOKEN", self.summary.read_text(encoding="utf-8"))
        self.assertEqual(self.invoke("--apply", "--tag", "dev-latest"), 1)
        self.assertFalse(self.world.gh or self.world.req)

    def test_explicit_and_implicit_dry_run_only_get(self):
        for mode in ((), ("--dry-run",)):
            self.assertEqual(self.invoke(*mode, "--tag", TAG), 0)
            self.assertNotIn("GITCODE_MIRROR_READY=", self.output)
        self.assertEqual(self.methods(), ["GET", "GET"])
        self.assertFalse(self.world.downloaded)
        self.assertTrue(all("/upload_url" not in req.full_url for req, _ in self.world.req))

    def test_positive_apply_and_signed_header_isolation(self):
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 0)
        self.assertIn("GITCODE_MIRROR_READY=" + TAG, self.output)
        payload = self.world.post_payloads[0]
        self.assertEqual(payload["target_commitish"], "main")
        self.assertEqual(payload["release_status"], "latest")
        self.assertIn("https://github.com/superdaobo/mini-hbut/releases/tag/" + TAG, payload["body"])
        self.assertTrue(payload["body"].endswith("发布说明"))
        self.assertEqual(self.world.downloaded, [NAME])
        for req, timeout in self.world.req:
            headers = {k.lower(): v for k, v in req.header_items()}
            if "api.gitcode.com" in req.full_url:
                self.assertIn("private-token", headers)
                self.assertIn("authorization", headers)
                self.assertTrue(headers["user-agent"].startswith("Mini-HBUT-Mirror-Bot/"))
            elif req.get_method() == "PUT":
                self.assertEqual(headers, {k.lower(): v for k, v in self.world.signature.items()})
                self.assertEqual(timeout, 180)
                self.assertEqual(req.data, BODY)
            else:
                self.assertEqual(req.get_method(), "HEAD")
                self.assertEqual(set(headers), {"user-agent"})
                self.assertNotIn("?", req.full_url)
        self.assertIn("匿名下载通过", self.summary.read_text(encoding="utf-8"))

    def test_source_placeholder_ignored_and_matching_attach_skipped(self):
        self.remote(attach(type="source", size=0))
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 0)
        self.assertEqual(self.methods().count("PUT"), 1)
        self.world.req.clear()
        self.world.downloaded.clear()
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 0)
        self.assertEqual(self.methods(), ["GET", "HEAD"])
        self.assertFalse(self.world.downloaded)

    def test_optional_remote_digest_missing_falls_back_to_equal_size(self):
        self.remote(attach(digest=""))
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 0)
        self.assertEqual(self.methods(), ["GET", "HEAD"])

    def test_mismatch_never_writes_even_earlier_new_asset(self):
        self.world.source["assets"] = [asset("new.ipa"), asset()]
        for item in (attach(size=1), attach(digest="b" * 64), attach(digest="unknown")):
            self.world.req.clear()
            self.remote(item)
            self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
            self.assertEqual(self.methods(), ["GET"])
            self.assertIn("不会覆盖", self.output)

    def test_download_digest_and_size_verified_before_put(self):
        self.world.contents = b"x" * len(BODY)
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
        self.assertEqual(self.methods(), ["GET"])
        self.assertIn("SHA-256", self.output)
        self.assertNotIn("GITCODE_MIRROR_READY=", self.output)

    def test_presigned_url_never_carries_api_credentials(self):
        self.remote()
        for query in ("?access_token=other", "?Signature=fake-gc%2Fonly", "?x=fake-gh%2Fonly"):
            self.world.req.clear()
            self.world.storage_url = "https://storage.example.invalid/file" + query
            self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
            self.assertNotIn("PUT", self.methods())
            self.assertNotIn("storage.example", self.output)

    def test_html_only_fails_affected_file_and_marks_each_row(self):
        self.remote(attach(), attach("phone.ipa"))
        self.world.source["assets"].append(asset("phone.ipa"))
        self.world.mime = "text/html"
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
        self.assertEqual(self.methods().count("HEAD"), 2)
        self.assertEqual(self.summary.read_text(encoding="utf-8").count("匿名下载失败"), 2)

    def test_401_403_lookup_never_creates_and_upload_url_never_puts(self):
        for code in (401, 403):
            self.world.req.clear()
            self.world.lookup_error = code
            self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
            self.assertEqual(self.methods(), ["GET"])
            self.world.lookup_error = None
            self.remote()
            self.world.upload_error = code
            self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
            self.assertNotIn("PUT", self.methods())
            self.assertIn(f"HTTP {code}", self.output)
        self.assertFalse(self.sleep.called)

    def test_retries_obey_retry_after_and_recheck_assets(self):
        self.remote()
        self.world.put_failures = 2
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 0)
        self.assertEqual(self.methods().count("PUT"), 3)
        checks = self.world.lookup_at_put
        self.assertTrue(checks[0] < checks[1] < checks[2])
        self.assertEqual([c.args[0] for c in self.sleep.call_args_list], [35, 35])

    def test_retry_budget_and_ambiguous_success(self):
        self.remote()
        self.world.put_failures = 6
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
        self.assertEqual(self.methods().count("PUT"), 4)
        self.world.req.clear()
        self.world.put_failures = 0
        self.world.callback_timeout = True
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 0)
        self.assertEqual(self.methods().count("PUT"), 1)
        self.assertIn("GITCODE_MIRROR_READY", self.output)

    def test_exhausted_upload_continues_and_rerun_only_repairs_missing(self):
        self.world.source["assets"].append(asset("phone.apk"))
        self.world.put_failures = 4
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
        self.assertEqual(self.methods().count("PUT"), 5)
        self.assertEqual([a["name"] for a in self.world.remote["assets"]], ["phone.apk"])
        self.assertEqual(self.methods().count("HEAD"), 1)
        self.assertIn("phone.apk: 已上传；匿名下载通过", self.output)
        self.assertNotIn("GITCODE_MIRROR_READY=", self.output)

        self.world.req.clear()
        self.world.downloaded.clear()
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 0)
        self.assertEqual(self.world.downloaded, [NAME])
        self.assertEqual(self.methods().count("HEAD"), 2)
        self.assertEqual(len(self.world.post_payloads), 1)
        self.assertIn("GITCODE_MIRROR_READY=" + TAG, self.output)

    def test_small_first_and_bad_download_does_not_block_later_files(self):
        self.world.source["assets"] = [
            asset("linux.AppImage", size=len(BODY) + 1),
            asset("broken.apk", digest="sha256:" + "0" * 64),
            asset("good.exe"),
        ]
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
        self.assertEqual(self.world.downloaded, ["broken.apk", "good.exe", "linux.AppImage"])
        self.assertEqual([a["name"] for a in self.world.remote["assets"]], ["good.exe"])
        self.assertEqual(self.methods().count("HEAD"), 1)
        self.assertIn("2 个文件同步或匿名验收失败", self.output)
        self.assertNotIn("GITCODE_MIRROR_READY=", self.output)

    def test_invalid_first_signed_url_is_isolated_and_redacted(self):
        self.world.source["assets"].append(asset("second.apk"))
        good = self.world.storage_url
        with mock.patch.object(World, "storage_url", create=True, new_callable=mock.PropertyMock,
                               side_effect=["https://[bad/hidden-signature", good]):
            self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
        self.assertNotIn("hidden-signature", self.output)
        self.assertIn("second.apk: 已上传；匿名下载通过", self.output)
        self.assertNotIn("GITCODE_MIRROR_READY=", self.output)

    def test_slow_put_stops_retrying_and_rechecks_before_next_file(self):
        self.world.source["assets"].append(asset("next.apk"))
        self.world.put_failures = 2
        with mock.patch("mirror_common.time.monotonic", side_effect=[0, 180, 365, 366]):
            self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
        self.assertEqual(self.sleep.call_count, 1)
        self.assertEqual(self.methods().count("PUT"), 3)
        self.assertIn("next.apk: 已上传；匿名下载通过", self.output)
        self.assertNotIn("GITCODE_MIRROR_READY=", self.output)

    def test_anonymous_html_is_failure_and_range_fallback(self):
        self.remote(attach())
        self.world.mime = "text/html; charset=utf-8"
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
        self.assertNotIn("GITCODE_MIRROR_READY=", self.output)
        self.assertIn("匿名下载失败", self.summary.read_text(encoding="utf-8"))
        self.world.mime = "application/octet-stream"
        self.world.head_code = 405
        self.assertEqual(self.invoke("--apply", "--tag", TAG), 0)
        req = self.world.req[-1][0]
        self.assertEqual(req.get_method(), "GET")
        self.assertEqual(req.get_header("Range"), "bytes=0-0")
        self.assertNotIn("authorization", {k.lower() for k, _ in req.header_items()})

    def test_no_credentials_on_redirect(self):
        handler = SafeRedirect()
        req = urllib.request.Request("https://gitcode.com/a", method="HEAD")
        with self.assertRaises(MirrorError):
            handler.redirect_request(req, None, 302, "", {}, "https://example.org/new")
        req.public_mirror_probe = True
        req.add_header("Cookie", "not-for-storage")
        with self.assertRaises(MirrorError):
            handler.redirect_request(req, None, 302, "", {}, "http://example.org/new")
        out = handler.redirect_request(req, None, 302, "", {}, "https://example.org/new")
        self.assertEqual(out.get_method(), "HEAD")
        self.assertNotIn("Cookie", dict(out.header_items()))

    def test_disallows_injected_credentials_in_storage_spec(self):
        for dangerous in ("Authorization", "Cookie", "PRIVATE-TOKEN"):
            self.remote()
            self.world.req.clear()
            with mock.patch.dict(self.world.signature, {dangerous: "not-a-secret"}):
                self.assertEqual(self.invoke("--apply", "--tag", TAG), 1)
            self.assertNotIn("PUT", self.methods())

    def test_redaction_credentials_and_presigned_url(self):
        text = redact("fake-gc/only fake-gh%2Fonly https://u:p@host/xx?access_token=other&auth_key=keep-out "
                      "https://private.invalid/path?X-Amz-Signature=abc")
        for bad in ("fake-gc", "fake-gh", "u:p", "other", "keep-out", "private.invalid"):
            self.assertNotIn(bad, text)
        self.assertIn("***", text)

    def test_workflow_contract(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/sync-gitcode-release.yml").read_text(encoding="utf-8")
        release = (root / ".github/workflows/release.yml").read_text(encoding="utf-8")
        self.assertEqual(release.splitlines()[0], "name: Release Build")
        mcp = release.split("\n  build-mcp:\n", 1)[1].split("\n  build-android:\n", 1)[0]
        self.assertIn("\n    continue-on-error: true\n", mcp)
        self.assertIn("if: failure()", mcp)
        self.assertNotIn("\n    continue-on-error: true\n", release.replace(mcp, ""))
        for contract in ('workflows: ["Release Build"]', "contents: read", "actions: read",
                         "github.event.workflow_run.head_repository.full_name == github.repository",
                         "github.event.workflow_run.conclusion == 'success'",
                         "github.event.workflow_run.event == 'push'", "cancel-in-progress: false",
                         "timeout-minutes: 45", "persist-credentials: false",
                         "run: python scripts/gitcode_mirror/sync.py --apply"):
            self.assertIn(contract, workflow)
        self.assertNotIn("contents: write", workflow)
