#!/usr/bin/env python3
"""同步一个正式 Release；默认 dry-run，只有 --apply 才能写 GitCode。"""

import argparse
import os
import sys
import tempfile

import github_source as github
from gitcode_target import Target, configure_http, existing
from mirror_common import MirrorError, Report, retry, stable_tag


def arguments(argv):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true")
    mode.add_argument("--dry-run", action="store_true")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--tag")
    source.add_argument("--from-workflow-run-sha")
    parser.add_argument("--include-mcp", action="store_true")
    return parser.parse_args(argv)


def mirror(args, report):
    if args.tag is not None or args.from_workflow_run_sha is not None:
        tag, sha = args.tag, args.from_workflow_run_sha
    else:
        tag, sha = os.environ.get("MIRROR_TAG") or None, os.environ.get("MIRROR_WORKFLOW_SHA") or None
    if tag is not None:
        stable_tag(tag)  # 即使没有 GitCode secret，手动输入非法 tag 仍报错。
    if tag is not None and sha is not None:
        raise MirrorError("不能同时指定 tag 和来源 SHA。")
    token = os.environ.get("GITCODE_TOKEN")
    if not token:
        report.note("未配置 GITCODE_TOKEN，跳过 GitCode 镜像同步")
        return
    repo = github.repo_name(os.getenv("GITHUB_REPOSITORY", "superdaobo/mini-hbut"))
    if tag is None:
        if not sha:
            raise MirrorError("请指定 --tag 或 --from-workflow-run-sha。")
        tag = github.resolve_tag(repo, sha)
        if tag is None:
            report.note("此提交没有唯一的正式版 tag，安全跳过。")
            return
    release = github.release(repo, tag, optional=sha is not None)
    if release is None:
        report.note("正式 Release 已删除、尚未发布或为预发布，安全跳过。")
        return
    assets = github.installers(release["assets"], args.include_mcp)
    if not assets:
        raise MirrorError("没有符合条件的已上传安装包；不会创建空镜像。")
    target = Target(os.getenv("GITCODE_OWNER", "mini-hbut"),
                    os.getenv("GITCODE_RELEASE_REPO", "releases"), tag, token)
    report.note(f"正式版 {tag}；{'同步' if args.apply else '只读预演'}；安装包 {len(assets)} 个。")
    for asset in assets:
        report.file(asset["name"], "未处理")
    snapshot = retry(target.lookup)
    plan = []
    # 先检查所有同名冲突，再发出第一个写请求。
    for asset in assets:
        name = asset["name"]
        try:
            matched = existing(snapshot, asset)
        except MirrorError as err:
            report.file(name, f"失败：{err}")
            raise
        report.file(name, "已存在，内容指标一致" if matched else "计划上传")
        if not matched:
            plan.append(asset)
    if not args.apply:
        report.note("预演结束；未创建 Release、未申请上传地址、未传文件、未发出就绪标记。")
        return
    need_create = snapshot is None
    failed = set()
    # 先发小包。大包跨网传输失败时，已完成的包仍可用，重跑只补缺失项。
    for asset in sorted(plan, key=lambda item: item["size"]):
        name = asset["name"]
        report.note(f"正在同步 {name}（{asset['size']} 字节）")
        try:
            # 单个安装包用完即释放临时文件；禁止执行或解压。
            with tempfile.TemporaryDirectory(prefix="mini-hbut-mirror-") as directory:
                path = github.download(repo, tag, asset, directory)
                # 第一个包校验失败时不留下空 Release。
                if need_create:
                    target.ensure_release(release, repo)
                    need_create = False
                report.file(name, target.send(asset, path))
        except (MirrorError, OSError) as err:
            message = f"失败：{err}" if isinstance(err, MirrorError) else "失败：本地文件操作异常"
            report.file(name, message)
            report.note(f"{name} {message}")
            failed.add(name)
    for asset in assets:
        name = asset["name"]
        if name in failed:
            continue
        try:
            target.verify_public(name)
            report.file(name, f"{report.rows[name]}；匿名下载通过")
        except MirrorError as err:
            failed.add(name)
            report.file(name, f"{report.rows[name]}；匿名下载失败：{err}")
    if failed:
        raise MirrorError(f"{len(failed)} 个文件同步或匿名验收失败；不标记镜像就绪。")
    report.note(f"GITCODE_MIRROR_READY={tag}")


def main(argv=None):
    report = Report()
    args = arguments(argv)
    configure_http()
    try:
        mirror(args, report)
        return 0
    except MirrorError as err:
        report.note(f"镜像失败：{err}")
        return 1
    except (OSError, ValueError, TypeError, KeyError) as err:
        # 未知异常不回显原始 URL、HTTP 头、子进程输出或签名。
        report.note(f"镜像失败：本地文件或远端响应异常（{type(err).__name__}）。")
        return 1
    finally:
        report.finish()


if __name__ == "__main__":
    sys.exit(main())
