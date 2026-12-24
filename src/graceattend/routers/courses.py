"""Course CRUD, Manual Start/End, Batch Creation, and Admin Attendance APIs (Data/courses/course_*.json)."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from graceattend.schemas import (
    AttendanceBatchUpdateRequest,
    AttendanceSetRequest,
    CourseAnnotationsOut,
    CourseAnnotationsUpdate,
    CourseAttendanceDetailOut,
    CourseBatchCreate,
    CourseBatchCreateResult,
    CourseCreate,
    CourseListResponse,
    CourseManualStartRequest,
    CourseOut,
    CourseStatus,
    CourseUpdate,
)
from graceattend.services import (
    build_attendance_entries_and_summary,
    build_course_out,
    ensure_course_started_defaults,
)
from graceattend.storage import JsonFileStore, format_iso, get_store, now_local, parse_iso

router = APIRouter(prefix="/api/courses", tags=["courses"])


def _get_course_or_404(store: JsonFileStore, course_id: int) -> dict[str, Any]:
    course = store.get_course(course_id)
    if course is None:
        raise HTTPException(status_code=404, detail=f"课程 {course_id} 不存在")
    return course


def _ensure_group_exists(store: JsonFileStore, group_id: int) -> dict[str, Any]:
    group = store.get_group(group_id)
    if group is None:
        raise HTTPException(status_code=404, detail=f"关联分组 {group_id} 不存在")
    return group


@router.get("", response_model=CourseListResponse)
def list_courses(
    course_status: CourseStatus | None = Query(
        default=None,
        alias="status",
        description="按课程状态筛选：not_started(未开始) / in_progress(进行中) / ended(已结束)",
    ),
    group_id: int | None = Query(default=None, description="按关联分组 ID 筛选"),
    search: str | None = Query(default=None, description="按课程名称、说明、分组名或 key 搜索"),
    store: JsonFileStore = Depends(get_store),
) -> CourseListResponse:
    with store.lock:
        current = now_local()
        all_courses = store.list_courses()
        if group_id is not None:
            all_courses = [c for c in all_courses if c["group_id"] == group_id]

        built_all = [build_course_out(store, c, current) for c in all_courses]

        if search:
            kw = search.strip().lower()
            built_all = [
                c
                for c in built_all
                if kw in c.title.lower()
                or kw in c.description.lower()
                or kw in c.group_name.lower()
                or kw in c.checkin_key.lower()
            ]

        counts = {
            "all": len(built_all),
            "not_started": sum(1 for c in built_all if c.status == "not_started"),
            "in_progress": sum(1 for c in built_all if c.status == "in_progress"),
            "ended": sum(1 for c in built_all if c.status == "ended"),
        }

        items = (
            [c for c in built_all if c.status == course_status]
            if course_status is not None
            else built_all
        )
        return CourseListResponse(server_time=current, counts=counts, items=items)


@router.post("", response_model=CourseOut, status_code=status.HTTP_201_CREATED)
def create_course(
    payload: CourseCreate, store: JsonFileStore = Depends(get_store)
) -> CourseOut:
    with store.lock:
        _ensure_group_exists(store, payload.group_id)

        if payload.checkin_key:
            if store.get_course_by_key(payload.checkin_key) is not None:
                raise HTTPException(
                    status_code=409, detail=f"签到 key '{payload.checkin_key}' 已被占用"
                )
            checkin_key = payload.checkin_key
        else:
            checkin_key = store.generate_unique_checkin_key()

        current = now_local()
        now_str = format_iso(current)
        course = {
            "id": store.next_course_id(),
            "title": payload.title,
            "description": payload.description,
            "group_id": payload.group_id,
            "checkin_key": checkin_key,
            "checkin_start_time": format_iso(payload.checkin_start_time),
            "auto_end_time": format_iso(payload.auto_end_time),
            "defaults_initialized": False,
            "annotations": "",
            "annotations_updated_at": None,
            "created_at": now_str,
            "updated_at": now_str,
            "attendance_records": {},
        }
        store.save_course(course)
        ensure_course_started_defaults(store, course, current)
        return build_course_out(store, course, current)


@router.post("/batch", response_model=CourseBatchCreateResult, status_code=status.HTTP_201_CREATED)
def batch_create_courses(
    payload: CourseBatchCreate, store: JsonFileStore = Depends(get_store)
) -> CourseBatchCreateResult:
    with store.lock:
        existing_keys = {c["checkin_key"].upper() for c in store.list_courses()}
        reserved_keys: set[str] = set()
        planned: list[tuple[CourseCreate, str]] = []

        # Validate all items first for all-or-nothing atomicity
        for item in payload.courses:
            _ensure_group_exists(store, item.group_id)
            if item.checkin_key:
                key = item.checkin_key.upper()
                if key in existing_keys or key in reserved_keys:
                    raise HTTPException(
                        status_code=409, detail=f"签到 key '{item.checkin_key}' 重复或已被占用"
                    )
                reserved_keys.add(key)
                planned.append((item, key))
            else:
                key = store.generate_unique_checkin_key(extra_reserved=reserved_keys)
                reserved_keys.add(key)
                planned.append((item, key))

        current = now_local()
        now_str = format_iso(current)
        created: list[CourseOut] = []
        for item, key in planned:
            course = {
                "id": store.next_course_id(),
                "title": item.title,
                "description": item.description,
                "group_id": item.group_id,
                "checkin_key": key,
                "checkin_start_time": format_iso(item.checkin_start_time),
                "auto_end_time": format_iso(item.auto_end_time),
                "defaults_initialized": False,
                "annotations": "",
                "annotations_updated_at": None,
                "created_at": now_str,
                "updated_at": now_str,
                "attendance_records": {},
            }
            store.save_course(course)
            ensure_course_started_defaults(store, course, current)
            created.append(build_course_out(store, course, current))

        return CourseBatchCreateResult(created=created, created_count=len(created))


@router.get("/{course_id}", response_model=CourseOut)
def get_course(course_id: int, store: JsonFileStore = Depends(get_store)) -> CourseOut:
    with store.lock:
        course = _get_course_or_404(store, course_id)
        return build_course_out(store, course)


@router.put("/{course_id}", response_model=CourseOut)
@router.patch("/{course_id}", response_model=CourseOut)
def update_course(
    course_id: int, payload: CourseUpdate, store: JsonFileStore = Depends(get_store)
) -> CourseOut:
    with store.lock:
        course = _get_course_or_404(store, course_id)

        new_start = (
            payload.checkin_start_time
            if payload.checkin_start_time is not None
            else parse_iso(course["checkin_start_time"])
        )
        new_end = (
            payload.auto_end_time
            if payload.auto_end_time is not None
            else parse_iso(course["auto_end_time"])
        )
        if new_end <= new_start:
            raise HTTPException(status_code=422, detail="自动终止时间必须晚于允许签入时间")

        if payload.group_id is not None and payload.group_id != course["group_id"]:
            _ensure_group_exists(store, payload.group_id)
            course["group_id"] = payload.group_id
            course["attendance_records"] = {}
            course["defaults_initialized"] = False

        if payload.title is not None:
            course["title"] = payload.title
        if payload.description is not None:
            course["description"] = payload.description
        course["checkin_start_time"] = format_iso(new_start)
        course["auto_end_time"] = format_iso(new_end)
        current = now_local()
        course["updated_at"] = format_iso(current)

        store.save_course(course)
        return build_course_out(store, course, current)


@router.delete("/{course_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_course(course_id: int, store: JsonFileStore = Depends(get_store)) -> Response:
    with store.lock:
        _get_course_or_404(store, course_id)
        store.delete_course_file(course_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{course_id}/start", response_model=CourseOut)
def manual_start_course(
    course_id: int,
    payload: CourseManualStartRequest | None = None,
    store: JsonFileStore = Depends(get_store),
) -> CourseOut:
    """Manually allow check-in immediately and update displayed check-in time."""
    with store.lock:
        course = _get_course_or_404(store, course_id)
        current = now_local()
        end_dt = parse_iso(course["auto_end_time"])

        course["checkin_start_time"] = format_iso(current)

        if payload and payload.auto_end_time is not None:
            if payload.auto_end_time <= current:
                raise HTTPException(status_code=422, detail="新的自动终止时间必须晚于当前时间")
            course["auto_end_time"] = format_iso(payload.auto_end_time)
        elif payload and payload.duration_minutes is not None:
            course["auto_end_time"] = format_iso(current + timedelta(minutes=payload.duration_minutes))
        elif end_dt <= current:
            course["auto_end_time"] = format_iso(current + timedelta(minutes=60))

        course["updated_at"] = format_iso(current)
        store.save_course(course)
        ensure_course_started_defaults(store, course, current, force_fill_missing=True)
        return build_course_out(store, course, current)


@router.post("/{course_id}/end", response_model=CourseOut)
def manual_end_course(course_id: int, store: JsonFileStore = Depends(get_store)) -> CourseOut:
    """Manually terminate check-in immediately and update displayed auto_end_time."""
    with store.lock:
        course = _get_course_or_404(store, course_id)
        current = now_local()
        start_dt = parse_iso(course["checkin_start_time"])

        course["auto_end_time"] = format_iso(current)
        if start_dt > current:
            course["checkin_start_time"] = format_iso(current)
        course["updated_at"] = format_iso(current)

        store.save_course(course)
        return build_course_out(store, course, current)


@router.post("/{course_id}/regenerate-key", response_model=CourseOut)
def regenerate_course_key(course_id: int, store: JsonFileStore = Depends(get_store)) -> CourseOut:
    with store.lock:
        course = _get_course_or_404(store, course_id)
        course["checkin_key"] = store.generate_unique_checkin_key()
        current = now_local()
        course["updated_at"] = format_iso(current)
        store.save_course(course)
        return build_course_out(store, course, current)


@router.put("/{course_id}/annotations", response_model=CourseAnnotationsOut)
def admin_update_course_annotations(
    course_id: int,
    payload: CourseAnnotationsUpdate,
    store: JsonFileStore = Depends(get_store),
) -> CourseAnnotationsOut:
    """Admin updates per-course annotations (leave reasons, class notes, etc.)."""
    with store.lock:
        course = _get_course_or_404(store, course_id)
        current = now_local()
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


# ---------- Admin Attendance Management ----------


def _build_course_attendance_detail(
    store: JsonFileStore, course: dict[str, Any]
) -> CourseAttendanceDetailOut:
    current = now_local()
    ensure_course_started_defaults(store, course, current)
    group = store.get_group(course["group_id"])
    members = group.get("members", []) if group else []
    records = course.get("attendance_records", {})
    entries, _ = build_attendance_entries_and_summary(members, records)
    return CourseAttendanceDetailOut(
        server_time=current,
        course=build_course_out(store, course, current),
        entries=entries,
    )


@router.get("/{course_id}/attendance", response_model=CourseAttendanceDetailOut)
def get_course_attendance(
    course_id: int, store: JsonFileStore = Depends(get_store)
) -> CourseAttendanceDetailOut:
    with store.lock:
        course = _get_course_or_404(store, course_id)
        return _build_course_attendance_detail(store, course)


@router.put("/{course_id}/attendance/{member_id}", response_model=CourseAttendanceDetailOut)
def admin_set_member_attendance(
    course_id: int,
    member_id: int,
    payload: AttendanceSetRequest,
    store: JsonFileStore = Depends(get_store),
) -> CourseAttendanceDetailOut:
    with store.lock:
        course = _get_course_or_404(store, course_id)
        group = _ensure_group_exists(store, course["group_id"])
        valid_ids = {m["id"] for m in group.get("members", [])}
        if member_id not in valid_ids:
            raise HTTPException(
                status_code=404, detail=f"成员 {member_id} 不属于课程 {course_id} 对应的分组"
            )

        now_str = format_iso(now_local())
        records = course.setdefault("attendance_records", {})
        key = str(member_id)
        existing = records.get(key)
        keep_ts = existing is not None and existing.get("updated_by") != "system"
        records[key] = {
            "member_id": member_id,
            "statuses": list(payload.statuses),
            "note": payload.note,
            "client_ip": existing.get("client_ip", "127.0.0.1") if existing else "127.0.0.1",
            "updated_by": "admin",
            "checked_in_at": existing["checked_in_at"] if keep_ts else now_str,
            "updated_at": now_str,
        }
        course["updated_at"] = now_str
        store.save_course(course)
        return _build_course_attendance_detail(store, course)


@router.delete("/{course_id}/attendance/{member_id}", response_model=CourseAttendanceDetailOut)
def admin_clear_member_attendance(
    course_id: int, member_id: int, store: JsonFileStore = Depends(get_store)
) -> CourseAttendanceDetailOut:
    with store.lock:
        course = _get_course_or_404(store, course_id)
        records = course.setdefault("attendance_records", {})
        if str(member_id) in records:
            del records[str(member_id)]
            course["updated_at"] = format_iso(now_local())
            store.save_course(course)
        return _build_course_attendance_detail(store, course)


@router.post("/{course_id}/attendance/batch", response_model=CourseAttendanceDetailOut)
def admin_batch_update_attendance(
    course_id: int,
    payload: AttendanceBatchUpdateRequest,
    store: JsonFileStore = Depends(get_store),
) -> CourseAttendanceDetailOut:
    with store.lock:
        course = _get_course_or_404(store, course_id)
        group = _ensure_group_exists(store, course["group_id"])
        valid_member_ids = {m["id"] for m in group.get("members", [])}

        for item in payload.records:
            if item.member_id not in valid_member_ids:
                raise HTTPException(
                    status_code=404,
                    detail=f"成员 {item.member_id} 不属于课程 {course_id} 对应的分组",
                )

        now_str = format_iso(now_local())
        records = course.setdefault("attendance_records", {})
        for item in payload.records:
            key = str(item.member_id)
            existing = records.get(key)
            keep_ts = existing is not None and existing.get("updated_by") != "system"
            records[key] = {
                "member_id": item.member_id,
                "statuses": list(item.statuses),
                "note": item.note,
                "client_ip": existing.get("client_ip", "127.0.0.1") if existing else "127.0.0.1",
                "updated_by": "admin",
                "checked_in_at": existing["checked_in_at"] if keep_ts else now_str,
                "updated_at": now_str,
            }

        if payload.mark_unmarked_absent:
            for mid in valid_member_ids:
                key = str(mid)
                if key not in records:
                    records[key] = {
                        "member_id": mid,
                        "statuses": ["absent"],
                        "note": "",
                        "client_ip": "127.0.0.1",
                        "updated_by": "admin",
                        "checked_in_at": now_str,
                        "updated_at": now_str,
                    }

        course["updated_at"] = now_str
        store.save_course(course)
        return _build_course_attendance_detail(store, course)
