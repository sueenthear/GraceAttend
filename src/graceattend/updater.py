"""Git remote update checker and safe fast-forward updater for GraceAttend."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Any

from graceattend.config import BASE_DIR


def _run_git(args: list[str], cwd: Path, timeout: int = 20) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )


def _parse_commit_info(cwd: Path, ref: str) -> dict[str, str] | None:
    proc = _run_git(["log", "-1", "--format=%H%x1f%h%x1f%ci%x1f%s", ref], cwd)
    if proc.returncode != 0 or not proc.stdout.strip():
        return None
    parts = proc.stdout.strip().split("\x1f")
    if len(parts) < 4:
        return None
    return {
        "full_hash": parts[0],
        "short_hash": parts[1],
        "date": parts[2],
        "subject": parts[3],
    }


def get_update_status(
    repo_dir: Path | None = None, *, fetch: bool = False, remote: str = "origin"
) -> dict[str, Any]:
    """Inspect local repository state against the configured Git remote."""
    cwd = (repo_dir or BASE_DIR).resolve()

    if shutil.which("git") is None:
        return {
            "is_git_repo": False,
            "status_code": "git_missing",
            "status_label": "未检测到 Git 命令",
            "remote_name": remote,
            "remote_url": "",
            "branch": "",
            "local_commit": None,
            "remote_commit": None,
            "ahead_count": 0,
            "behind_count": 0,
            "has_update": False,
            "working_tree_clean": True,
            "dirty_count": 0,
            "dirty_files": [],
            "incoming_commits": [],
            "fetched": False,
            "fetch_error": None,
        }

    inside = _run_git(["rev-parse", "--is-inside-work-tree"], cwd)
    if inside.returncode != 0 or inside.stdout.strip().lower() != "true":
        return {
            "is_git_repo": False,
            "status_code": "not_git_repo",
            "status_label": "当前目录不是 Git 仓库",
            "remote_name": remote,
            "remote_url": "",
            "branch": "",
            "local_commit": None,
            "remote_commit": None,
            "ahead_count": 0,
            "behind_count": 0,
            "has_update": False,
            "working_tree_clean": True,
            "dirty_count": 0,
            "dirty_files": [],
            "incoming_commits": [],
            "fetched": False,
            "fetch_error": None,
        }

    remote_url_proc = _run_git(["remote", "get-url", remote], cwd)
    remote_url = remote_url_proc.stdout.strip() if remote_url_proc.returncode == 0 else ""

    branch_proc = _run_git(["symbolic-ref", "--short", "HEAD"], cwd)
    branch = branch_proc.stdout.strip() if branch_proc.returncode == 0 else "HEAD"

    fetched = False
    fetch_error: str | None = None
    if fetch and remote_url:
        try:
            f_proc = _run_git(["fetch", "--prune", remote], cwd, timeout=30)
            if f_proc.returncode == 0:
                fetched = True
            else:
                fetch_error = (f_proc.stderr or f_proc.stdout or "远程连接失败").strip()
        except subprocess.TimeoutExpired:
            fetch_error = "连接远程仓库超时（30s）"

    porcelain = _run_git(["status", "--porcelain"], cwd)
    dirty_files = [line.strip() for line in porcelain.stdout.splitlines() if line.strip()]
    working_tree_clean = len(dirty_files) == 0

    local_commit = _parse_commit_info(cwd, "HEAD")
    remote_ref = f"{remote}/{branch}" if branch and branch != "HEAD" else ""
    remote_commit = _parse_commit_info(cwd, remote_ref) if remote_ref else None

    ahead_count = 0
    behind_count = 0
    incoming_commits: list[dict[str, str]] = []

    if local_commit and remote_commit and remote_ref:
        counts_proc = _run_git(["rev-list", "--left-right", "--count", f"HEAD...{remote_ref}"], cwd)
        if counts_proc.returncode == 0:
            nums = counts_proc.stdout.strip().split()
            if len(nums) == 2:
                ahead_count = int(nums[0])
                behind_count = int(nums[1])

        if behind_count > 0:
            inc_proc = _run_git(
                ["log", "--format=%h%x1f%ci%x1f%s", f"HEAD..{remote_ref}", "-n", "20"], cwd
            )
            if inc_proc.returncode == 0:
                for line in inc_proc.stdout.splitlines():
                    parts = line.split("\x1f")
                    if len(parts) >= 3:
                        incoming_commits.append(
                            {"short_hash": parts[0], "date": parts[1], "subject": parts[2]}
                        )

    if not remote_url:
        status_code = "no_remote"
        status_label = "未配置远程仓库"
    elif not local_commit:
        status_code = "no_local_commit"
        status_label = "本地尚未提交"
    elif not remote_commit:
        status_code = "no_remote_branch"
        status_label = f"远程尚无 {remote}/{branch} 分支"
    elif behind_count > 0 and ahead_count == 0:
        status_code = "update_available"
        status_label = f"发现新版本（落后 {behind_count} 个提交）"
    elif behind_count > 0 and ahead_count > 0:
        status_code = "diverged"
        status_label = f"本地与远程存在分叉（领先 {ahead_count} / 落后 {behind_count}）"
    elif ahead_count > 0:
        status_code = "ahead"
        status_label = f"本地领先远程 {ahead_count} 个提交"
    else:
        status_code = "up_to_date"
        status_label = "已是最新版本"

    return {
        "is_git_repo": True,
        "status_code": status_code,
        "status_label": status_label,
        "remote_name": remote,
        "remote_url": remote_url,
        "branch": branch,
        "local_commit": local_commit,
        "remote_commit": remote_commit,
        "ahead_count": ahead_count,
        "behind_count": behind_count,
        "has_update": behind_count > 0,
        "working_tree_clean": working_tree_clean,
        "dirty_count": len(dirty_files),
        "dirty_files": dirty_files[:20],
        "incoming_commits": incoming_commits,
        "fetched": fetched,
        "fetch_error": fetch_error,
    }


def perform_update_pull(
    repo_dir: Path | None = None, *, remote: str = "origin", sync_deps: bool = True
) -> dict[str, Any]:
    """Safely fast-forward pull updates from the configured Git remote."""
    cwd = (repo_dir or BASE_DIR).resolve()
    before = get_update_status(cwd, fetch=True, remote=remote)

    if not before["is_git_repo"] or not before["remote_url"]:
        return {
            "ok": False,
            "updated": False,
            "needs_restart": False,
            "message": before["status_label"],
            "output": "",
            "status": before,
        }

    if before["fetch_error"]:
        return {
            "ok": False,
            "updated": False,
            "needs_restart": False,
            "message": f"无法连接远程仓库：{before['fetch_error']}",
            "output": before["fetch_error"],
            "status": before,
        }

    if not before["working_tree_clean"]:
        return {
            "ok": False,
            "updated": False,
            "needs_restart": False,
            "message": f"本地工作区存在 {before['dirty_count']} 项未提交改动，为防止覆盖已取消自动更新",
            "output": "\n".join(before["dirty_files"]),
            "status": before,
            "conflict": True,
        }

    if before["status_code"] == "diverged":
        return {
            "ok": False,
            "updated": False,
            "needs_restart": False,
            "message": "本地分支与远程分支已分叉，无法安全 fast-forward 更新，请手动处理",
            "output": "",
            "status": before,
            "conflict": True,
        }

    if not before["has_update"]:
        return {
            "ok": True,
            "updated": False,
            "needs_restart": False,
            "message": "当前已是最新版本，无需更新",
            "output": "",
            "status": before,
        }

    branch = before["branch"]
    before_hash = before["local_commit"]["full_hash"] if before["local_commit"] else ""
    pull_proc = _run_git(["pull", "--ff-only", remote, branch], cwd, timeout=45)
    logs: list[str] = []
    if pull_proc.stdout.strip():
        logs.append(pull_proc.stdout.strip())
    if pull_proc.stderr.strip():
        logs.append(pull_proc.stderr.strip())

    if pull_proc.returncode != 0:
        after_fail = get_update_status(cwd, fetch=False, remote=remote)
        return {
            "ok": False,
            "updated": False,
            "needs_restart": False,
            "message": "拉取更新失败，请查看输出日志",
            "output": "\n".join(logs),
            "status": after_fail,
        }

    # If pyproject.toml or uv.lock changed, sync uv environment automatically
    after = get_update_status(cwd, fetch=False, remote=remote)
    after_hash = after["local_commit"]["full_hash"] if after["local_commit"] else ""
    updated = bool(after_hash and after_hash != before_hash)

    if updated and sync_deps and shutil.which("uv") is not None:
        diff_proc = _run_git(["diff", "--name-only", before_hash, after_hash], cwd)
        changed_files = set(diff_proc.stdout.splitlines())
        if "pyproject.toml" in changed_files or "uv.lock" in changed_files:
            sync_proc = subprocess.run(
                ["uv", "sync"],
                cwd=str(cwd),
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=120,
                check=False,
            )
            if sync_proc.stdout.strip():
                logs.append(sync_proc.stdout.strip())
            if sync_proc.stderr.strip():
                logs.append(sync_proc.stderr.strip())

    return {
        "ok": True,
        "updated": updated,
        "needs_restart": updated,
        "message": (
            f"已成功更新至 {after['local_commit']['short_hash']}，请重启服务使后端变更生效"
            if updated
            else "当前已是最新版本"
        ),
        "output": "\n".join(logs),
        "status": after,
    }
