"""Domain services for course status calculation and attendance aggregation over JSON files."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from graceattend.schemas import (
    COURSE_STATUS_LABEL_MAP,
    STATUS_LABEL_MAP,
    AttendanceEntryOut,
    AttendanceSummary,
    CourseOut,
    CourseStatus,
    GroupDetailOut,
    GroupOut,
    MemberOut,
    normalize_attendance_statuses,
)
from graceattend.storage import JsonFileStore, format_iso, now_local, parse_iso


def compute_course_status(
    course: dict[str, Any], current_time: datetime | None = None
) -> CourseStatus:
    """Compute course lifecycle category from its check-in window."""
    now = current_time or now_local()
    start_dt = parse_iso(course["checkin_start_time"])
    end_dt = parse_iso(course["auto_end_time"])
    if now >= end_dt:
        return "ended"
    if now >= start_dt:
        return "in_progress"
    return "not_started"


def ensure_course_started_defaults(
    store: JsonFileStore,
    course: dict[str, Any],
    current_time: datetime | None = None,
    *,
    force_fill_missing: bool = False,
) -> bool:
    """When a course has started (in_progress/ended), default all unrecorded members to 'absent'.

    Persists changes directly into Data/courses/course_{id}.json.
    """
    current = current_time or now_local()
    status = compute_course_status(course, current)
    if status == "not_started":
        return False

    if course.get("defaults_initialized") and not force_fill_missing:
        return False

    group = store.get_group(course["group_id"])
    members = group.get("members", []) if group else []
    records = course.setdefault("attendance_records", {})
    now_str = format_iso(current)
    default_time = course["checkin_start_time"]

    changed = not bool(course.get("defaults_initialized"))
    for member in members:
        key = str(member["id"])
        if key not in records:
            records[key] = {
                "member_id": member["id"],
                "statuses": ["absent"],
                "note": "",
                "client_ip": "",
                "updated_by": "system",
                "checked_in_at": default_time,
                "updated_at": now_str,
            }
            changed = True

    course["defaults_initialized"] = True
    if changed:
        store.save_course(course)
    return changed


def build_attendance_entries_and_summary(
    members: list[dict[str, Any]],
    attendance_records: dict[str, dict[str, Any]],
) -> tuple[list[AttendanceEntryOut], AttendanceSummary]:
    """Combine group roster and course attendance_records into entries and summary metrics."""
    entries: list[AttendanceEntryOut] = []
    marked_count = 0
    unmarked_count = 0
    normal_count = 0
    late_only_count = 0
    early_leave_only_count = 0
    late_and_early_leave_count = 0
    leave_count = 0
    absent_marked_count = 0

    for member in members:
        mid = member["id"]
        rec = attendance_records.get(str(mid))
        if rec is None:
            unmarked_count += 1
            entries.append(
                AttendanceEntryOut(
                    member_id=mid,
                    name=member["name"],
                    member_code=member.get("member_code", ""),
                    member_note=member.get("note", ""),
                    marked=False,
                    statuses=[],
                    status_labels=[],
                    note="",
                    checked_in_at=None,
                    updated_by=None,
                )
            )
            continue

        marked_count += 1
        flags = normalize_attendance_statuses(rec.get("statuses", []))
        flag_set = set(flags)
        if flag_set == {"normal"}:
            normal_count += 1
        elif flag_set == {"late"}:
            late_only_count += 1
        elif flag_set == {"early_leave"}:
            early_leave_only_count += 1
        elif flag_set == {"late", "early_leave"}:
            late_and_early_leave_count += 1
        elif flag_set == {"leave"}:
            leave_count += 1
        elif flag_set == {"absent"}:
            absent_marked_count += 1

        entries.append(
            AttendanceEntryOut(
                member_id=mid,
                name=member["name"],
                member_code=member.get("member_code", ""),
                member_note=member.get("note", ""),
                marked=True,
                statuses=flags,
                status_labels=[STATUS_LABEL_MAP[f] for f in flags],
                note=rec.get("note", ""),
                checked_in_at=parse_iso(rec["checked_in_at"]) if rec.get("checked_in_at") else None,
                updated_by=rec.get("updated_by"),
            )
        )

    summary = AttendanceSummary(
        total_members=len(members),
        marked_count=marked_count,
        unmarked_count=unmarked_count,
        normal_count=normal_count,
        late_only_count=late_only_count,
        early_leave_only_count=early_leave_only_count,
        late_and_early_leave_count=late_and_early_leave_count,
        late_total_count=late_only_count + late_and_early_leave_count,
        early_leave_total_count=early_leave_only_count + late_and_early_leave_count,
        leave_count=leave_count,
        absent_marked_count=absent_marked_count,
        absent_effective_count=absent_marked_count + unmarked_count,
    )
    return entries, summary


def build_course_out(
    store: JsonFileStore, course: dict[str, Any], current_time: datetime | None = None
) -> CourseOut:
    current = current_time or now_local()
    ensure_course_started_defaults(store, course, current)
    status = compute_course_status(course, current)
    group = store.get_group(course["group_id"])
    members = group.get("members", []) if group else []
    records = course.get("attendance_records", {})
    _, summary = build_attendance_entries_and_summary(members, records)

    return CourseOut(
        id=course["id"],
        title=course["title"],
        description=course.get("description", ""),
        group_id=course["group_id"],
        group_name=group["name"] if group else "",
        checkin_key=course["checkin_key"],
        checkin_start_time=parse_iso(course["checkin_start_time"]),
        auto_end_time=parse_iso(course["auto_end_time"]),
        status=status,
        status_label=COURSE_STATUS_LABEL_MAP[status],
        annotations=course.get("annotations", ""),
        annotations_updated_at=(
            parse_iso(course["annotations_updated_at"])
            if course.get("annotations_updated_at")
            else None
        ),
        attendance_summary=summary,
        created_at=parse_iso(course["created_at"]),
        updated_at=parse_iso(course["updated_at"]),
    )


def build_member_out(member: dict[str, Any]) -> MemberOut:
    return MemberOut(
        id=member["id"],
        group_id=member["group_id"],
        name=member["name"],
        member_code=member.get("member_code", ""),
        note=member.get("note", ""),
        created_at=parse_iso(member["created_at"]),
        updated_at=parse_iso(member["updated_at"]),
    )


def build_group_out(store: JsonFileStore, group: dict[str, Any]) -> GroupOut:
    course_count = len(store.list_courses_by_group(group["id"]))
    return GroupOut(
        id=group["id"],
        name=group["name"],
        description=group.get("description", ""),
        member_count=len(group.get("members", [])),
        course_count=course_count,
        created_at=parse_iso(group["created_at"]),
        updated_at=parse_iso(group["updated_at"]),
    )


def build_group_detail_out(store: JsonFileStore, group: dict[str, Any]) -> GroupDetailOut:
    base = build_group_out(store, group)
    return GroupDetailOut(
        **base.model_dump(),
        members=[build_member_out(m) for m in group.get("members", [])],
    )
