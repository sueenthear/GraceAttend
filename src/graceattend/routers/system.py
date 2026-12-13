"""Local system info & admin overview analytics APIs (localhost only)."""

from __future__ import annotations

from datetime import datetime
import shutil
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel

from graceattend.config import get_host, get_lan_interfaces, get_port
from graceattend.schemas import COURSE_STATUS_LABEL_MAP, STATUS_LABEL_MAP
from graceattend.services import (
    build_attendance_entries_and_summary,
    compute_course_status,
    ensure_course_started_defaults,
)
from graceattend.storage import JsonFileStore, format_iso, get_store, now_local, parse_iso
from graceattend.updater import get_update_status, perform_update_pull

router = APIRouter(prefix="/api/system", tags=["system"])


class AppSettingsUpdate(BaseModel):
    admin_access: Literal["localhost", "lan"] | None = None
    attend_access: Literal["localhost", "lan"] | None = None


def _format_bytes(size: int) -> str:
    value = float(max(size, 0))
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1024 or unit == "TB":
            return f"{int(value)} B" if unit == "B" else f"{value:.2f} {unit}"
        value /= 1024
    return f"{size} B"


def _parse_bound_datetime(raw: str | None, *, is_end: bool = False) -> datetime | None:
    if raw is None or not raw.strip():
        return None
    text = raw.strip()
    # Support date-only strings like "2026-12-13"
    if len(text) == 10 and text[4] == "-" and text[7] == "-":
        text = f"{text}T23:59:59" if is_end else f"{text}T00:00:00"
    try:
        return parse_iso(text)
    except ValueError as exc:
        raise HTTPException(
            status_code=422, detail=f"无效的时间格式 '{raw}'，请使用 YYYY-MM-DD 或 ISO 8601 格式"
        ) from exc


@router.get("/info")
def get_system_info(request: Request, store: JsonFileStore = Depends(get_store)) -> dict:
    port = request.url.port or get_port()
    raw_interfaces = get_lan_interfaces()

    lan_interfaces = [
        {
            "ip": item["ip"],
            "name": item["name"],
            "url": f"http://{item['ip']}:{port}/attend",
            "is_recommended": bool(item["is_recommended"]),
        }
        for item in raw_interfaces
    ]

    lan_ips = [item["ip"] for item in lan_interfaces]
    attend_urls = [item["url"] for item in lan_interfaces]

    if not lan_interfaces:
        fallback_url = f"http://127.0.0.1:{port}/attend"
        lan_interfaces = [
            {
                "ip": "127.0.0.1",
                "name": "本机回环",
                "url": fallback_url,
                "is_recommended": True,
            }
        ]
        attend_urls = [fallback_url]

    settings = store.get_settings()
    return {
        "server_time": now_local().isoformat(),
        "port": port,
        "bind_host": get_host(),
        "lan_ips": lan_ips,
        "lan_interfaces": lan_interfaces,
        "local_admin_url": f"http://127.0.0.1:{port}/admin",
        "local_attend_url": f"http://127.0.0.1:{port}/attend",
        "attend_urls": attend_urls,
        "data_dir": str(store.data_dir),
        "storage_format": "plain_json_per_entity",
        "settings": settings,
        "security_policy": {
            "admin_access": "localhost_only" if settings["admin_access"] == "localhost" else "lan_open",
            "attend_access": "localhost_only" if settings["attend_access"] == "localhost" else "lan_open",
        },
    }


def _build_settings_response(request: Request, store: JsonFileStore) -> dict[str, Any]:
    port = request.url.port or get_port()
    settings = store.get_settings()
    raw_interfaces = get_lan_interfaces()
    lan_interfaces = [
        {
            "ip": item["ip"],
            "name": item["name"],
            "admin_url": f"http://{item['ip']}:{port}/admin",
            "attend_url": f"http://{item['ip']}:{port}/attend",
            "is_recommended": bool(item["is_recommended"]),
        }
        for item in raw_interfaces
    ]
    return {
        "server_time": now_local().isoformat(),
        "settings": settings,
        "connection": {
            "bind_host": get_host(),
            "port": port,
            "local_admin_url": f"http://127.0.0.1:{port}/admin",
            "local_attend_url": f"http://127.0.0.1:{port}/attend",
            "lan_interfaces": lan_interfaces,
        },
    }


@router.get("/settings")
def get_app_settings(request: Request, store: JsonFileStore = Depends(get_store)) -> dict[str, Any]:
    """Get live route access settings and connection endpoints."""
    return _build_settings_response(request, store)


@router.put("/settings")
def update_app_settings(
    payload: AppSettingsUpdate,
    request: Request,
    store: JsonFileStore = Depends(get_store),
) -> dict[str, Any]:
    """Update live access scope ('localhost' or 'lan') for /admin and /attend."""
    with store.lock:
        current = store.get_settings()
        new_admin = payload.admin_access or current["admin_access"]
        new_attend = payload.attend_access or current["attend_access"]
        store.save_settings(admin_access=new_admin, attend_access=new_attend)
    return _build_settings_response(request, store)


@router.get("/storage")
def get_storage_status(store: JsonFileStore = Depends(get_store)) -> dict[str, Any]:
    """Inspect plain-text JSON storage files and disk usage under Data/."""
    with store.lock:
        data_dir = store.data_dir
        files: list[dict[str, Any]] = []

        groups_size = 0
        groups_count = 0
        total_members = 0
        for p in sorted(store.groups_dir.glob("group_*.json")):
            stat = p.stat()
            groups_size += stat.st_size
            groups_count += 1
            try:
                raw = store._read_json(p)
                label = raw.get("name", p.stem)
                entity_id = raw.get("id")
                item_count = len(raw.get("members", []))
            except Exception:
                label = p.stem
                entity_id = None
                item_count = 0
            total_members += item_count
            files.append(
                {
                    "category": "group",
                    "category_label": "分组文件",
                    "filename": p.name,
                    "relative_path": f"groups/{p.name}",
                    "entity_id": entity_id,
                    "label": label,
                    "item_count": item_count,
                    "item_unit": "名成员",
                    "size_bytes": stat.st_size,
                    "size_human": _format_bytes(stat.st_size),
                    "modified_at": format_iso(datetime.fromtimestamp(stat.st_mtime)),
                }
            )

        courses_size = 0
        courses_count = 0
        total_records = 0
        for p in sorted(store.courses_dir.glob("course_*.json")):
            stat = p.stat()
            courses_size += stat.st_size
            courses_count += 1
            try:
                raw = store._read_json(p)
                label = raw.get("title", p.stem)
                entity_id = raw.get("id")
                item_count = len(raw.get("attendance_records", {}))
            except Exception:
                label = p.stem
                entity_id = None
                item_count = 0
            total_records += item_count
            files.append(
                {
                    "category": "course",
                    "category_label": "课程文件",
                    "filename": p.name,
                    "relative_path": f"courses/{p.name}",
                    "entity_id": entity_id,
                    "label": label,
                    "item_count": item_count,
                    "item_unit": "条签到记录",
                    "size_bytes": stat.st_size,
                    "size_human": _format_bytes(stat.st_size),
                    "modified_at": format_iso(datetime.fromtimestamp(stat.st_mtime)),
                }
            )

        settings_path = store.settings_path()
        settings_size = 0
        settings_exists = settings_path.exists()
        if settings_exists:
            stat = settings_path.stat()
            settings_size = stat.st_size
            files.append(
                {
                    "category": "settings",
                    "category_label": "应用配置",
                    "filename": settings_path.name,
                    "relative_path": settings_path.name,
                    "entity_id": None,
                    "label": "路由访问与连接配置",
                    "item_count": 2,
                    "item_unit": "项策略",
                    "size_bytes": stat.st_size,
                    "size_human": _format_bytes(stat.st_size),
                    "modified_at": format_iso(datetime.fromtimestamp(stat.st_mtime)),
                }
            )

        files.sort(key=lambda f: f["modified_at"], reverse=True)
        total_size = groups_size + courses_size + settings_size
        disk = shutil.disk_usage(data_dir)
        disk_used_pct = round((disk.used / disk.total) * 100, 1) if disk.total > 0 else 0.0

        return {
            "server_time": now_local().isoformat(),
            "data_dir": str(data_dir),
            "storage_format": "纯明文 UTF-8 JSON（单分组单文件 · 单课程单文件）",
            "summary": {
                "total_files": len(files),
                "total_size_bytes": total_size,
                "total_size_human": _format_bytes(total_size),
                "groups_file_count": groups_count,
                "groups_size_bytes": groups_size,
                "groups_size_human": _format_bytes(groups_size),
                "total_members": total_members,
                "courses_file_count": courses_count,
                "courses_size_bytes": courses_size,
                "courses_size_human": _format_bytes(courses_size),
                "total_attendance_records": total_records,
                "settings_exists": settings_exists,
                "disk_total_bytes": disk.total,
                "disk_used_bytes": disk.used,
                "disk_free_bytes": disk.free,
                "disk_total_human": _format_bytes(disk.total),
                "disk_used_human": _format_bytes(disk.used),
                "disk_free_human": _format_bytes(disk.free),
                "disk_used_percent": disk_used_pct,
            },
            "files": files,
        }


@router.get("/storage/preview")
def preview_storage_file(
    path: str = Query(..., description="相对于 Data/ 目录的 JSON 文件路径，如 groups/group_1.json"),
    store: JsonFileStore = Depends(get_store),
) -> dict[str, Any]:
    """Read a plain-text JSON file strictly inside Data/ for inspection in /admin."""
    data_root = store.data_dir.resolve()
    target = (data_root / path).resolve()
    if not target.is_relative_to(data_root) or target.suffix.lower() != ".json":
        raise HTTPException(status_code=400, detail="仅允许预览 Data/ 目录下的 JSON 文件")
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail=f"文件 '{path}' 不存在")

    stat = target.stat()
    content = target.read_text(encoding="utf-8")
    return {
        "relative_path": target.relative_to(data_root).as_posix(),
        "size_bytes": stat.st_size,
        "size_human": _format_bytes(stat.st_size),
        "modified_at": format_iso(datetime.fromtimestamp(stat.st_mtime)),
        "content": content,
    }


@router.get("/update/status")
def api_get_update_status(
    fetch: bool = Query(default=False, description="为 true 时先执行 git fetch origin 拉取远程最新引用"),
) -> dict[str, Any]:
    """Check local Git version against the configured remote repository."""
    data = get_update_status(fetch=fetch)
    data["server_time"] = now_local().isoformat()
    return data


@router.post("/update/pull")
def api_pull_update() -> dict[str, Any]:
    """Safely fast-forward pull updates from the matched remote repository."""
    result = perform_update_pull()
    if not result["ok"] and result.get("conflict"):
        raise HTTPException(status_code=409, detail=result["message"])
    if not result["ok"]:
        raise HTTPException(status_code=502, detail=result["message"])
    result["server_time"] = now_local().isoformat()
    return result


@router.get("/overview")
def get_admin_overview(
    group_id: int | None = Query(default=None, description="可选：按指定分组 ID 筛选总览数据"),
    start_time: str | None = Query(
        default=None,
        description="可选：统计时间分区起点（含，按课程允许签入时间筛选，支持 YYYY-MM-DD 或 YYYY-MM-DDTHH:MM:SS）",
    ),
    end_time: str | None = Query(
        default=None,
        description="可选：统计时间分区终点（含，按课程允许签入时间筛选，支持 YYYY-MM-DD 或 YYYY-MM-DDTHH:MM:SS）",
    ),
    store: JsonFileStore = Depends(get_store),
) -> dict[str, Any]:
    """Aggregate attendance statistics by time partition across courses, groups, and members."""
    start_dt = _parse_bound_datetime(start_time, is_end=False)
    end_dt = _parse_bound_datetime(end_time, is_end=True)
    if start_dt is not None and end_dt is not None and end_dt < start_dt:
        raise HTTPException(status_code=422, detail="结束时间不能早于开始时间")

    with store.lock:
        current = now_local()
        all_groups = store.list_groups()
        groups_by_id = {g["id"]: g for g in all_groups}

        scoped_groups = (
            [g for g in all_groups if g["id"] == group_id] if group_id is not None else all_groups
        )
        scoped_group_ids = {g["id"] for g in scoped_groups}

        all_courses = store.list_courses()
        scoped_courses: list[dict[str, Any]] = []
        for c in all_courses:
            if c["group_id"] not in scoped_group_ids:
                continue
            c_start = parse_iso(c["checkin_start_time"])
            if start_dt is not None and c_start < start_dt:
                continue
            if end_dt is not None and c_start > end_dt:
                continue
            scoped_courses.append(c)

        courses_not_started = 0
        courses_in_progress = 0
        courses_ended = 0

        total_slots = 0
        normal_count = 0
        late_only_count = 0
        early_leave_only_count = 0
        late_and_early_leave_count = 0
        absent_marked_count = 0
        unmarked_count = 0

        group_acc: dict[int, dict[str, Any]] = {}
        for g in scoped_groups:
            group_acc[g["id"]] = {
                "group_id": g["id"],
                "group_name": g["name"],
                "member_count": len(g.get("members", [])),
                "course_count": 0,
                "started_course_count": 0,
                "total_slots": 0,
                "normal_count": 0,
                "late_only_count": 0,
                "early_leave_only_count": 0,
                "late_and_early_leave_count": 0,
                "late_total_count": 0,
                "early_leave_total_count": 0,
                "absent_count": 0,
            }

        member_acc: dict[int, dict[str, Any]] = {}
        for g in scoped_groups:
            for m in g.get("members", []):
                member_acc[m["id"]] = {
                    "member_id": m["id"],
                    "name": m["name"],
                    "member_code": m.get("member_code", ""),
                    "group_id": g["id"],
                    "group_name": g["name"],
                    "courses_count": 0,
                    "normal_count": 0,
                    "late_count": 0,
                    "early_leave_count": 0,
                    "late_and_early_leave_count": 0,
                    "absent_count": 0,
                    "course_records": [],
                }

        course_details: list[dict[str, Any]] = []

        # Process courses sorted newest-first so member.course_records is newest-first too
        scoped_courses.sort(key=lambda c: c["checkin_start_time"], reverse=True)

        for course in scoped_courses:
            ensure_course_started_defaults(store, course, current)
            status = compute_course_status(course, current)
            if status == "not_started":
                courses_not_started += 1
            elif status == "in_progress":
                courses_in_progress += 1
            else:
                courses_ended += 1

            gid = course["group_id"]
            group = groups_by_id.get(gid)
            members = group.get("members", []) if group else []
            entries, summary = build_attendance_entries_and_summary(
                members, course.get("attendance_records", {})
            )

            g_stat = group_acc.get(gid)
            if g_stat is not None:
                g_stat["course_count"] += 1

            attended_in_course = (
                summary.normal_count
                + summary.late_only_count
                + summary.early_leave_only_count
                + summary.late_and_early_leave_count
            )
            course_rate = (
                round((attended_in_course / summary.total_members) * 100, 1)
                if summary.total_members > 0 and status != "not_started"
                else 0.0
            )
            course_normal_rate = (
                round((summary.normal_count / summary.total_members) * 100, 1)
                if summary.total_members > 0 and status != "not_started"
                else 0.0
            )

            if status != "not_started":
                total_slots += summary.total_members
                normal_count += summary.normal_count
                late_only_count += summary.late_only_count
                early_leave_only_count += summary.early_leave_only_count
                late_and_early_leave_count += summary.late_and_early_leave_count
                absent_marked_count += summary.absent_marked_count
                unmarked_count += summary.unmarked_count

                if g_stat is not None:
                    g_stat["started_course_count"] += 1
                    g_stat["total_slots"] += summary.total_members
                    g_stat["normal_count"] += summary.normal_count
                    g_stat["late_only_count"] += summary.late_only_count
                    g_stat["early_leave_only_count"] += summary.early_leave_only_count
                    g_stat["late_and_early_leave_count"] += summary.late_and_early_leave_count
                    g_stat["late_total_count"] += summary.late_total_count
                    g_stat["early_leave_total_count"] += summary.early_leave_total_count
                    g_stat["absent_count"] += summary.absent_effective_count

                for entry in entries:
                    m_stat = member_acc.get(entry.member_id)
                    if m_stat is None:
                        continue
                    m_stat["courses_count"] += 1
                    flags = set(entry.statuses)
                    if flags == {"normal"}:
                        m_stat["normal_count"] += 1
                    elif flags == {"late"}:
                        m_stat["late_count"] += 1
                    elif flags == {"early_leave"}:
                        m_stat["early_leave_count"] += 1
                    elif flags == {"late", "early_leave"}:
                        m_stat["late_count"] += 1
                        m_stat["early_leave_count"] += 1
                        m_stat["late_and_early_leave_count"] += 1
                    else:
                        m_stat["absent_count"] += 1

                    m_stat["course_records"].append(
                        {
                            "course_id": course["id"],
                            "course_title": course["title"],
                            "checkin_start_time": course["checkin_start_time"],
                            "statuses": list(entry.statuses) if entry.statuses else ["absent"],
                            "status_labels": (
                                [STATUS_LABEL_MAP[f] for f in entry.statuses]
                                if entry.statuses
                                else ["缺勤"]
                            ),
                            "checked_in_at": (
                                entry.checked_in_at.isoformat() if entry.checked_in_at else None
                            ),
                        }
                    )

            course_details.append(
                {
                    "course_id": course["id"],
                    "title": course["title"],
                    "group_id": gid,
                    "group_name": group["name"] if group else "",
                    "checkin_key": course["checkin_key"],
                    "checkin_start_time": course["checkin_start_time"],
                    "auto_end_time": course["auto_end_time"],
                    "status": status,
                    "status_label": COURSE_STATUS_LABEL_MAP[status],
                    "total_members": summary.total_members,
                    "normal_count": summary.normal_count,
                    "late_only_count": summary.late_only_count,
                    "early_leave_only_count": summary.early_leave_only_count,
                    "late_and_early_leave_count": summary.late_and_early_leave_count,
                    "late_total_count": summary.late_total_count,
                    "early_leave_total_count": summary.early_leave_total_count,
                    "absent_count": summary.absent_marked_count,
                    "unmarked_count": summary.unmarked_count,
                    "attendance_rate": course_rate,
                    "normal_rate": course_normal_rate,
                }
            )

        attended_total = (
            normal_count + late_only_count + early_leave_only_count + late_and_early_leave_count
        )
        overall_attendance_rate = (
            round((attended_total / total_slots) * 100, 1) if total_slots > 0 else 0.0
        )
        overall_normal_rate = (
            round((normal_count / total_slots) * 100, 1) if total_slots > 0 else 0.0
        )

        group_stats: list[dict[str, Any]] = []
        for g_stat in group_acc.values():
            g_attended = (
                g_stat["normal_count"]
                + g_stat["late_only_count"]
                + g_stat["early_leave_only_count"]
                + g_stat["late_and_early_leave_count"]
            )
            g_stat["attendance_rate"] = (
                round((g_attended / g_stat["total_slots"]) * 100, 1)
                if g_stat["total_slots"] > 0
                else 0.0
            )
            g_stat["normal_rate"] = (
                round((g_stat["normal_count"] / g_stat["total_slots"]) * 100, 1)
                if g_stat["total_slots"] > 0
                else 0.0
            )
            group_stats.append(g_stat)

        member_ranking: list[dict[str, Any]] = []
        for m_stat in member_acc.values():
            c_cnt = m_stat["courses_count"]
            m_attended = c_cnt - m_stat["absent_count"]
            m_stat["attendance_rate"] = round((m_attended / c_cnt) * 100, 1) if c_cnt > 0 else 0.0
            m_stat["normal_rate"] = (
                round((m_stat["normal_count"] / c_cnt) * 100, 1) if c_cnt > 0 else 0.0
            )
            member_ranking.append(m_stat)

        return {
            "server_time": current.isoformat(),
            "filter": {
                "group_id": group_id,
                "start_time": start_dt.isoformat() if start_dt else None,
                "end_time": end_dt.isoformat() if end_dt else None,
            },
            "totals": {
                "groups_count": len(scoped_groups),
                "members_count": sum(len(g.get("members", [])) for g in scoped_groups),
                "courses_total": len(scoped_courses),
                "courses_not_started": courses_not_started,
                "courses_in_progress": courses_in_progress,
                "courses_ended": courses_ended,
                "started_courses_count": courses_in_progress + courses_ended,
                "total_slots": total_slots,
                "attended_total": attended_total,
                "normal_count": normal_count,
                "late_only_count": late_only_count,
                "early_leave_only_count": early_leave_only_count,
                "late_and_early_leave_count": late_and_early_leave_count,
                "late_total_count": late_only_count + late_and_early_leave_count,
                "early_leave_total_count": early_leave_only_count + late_and_early_leave_count,
                "absent_marked_count": absent_marked_count,
                "unmarked_count": unmarked_count,
                "overall_attendance_rate": overall_attendance_rate,
                "overall_normal_rate": overall_normal_rate,
            },
            "group_stats": group_stats,
            "course_details": course_details,
            "recent_courses": course_details[:12],
            "member_ranking": member_ranking,
        }
