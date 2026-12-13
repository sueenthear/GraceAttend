"""Group and Group Member CRUD + Batch APIs (localhost only, backed by Data/groups/group_*.json)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from graceattend.schemas import (
    GroupBatchCreate,
    GroupBatchCreateResult,
    GroupCreate,
    GroupDetailOut,
    GroupOut,
    GroupUpdate,
    MemberBatchCreate,
    MemberBatchCreateResult,
    MemberBatchDelete,
    MemberBatchDeleteResult,
    MemberCreate,
    MemberOut,
    MemberUpdate,
)
from graceattend.services import (
    build_group_detail_out,
    build_group_out,
    build_member_out,
    compute_course_status,
    ensure_course_started_defaults,
)
from graceattend.storage import JsonFileStore, format_iso, get_store, now_local

router = APIRouter(prefix="/api/groups", tags=["groups"])


def _get_group_or_404(store: JsonFileStore, group_id: int) -> dict[str, Any]:
    group = store.get_group(group_id)
    if group is None:
        raise HTTPException(status_code=404, detail=f"分组 {group_id} 不存在")
    return group


@router.get("", response_model=list[GroupOut])
def list_groups(
    search: str | None = Query(default=None, description="按分组名称或描述模糊搜索"),
    store: JsonFileStore = Depends(get_store),
) -> list[GroupOut]:
    with store.lock:
        groups = store.list_groups()
        if search:
            kw = search.strip().lower()
            groups = [
                g
                for g in groups
                if kw in g["name"].lower() or kw in g.get("description", "").lower()
            ]
        return [build_group_out(store, g) for g in groups]


@router.post("", response_model=GroupDetailOut, status_code=status.HTTP_201_CREATED)
def create_group(
    payload: GroupCreate, store: JsonFileStore = Depends(get_store)
) -> GroupDetailOut:
    with store.lock:
        if store.get_group_by_name(payload.name) is not None:
            raise HTTPException(status_code=409, detail=f"分组名称 '{payload.name}' 已存在")

        now_str = format_iso(now_local())
        gid = store.next_group_id()

        members: list[dict[str, Any]] = []
        seen_keys: set[tuple[str, str]] = set()
        for m in payload.members:
            key = (m.name, m.member_code)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            members.append(
                {
                    "id": store.next_member_id(),
                    "group_id": gid,
                    "name": m.name,
                    "member_code": m.member_code,
                    "note": m.note,
                    "created_at": now_str,
                    "updated_at": now_str,
                }
            )

        group = {
            "id": gid,
            "name": payload.name,
            "description": payload.description,
            "created_at": now_str,
            "updated_at": now_str,
            "members": members,
        }
        store.save_group(group)
        return build_group_detail_out(store, group)


@router.post("/batch", response_model=GroupBatchCreateResult, status_code=status.HTTP_201_CREATED)
def batch_create_groups(
    payload: GroupBatchCreate, store: JsonFileStore = Depends(get_store)
) -> GroupBatchCreateResult:
    with store.lock:
        existing_names = {g["name"] for g in store.list_groups()}
        to_create: list[GroupCreate] = []
        skipped_names: list[str] = []
        batch_seen_names: set[str] = set()

        for item in payload.groups:
            if item.name in existing_names or item.name in batch_seen_names:
                if payload.on_duplicate == "skip":
                    skipped_names.append(item.name)
                    continue
                raise HTTPException(status_code=409, detail=f"分组名称 '{item.name}' 已存在")
            batch_seen_names.add(item.name)
            to_create.append(item)

        created_groups: list[dict[str, Any]] = []
        now_str = format_iso(now_local())
        for item in to_create:
            gid = store.next_group_id()
            members: list[dict[str, Any]] = []
            seen_keys: set[tuple[str, str]] = set()
            for m in item.members:
                key = (m.name, m.member_code)
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                members.append(
                    {
                        "id": store.next_member_id(),
                        "group_id": gid,
                        "name": m.name,
                        "member_code": m.member_code,
                        "note": m.note,
                        "created_at": now_str,
                        "updated_at": now_str,
                    }
                )
            group = {
                "id": gid,
                "name": item.name,
                "description": item.description,
                "created_at": now_str,
                "updated_at": now_str,
                "members": members,
            }
            store.save_group(group)
            created_groups.append(group)

        return GroupBatchCreateResult(
            created=[build_group_detail_out(store, g) for g in created_groups],
            skipped_names=skipped_names,
            created_count=len(created_groups),
            skipped_count=len(skipped_names),
        )


@router.get("/{group_id}", response_model=GroupDetailOut)
def get_group(group_id: int, store: JsonFileStore = Depends(get_store)) -> GroupDetailOut:
    with store.lock:
        group = _get_group_or_404(store, group_id)
        return build_group_detail_out(store, group)


@router.put("/{group_id}", response_model=GroupDetailOut)
@router.patch("/{group_id}", response_model=GroupDetailOut)
def update_group(
    group_id: int, payload: GroupUpdate, store: JsonFileStore = Depends(get_store)
) -> GroupDetailOut:
    with store.lock:
        group = _get_group_or_404(store, group_id)

        if payload.name is not None and payload.name != group["name"]:
            dup = store.get_group_by_name(payload.name)
            if dup is not None and dup["id"] != group_id:
                raise HTTPException(status_code=409, detail=f"分组名称 '{payload.name}' 已存在")
            group["name"] = payload.name

        if payload.description is not None:
            group["description"] = payload.description

        group["updated_at"] = format_iso(now_local())
        store.save_group(group)
        return build_group_detail_out(store, group)


@router.delete("/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_group(
    group_id: int,
    force: bool = Query(
        default=False,
        description="当分组下有关联课程时，传 force=true 将级联删除关联课程文件及签到记录",
    ),
    store: JsonFileStore = Depends(get_store),
) -> Response:
    with store.lock:
        group = _get_group_or_404(store, group_id)
        bound_courses = store.list_courses_by_group(group_id)
        if bound_courses and not force:
            raise HTTPException(
                status_code=409,
                detail=f"分组 '{group['name']}' 下存在 {len(bound_courses)} 个关联课程，如需强制删除请传入 force=true",
            )
        for course in bound_courses:
            store.delete_course_file(course["id"])
        store.delete_group_file(group_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------- Group Members Endpoints ----------


@router.get("/{group_id}/members", response_model=list[MemberOut])
def list_group_members(
    group_id: int,
    search: str | None = Query(default=None, description="按姓名、编号或备注模糊搜索"),
    store: JsonFileStore = Depends(get_store),
) -> list[MemberOut]:
    with store.lock:
        group = _get_group_or_404(store, group_id)
        members = list(group.get("members", []))
        if search:
            kw = search.strip().lower()
            members = [
                m
                for m in members
                if kw in m["name"].lower()
                or kw in m.get("member_code", "").lower()
                or kw in m.get("note", "").lower()
            ]
        return [build_member_out(m) for m in members]


@router.post("/{group_id}/members", response_model=MemberOut, status_code=status.HTTP_201_CREATED)
def add_member(
    group_id: int, payload: MemberCreate, store: JsonFileStore = Depends(get_store)
) -> MemberOut:
    with store.lock:
        group = _get_group_or_404(store, group_id)
        members = group.setdefault("members", [])
        for m in members:
            if m["name"] == payload.name and m.get("member_code", "") == payload.member_code:
                raise HTTPException(
                    status_code=409,
                    detail=f"该分组内已存在相同成员：{payload.name} ({payload.member_code or '无编号'})",
                )

        now_str = format_iso(now_local())
        member = {
            "id": store.next_member_id(),
            "group_id": group_id,
            "name": payload.name,
            "member_code": payload.member_code,
            "note": payload.note,
            "created_at": now_str,
            "updated_at": now_str,
        }
        members.append(member)
        group["updated_at"] = now_str
        store.save_group(group)
        for course in store.list_courses_by_group(group_id):
            if compute_course_status(course) == "in_progress":
                ensure_course_started_defaults(store, course, force_fill_missing=True)
        return build_member_out(member)


@router.post(
    "/{group_id}/members/batch",
    response_model=MemberBatchCreateResult,
    status_code=status.HTTP_201_CREATED,
)
def batch_add_members(
    group_id: int, payload: MemberBatchCreate, store: JsonFileStore = Depends(get_store)
) -> MemberBatchCreateResult:
    with store.lock:
        group = _get_group_or_404(store, group_id)
        members = group.setdefault("members", [])
        existing_keys = {(m["name"], m.get("member_code", "")) for m in members}

        to_add: list[MemberCreate] = []
        skipped_items: list[MemberCreate] = []
        for item in payload.members:
            key = (item.name, item.member_code)
            if key in existing_keys:
                if payload.on_duplicate == "skip":
                    skipped_items.append(item)
                    continue
                raise HTTPException(
                    status_code=409,
                    detail=f"该分组内已存在相同成员：{item.name} ({item.member_code or '无编号'})",
                )
            existing_keys.add(key)
            to_add.append(item)

        now_str = format_iso(now_local())
        created_objs: list[dict[str, Any]] = []
        for item in to_add:
            member = {
                "id": store.next_member_id(),
                "group_id": group_id,
                "name": item.name,
                "member_code": item.member_code,
                "note": item.note,
                "created_at": now_str,
                "updated_at": now_str,
            }
            members.append(member)
            created_objs.append(member)

        if created_objs:
            group["updated_at"] = now_str
            store.save_group(group)
            for course in store.list_courses_by_group(group_id):
                if compute_course_status(course) == "in_progress":
                    ensure_course_started_defaults(store, course, force_fill_missing=True)

        return MemberBatchCreateResult(
            created=[build_member_out(m) for m in created_objs],
            skipped=skipped_items,
            created_count=len(created_objs),
            skipped_count=len(skipped_items),
        )


@router.put("/{group_id}/members/{member_id}", response_model=MemberOut)
@router.patch("/{group_id}/members/{member_id}", response_model=MemberOut)
def update_member(
    group_id: int,
    member_id: int,
    payload: MemberUpdate,
    store: JsonFileStore = Depends(get_store),
) -> MemberOut:
    with store.lock:
        group = _get_group_or_404(store, group_id)
        members = group.get("members", [])
        target = next((m for m in members if m["id"] == member_id), None)
        if target is None:
            raise HTTPException(status_code=404, detail=f"分组 {group_id} 中不存在成员 {member_id}")

        new_name = payload.name if payload.name is not None else target["name"]
        new_code = (
            payload.member_code if payload.member_code is not None else target.get("member_code", "")
        )

        for m in members:
            if m["id"] != member_id and m["name"] == new_name and m.get("member_code", "") == new_code:
                raise HTTPException(
                    status_code=409,
                    detail=f"该分组内已存在相同成员：{new_name} ({new_code or '无编号'})",
                )

        now_str = format_iso(now_local())
        target["name"] = new_name
        target["member_code"] = new_code
        if payload.note is not None:
            target["note"] = payload.note
        target["updated_at"] = now_str
        group["updated_at"] = now_str
        store.save_group(group)
        return build_member_out(target)


@router.delete("/{group_id}/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_member(
    group_id: int, member_id: int, store: JsonFileStore = Depends(get_store)
) -> Response:
    with store.lock:
        group = _get_group_or_404(store, group_id)
        members = group.get("members", [])
        new_members = [m for m in members if m["id"] != member_id]
        if len(new_members) == len(members):
            raise HTTPException(status_code=404, detail=f"分组 {group_id} 中不存在成员 {member_id}")

        group["members"] = new_members
        group["updated_at"] = format_iso(now_local())
        store.save_group(group)
        store.remove_member_attendance_for_group(group_id, {member_id})
        return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{group_id}/members/batch-delete", response_model=MemberBatchDeleteResult)
def batch_delete_members(
    group_id: int, payload: MemberBatchDelete, store: JsonFileStore = Depends(get_store)
) -> MemberBatchDeleteResult:
    with store.lock:
        group = _get_group_or_404(store, group_id)
        id_set = set(payload.member_ids)
        members = group.get("members", [])
        deleted_ids = [m["id"] for m in members if m["id"] in id_set]
        if deleted_ids:
            group["members"] = [m for m in members if m["id"] not in id_set]
            group["updated_at"] = format_iso(now_local())
            store.save_group(group)
            store.remove_member_attendance_for_group(group_id, set(deleted_ids))
        return MemberBatchDeleteResult(deleted_ids=deleted_ids, deleted_count=len(deleted_ids))
