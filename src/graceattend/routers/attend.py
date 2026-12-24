"""Public LAN Attend APIs (accessible on LAN via course check-in key)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from graceattend.schemas import (
    COURSE_STATUS_LABEL_MAP,
    AttendCheckinRequest,
    AttendCheckinResponse,
    AttendCourseView,
    CourseAnnotationsOut,
    CourseAnnotationsUpdate,
)
from graceattend.services import (
    build_attendance_entries_and_summary,
    compute_course_status,
    ensure_course_started_defaults,
)
from graceattend.storage import JsonFileStore, format_iso, get_store, now_local, parse_iso

router = APIRouter(prefix="/api/attend", tags=["attend"])


@router.get("/public/verses")
def get_public_active_verses(store: JsonFileStore = Depends(get_store)) -> dict[str, Any]:
    """Return active verses for the /attend scrolling verse ticker (open under /attend access policy)."""
    with store.lock:
        data = store.get_verses_data()
        enabled = bool(data.get("enabled", True))
        if not enabled:
            return {
                "enabled": False,
                "interval_seconds": int(data.get("interval_seconds", 8)),
                "shuffle": bool(data.get("shuffle", True)),
                "verses": [],
            }
        enabled_cats = set(data.get("enabled_categories", []))
        verses = [
            {
                "id": it["id"],
                "category": it.get("category", "综合"),
                "reference": it.get("reference", ""),
                "text": it.get("text", ""),
            }
            for it in data.get("items", [])
            if it.get("enabled", True) and it.get("category", "综合") in enabled_cats
        ]
        return {
            "enabled": True,
            "interval_seconds": int(data.get("interval_seconds", 8)),
            "shuffle": bool(data.get("shuffle", True)),
            "verses": verses,
        }


def _get_course_by_key_or_404(store: JsonFileStore, checkin_key: str) -> dict[str, Any]:
    course = store.get_course_by_key(checkin_key)
    if course is None:
        raise HTTPException(status_code=404, detail="签到 key 无效，请核对后重新输入")
    return course


@router.get("/{checkin_key}", response_model=AttendCourseView)
def get_attend_course(
    checkin_key: str, store: JsonFileStore = Depends(get_store)
) -> AttendCourseView:
    with store.lock:
        course = _get_course_by_key_or_404(store, checkin_key)
        current = now_local()
        ensure_course_started_defaults(store, course, current)
        course_status = compute_course_status(course, current)

        group = store.get_group(course["group_id"])
        members = group.get("members", []) if group else []
        records = course.get("attendance_records", {})
        entries, summary = build_attendance_entries_and_summary(members, records)

        return AttendCourseView(
            server_time=current,
            course_id=course["id"],
            title=course["title"],
            description=course.get("description", ""),
            group_name=group["name"] if group else "",
            checkin_key=course["checkin_key"],
            checkin_start_time=parse_iso(course["checkin_start_time"]),
            auto_end_time=parse_iso(course["auto_end_time"]),
            status=course_status,
            status_label=COURSE_STATUS_LABEL_MAP[course_status],
            can_checkin=(course_status == "in_progress"),
            annotations=course.get("annotations", ""),
            annotations_updated_at=(
                parse_iso(course["annotations_updated_at"])
                if course.get("annotations_updated_at")
                else None
            ),
            attendance_summary=summary,
            members=entries,
        )


@router.put("/{checkin_key}/annotations", response_model=CourseAnnotationsOut)
def update_attend_annotations(
    checkin_key: str,
    payload: CourseAnnotationsUpdate,
    store: JsonFileStore = Depends(get_store),
) -> CourseAnnotationsOut:
    """Update course annotations from the /attend page while the course is in progress."""
    with store.lock:
        course = _get_course_by_key_or_404(store, checkin_key)
        current = now_local()
        course_status = compute_course_status(course, current)
        if course_status == "not_started":
            raise HTTPException(status_code=403, detail="课程尚未开始，暂不可编辑批注")
        if course_status == "ended":
            raise HTTPException(status_code=403, detail="课程已结束，仅管理员可在后台编辑批注")

        now_str = format_iso(current)
        course["annotations"] = payload.annotations.strip()
        course["annotations_updated_at"] = now_str
        course["updated_at"] = now_str
        store.save_course(course)
        return CourseAnnotationsOut(
            course_id=course["id"],
            annotations=course["annotations"],
            annotations_updated_at=current,
        )


@router.post("/{checkin_key}/checkin", response_model=AttendCheckinResponse)
def submit_checkin(
    checkin_key: str,
    payload: AttendCheckinRequest,
    request: Request,
    store: JsonFileStore = Depends(get_store),
) -> AttendCheckinResponse:
    with store.lock:
        course = _get_course_by_key_or_404(store, checkin_key)
        current = now_local()
        ensure_course_started_defaults(store, course, current)
        course_status = compute_course_status(course, current)

        if course_status == "not_started":
            raise HTTPException(status_code=403, detail="当前课程尚未到达允许签入时间，暂不可签到")
        if course_status == "ended":
            raise HTTPException(status_code=403, detail="当前课程签到已结束，无法继续签到")

        group = store.get_group(course["group_id"])
        members = group.get("members", []) if group else []
        if not any(m["id"] == payload.member_id for m in members):
            raise HTTPException(status_code=404, detail="该成员不在本课程对应的分组名单中")

        client_ip = request.client.host if request.client else ""
        now_str = format_iso(current)
        records = course.setdefault("attendance_records", {})
        key = str(payload.member_id)
        records[key] = {
            "member_id": payload.member_id,
            "statuses": list(payload.statuses),
            "note": payload.note,
            "client_ip": client_ip,
            "updated_by": "attend",
            "checked_in_at": now_str,
            "updated_at": now_str,
        }
        course["updated_at"] = now_str
        store.save_course(course)

        entries, summary = build_attendance_entries_and_summary(members, records)
        entry = next(e for e in entries if e.member_id == payload.member_id)
        return AttendCheckinResponse(server_time=current, entry=entry, attendance_summary=summary)


@router.delete("/{checkin_key}/checkin/{member_id}", response_model=AttendCheckinResponse)
def reset_checkin_to_absent(
    checkin_key: str,
    member_id: int,
    request: Request,
    store: JsonFileStore = Depends(get_store),
) -> AttendCheckinResponse:
    """Reset a member back to default 'absent' status while the course is in progress."""
    with store.lock:
        course = _get_course_by_key_or_404(store, checkin_key)
        current = now_local()
        ensure_course_started_defaults(store, course, current)
        course_status = compute_course_status(course, current)

        if course_status != "in_progress":
            raise HTTPException(status_code=403, detail="仅在进行中的课程允许重置签到状态")

        group = store.get_group(course["group_id"])
        members = group.get("members", []) if group else []
        if not any(m["id"] == member_id for m in members):
            raise HTTPException(status_code=404, detail="该成员不在本课程对应的分组名单中")

        now_str = format_iso(current)
        client_ip = request.client.host if request.client else ""
        records = course.setdefault("attendance_records", {})
        records[str(member_id)] = {
            "member_id": member_id,
            "statuses": ["absent"],
            "note": "",
            "client_ip": client_ip,
            "updated_by": "attend",
            "checked_in_at": now_str,
            "updated_at": now_str,
        }
        course["updated_at"] = now_str
        store.save_course(course)

        entries, summary = build_attendance_entries_and_summary(members, records)
        entry = next(e for e in entries if e.member_id == member_id)
        return AttendCheckinResponse(server_time=current, entry=entry, attendance_summary=summary)
