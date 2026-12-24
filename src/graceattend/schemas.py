"""Pydantic schemas and validation rules for GraceAttend APIs."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

AttendanceFlag = Literal["normal", "late", "early_leave", "leave", "absent"]
CourseStatus = Literal["not_started", "in_progress", "ended"]

STATUS_ALIAS_MAP: dict[str, AttendanceFlag] = {
    "normal": "normal",
    "正常": "normal",
    "late": "late",
    "迟到": "late",
    "early_leave": "early_leave",
    "早退": "early_leave",
    "leave": "leave",
    "请假": "leave",
    "absent": "absent",
    "缺勤": "absent",
}

STATUS_LABEL_MAP: dict[AttendanceFlag, str] = {
    "normal": "正常",
    "late": "迟到",
    "early_leave": "早退",
    "leave": "请假",
    "absent": "缺勤",
}

COURSE_STATUS_LABEL_MAP: dict[CourseStatus, str] = {
    "not_started": "未开始",
    "in_progress": "进行中",
    "ended": "已结束",
}

STATUS_ORDER: dict[AttendanceFlag, int] = {
    "normal": 0,
    "late": 1,
    "early_leave": 2,
    "leave": 3,
    "absent": 4,
}


def normalize_local_datetime(value: datetime) -> datetime:
    """Convert timezone-aware datetimes to local naive time and strip microseconds."""
    if value.tzinfo is not None:
        value = value.astimezone().replace(tzinfo=None)
    return value.replace(microsecond=0)


def normalize_attendance_statuses(raw_statuses: list[str]) -> list[AttendanceFlag]:
    """Validate and canonicalize attendance status combinations.

    Rules:
    - Must contain at least one valid status.
    - 'normal' is exclusive.
    - 'absent' is exclusive.
    - 'late' and 'early_leave' can be selected alone or together.
    """
    if not raw_statuses:
        raise ValueError("statuses 不能为空，至少需要指定一个状态")

    parsed: list[AttendanceFlag] = []
    for item in raw_statuses:
        key = item.strip()
        if key not in STATUS_ALIAS_MAP:
            raise ValueError(
                f"无效的签到状态 '{item}'，仅支持: normal(正常), late(迟到), early_leave(早退), leave(请假), absent(缺勤)"
            )
        flag = STATUS_ALIAS_MAP[key]
        if flag not in parsed:
            parsed.append(flag)

    flag_set = set(parsed)
    if "normal" in flag_set and len(flag_set) > 1:
        raise ValueError("状态 'normal'(正常) 不能与其他状态同时选择")
    if "leave" in flag_set and len(flag_set) > 1:
        raise ValueError("状态 'leave'(请假) 不能与其他状态同时选择")
    if "absent" in flag_set and len(flag_set) > 1:
        raise ValueError("状态 'absent'(缺勤) 不能与其他状态同时选择")

    return sorted(parsed, key=lambda f: STATUS_ORDER[f])


# ---------- Member Schemas ----------


class MemberBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=120, description="成员姓名")
    member_code: str = Field(default="", max_length=80, description="学号/工号/编号（可选）")
    note: str = Field(default="", max_length=500, description="备注（可选）")

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("成员姓名不能为空")
        return cleaned

    @field_validator("member_code", "note")
    @classmethod
    def strip_optional(cls, v: str) -> str:
        return v.strip()


class MemberCreate(MemberBase):
    pass


class MemberUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    member_code: str | None = Field(default=None, max_length=80)
    note: str | None = Field(default=None, max_length=500)

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("成员姓名不能为空")
        return cleaned

    @field_validator("member_code", "note")
    @classmethod
    def strip_optional(cls, v: str | None) -> str | None:
        return v.strip() if v is not None else None


class MemberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    group_id: int
    name: str
    member_code: str
    note: str
    created_at: datetime
    updated_at: datetime


class MemberBatchCreate(BaseModel):
    members: list[MemberCreate] = Field(..., min_length=1, description="批量添加的成员列表")
    on_duplicate: Literal["skip", "error"] = Field(
        default="skip",
        description="遇到同分组内同名同编号重复成员时的处理方式：skip(跳过) 或 error(报错)",
    )


class MemberBatchCreateResult(BaseModel):
    created: list[MemberOut]
    skipped: list[MemberCreate]
    created_count: int
    skipped_count: int


class MemberBatchDelete(BaseModel):
    member_ids: list[int] = Field(..., min_length=1, description="要删除的成员 ID 列表")


class MemberBatchDeleteResult(BaseModel):
    deleted_ids: list[int]
    deleted_count: int


# ---------- Group Schemas ----------


class GroupCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120, description="分组名称")
    description: str = Field(default="", max_length=1000, description="分组描述（可选）")
    members: list[MemberCreate] = Field(
        default_factory=list, description="可选：创建分组时一并导入的成员列表"
    )

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("分组名称不能为空")
        return cleaned

    @field_validator("description")
    @classmethod
    def strip_desc(cls, v: str) -> str:
        return v.strip()


class GroupUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("分组名称不能为空")
        return cleaned

    @field_validator("description")
    @classmethod
    def strip_desc(cls, v: str | None) -> str | None:
        return v.strip() if v is not None else None


class GroupOut(BaseModel):
    id: int
    name: str
    description: str
    member_count: int
    course_count: int
    created_at: datetime
    updated_at: datetime


class GroupDetailOut(GroupOut):
    members: list[MemberOut]


class GroupBatchCreate(BaseModel):
    groups: list[GroupCreate] = Field(..., min_length=1, description="批量创建的分组列表")
    on_duplicate: Literal["skip", "error"] = Field(
        default="error",
        description="遇到同名分组时的处理方式：error(报错) 或 skip(跳过)",
    )


class GroupBatchCreateResult(BaseModel):
    created: list[GroupDetailOut]
    skipped_names: list[str]
    created_count: int
    skipped_count: int


# ---------- Attendance & Summary Schemas ----------


class AttendanceSummary(BaseModel):
    total_members: int
    marked_count: int
    unmarked_count: int
    normal_count: int
    late_only_count: int
    early_leave_only_count: int
    late_and_early_leave_count: int
    late_total_count: int
    early_leave_total_count: int
    leave_count: int
    absent_marked_count: int
    absent_effective_count: int


class AttendanceEntryOut(BaseModel):
    member_id: int
    name: str
    member_code: str
    member_note: str
    marked: bool
    statuses: list[AttendanceFlag]
    status_labels: list[str]
    note: str
    checked_in_at: datetime | None
    updated_by: str | None


class AttendanceSetRequest(BaseModel):
    statuses: list[str] = Field(
        default_factory=lambda: ["normal"],
        description="状态列表：['normal'] / ['late'] / ['early_leave'] / ['late','early_leave'] / ['absent']",
    )
    note: str = Field(default="", max_length=500, description="签到备注（可选）")

    @field_validator("statuses")
    @classmethod
    def validate_statuses(cls, v: list[str]) -> list[AttendanceFlag]:
        return normalize_attendance_statuses(v)

    @field_validator("note")
    @classmethod
    def strip_note(cls, v: str) -> str:
        return v.strip()


class AttendanceBatchItem(BaseModel):
    member_id: int
    statuses: list[str] = Field(default_factory=lambda: ["normal"])
    note: str = Field(default="", max_length=500)

    @field_validator("statuses")
    @classmethod
    def validate_statuses(cls, v: list[str]) -> list[AttendanceFlag]:
        return normalize_attendance_statuses(v)

    @field_validator("note")
    @classmethod
    def strip_note(cls, v: str) -> str:
        return v.strip()


class AttendanceBatchUpdateRequest(BaseModel):
    records: list[AttendanceBatchItem] = Field(default_factory=list)
    mark_unmarked_absent: bool = Field(
        default=False,
        description="为 true 时，将当前课程中所有尚未签到的成员批量标记为 absent(缺勤)",
    )


# ---------- Course Schemas ----------


class CourseCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=160, description="课程名称")
    description: str = Field(default="", max_length=1000, description="课程说明（可选）")
    group_id: int = Field(..., gt=0, description="关联分组 ID")
    checkin_start_time: datetime = Field(..., description="允许签入时间 (ISO 8601 本地时间)")
    auto_end_time: datetime = Field(..., description="自动终止时间 (ISO 8601 本地时间)")
    checkin_key: str | None = Field(
        default=None,
        min_length=4,
        max_length=32,
        description="可选：自定义签到 key；不传则自动生成 8 位唯一 key",
    )

    @field_validator("title")
    @classmethod
    def strip_title(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("课程名称不能为空")
        return cleaned

    @field_validator("description")
    @classmethod
    def strip_desc(cls, v: str) -> str:
        return v.strip()

    @field_validator("checkin_key")
    @classmethod
    def normalize_key(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip().upper()
        if not cleaned:
            return None
        return cleaned

    @field_validator("checkin_start_time", "auto_end_time")
    @classmethod
    def normalize_dt(cls, v: datetime) -> datetime:
        return normalize_local_datetime(v)

    @model_validator(mode="after")
    def check_time_range(self) -> CourseCreate:
        if self.auto_end_time <= self.checkin_start_time:
            raise ValueError("自动终止时间必须晚于允许签入时间")
        return self


class CourseUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=1000)
    group_id: int | None = Field(default=None, gt=0)
    checkin_start_time: datetime | None = None
    auto_end_time: datetime | None = None

    @field_validator("title")
    @classmethod
    def strip_title(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("课程名称不能为空")
        return cleaned

    @field_validator("description")
    @classmethod
    def strip_desc(cls, v: str | None) -> str | None:
        return v.strip() if v is not None else None

    @field_validator("checkin_start_time", "auto_end_time")
    @classmethod
    def normalize_dt(cls, v: datetime | None) -> datetime | None:
        return normalize_local_datetime(v) if v is not None else None


class CourseManualStartRequest(BaseModel):
    auto_end_time: datetime | None = Field(
        default=None,
        description="可选：手动允许签入时同步设置新的自动终止时间",
    )
    duration_minutes: int | None = Field(
        default=None,
        gt=0,
        le=1440,
        description="可选：从当前时间起持续的分钟数（未提供 auto_end_time 时生效）",
    )

    @field_validator("auto_end_time")
    @classmethod
    def normalize_dt(cls, v: datetime | None) -> datetime | None:
        return normalize_local_datetime(v) if v is not None else None


class CourseAnnotationsUpdate(BaseModel):
    annotations: str = Field(default="", max_length=8000, description="课程批注文本（可记录请假原因与课堂琐事）")


class CourseAnnotationsOut(BaseModel):
    course_id: int
    annotations: str
    annotations_updated_at: datetime | None


class CourseOut(BaseModel):
    id: int
    title: str
    description: str
    group_id: int
    group_name: str
    checkin_key: str
    checkin_start_time: datetime
    auto_end_time: datetime
    status: CourseStatus
    status_label: str
    annotations: str = ""
    annotations_updated_at: datetime | None = None
    attendance_summary: AttendanceSummary
    created_at: datetime
    updated_at: datetime


class CourseListResponse(BaseModel):
    server_time: datetime
    counts: dict[str, int]
    items: list[CourseOut]


class CourseBatchCreate(BaseModel):
    courses: list[CourseCreate] = Field(..., min_length=1, description="批量创建的课程列表")


class CourseBatchCreateResult(BaseModel):
    created: list[CourseOut]
    created_count: int


class CourseAttendanceDetailOut(BaseModel):
    server_time: datetime
    course: CourseOut
    entries: list[AttendanceEntryOut]


# ---------- Public Attend Schemas ----------


class AttendCourseView(BaseModel):
    server_time: datetime
    course_id: int
    title: str
    description: str
    group_name: str
    checkin_key: str
    checkin_start_time: datetime
    auto_end_time: datetime
    status: CourseStatus
    status_label: str
    can_checkin: bool
    annotations: str = ""
    annotations_updated_at: datetime | None = None
    attendance_summary: AttendanceSummary
    members: list[AttendanceEntryOut]


class AttendCheckinRequest(BaseModel):
    member_id: int = Field(..., gt=0, description="签到成员 ID")
    statuses: list[str] = Field(
        default_factory=lambda: ["normal"],
        description="状态列表：['normal'] / ['late'] / ['early_leave'] / ['late','early_leave'] / ['absent']",
    )
    note: str = Field(default="", max_length=500, description="备注（可选）")

    @field_validator("statuses")
    @classmethod
    def validate_statuses(cls, v: list[str]) -> list[AttendanceFlag]:
        return normalize_attendance_statuses(v)

    @field_validator("note")
    @classmethod
    def strip_note(cls, v: str) -> str:
        return v.strip()


class AttendCheckinResponse(BaseModel):
    server_time: datetime
    entry: AttendanceEntryOut
    attendance_summary: AttendanceSummary


# ---------- Advice (Suggestions) Schemas ----------

AdviceStatus = Literal["pending", "reviewed", "adopted"]

ADVICE_STATUS_LABEL_MAP: dict[AdviceStatus, str] = {
    "pending": "待查看",
    "reviewed": "已阅",
    "adopted": "已采纳",
}


class AdviceCreate(BaseModel):
    is_anonymous: bool = Field(default=True, description="是否匿名提交")
    author_name: str = Field(default="", max_length=80, description="实名提交时的姓名")
    contact: str = Field(default="", max_length=120, description="可选：联系方式或所属团契/小组")
    category: str = Field(default="功能建议", min_length=1, max_length=40, description="建议分类")
    content: str = Field(..., min_length=2, max_length=2000, description="改良建议正文")

    @field_validator("author_name", "contact", "category", "content")
    @classmethod
    def strip_fields(cls, v: str) -> str:
        return v.strip()

    @model_validator(mode="after")
    def validate_advice(self) -> AdviceCreate:
        if len(self.content) < 2:
            raise ValueError("建议内容请至少填写 2 个字")
        if self.is_anonymous:
            self.author_name = ""
            self.contact = ""
        elif not self.author_name:
            raise ValueError("实名提交请填写您的姓名")
        return self


class AdviceAdminUpdate(BaseModel):
    status: AdviceStatus | None = None
    admin_note: str | None = Field(default=None, max_length=1000)

    @field_validator("admin_note")
    @classmethod
    def strip_note(cls, v: str | None) -> str | None:
        return v.strip() if v is not None else None


class AdviceOut(BaseModel):
    id: int
    is_anonymous: bool
    author_name: str
    contact: str
    category: str
    content: str
    status: AdviceStatus
    status_label: str
    admin_note: str
    client_ip: str
    created_at: datetime
    updated_at: datetime


class AdviceListResponse(BaseModel):
    counts: dict[str, int]
    items: list[AdviceOut]
