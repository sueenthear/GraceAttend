"""Public LAN Advice submission (/api/advice) and Admin Advice management (/api/admin/advices)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status

from graceattend.schemas import (
    ADVICE_STATUS_LABEL_MAP,
    AdviceAdminUpdate,
    AdviceCreate,
    AdviceListResponse,
    AdviceOut,
    AdviceStatus,
)
from graceattend.storage import JsonFileStore, get_store, parse_iso

router = APIRouter(tags=["advice"])


def _build_advice_out(raw: dict[str, Any]) -> AdviceOut:
    st: AdviceStatus = raw.get("status", "pending")
    if st not in ADVICE_STATUS_LABEL_MAP:
        st = "pending"
    return AdviceOut(
        id=int(raw["id"]),
        is_anonymous=bool(raw.get("is_anonymous", True)),
        author_name=str(raw.get("author_name", "")),
        contact=str(raw.get("contact", "")),
        category=str(raw.get("category", "功能建议")),
        content=str(raw.get("content", "")),
        status=st,
        status_label=ADVICE_STATUS_LABEL_MAP[st],
        admin_note=str(raw.get("admin_note", "")),
        client_ip=str(raw.get("client_ip", "")),
        created_at=parse_iso(raw["created_at"]),
        updated_at=parse_iso(raw["updated_at"]),
    )


# ---------- Public LAN Submission ----------


@router.post("/api/advice", response_model=AdviceOut, status_code=status.HTTP_201_CREATED)
@router.post("/api/advice/", response_model=AdviceOut, status_code=status.HTTP_201_CREATED, include_in_schema=False)
def submit_advice(
    payload: AdviceCreate,
    request: Request,
    store: JsonFileStore = Depends(get_store),
) -> AdviceOut:
    """Submit an anonymous or named improvement suggestion from LAN /advice page."""
    client_ip = request.client.host if request.client else ""
    record = store.add_advice(
        {
            "is_anonymous": payload.is_anonymous,
            "author_name": payload.author_name,
            "contact": payload.contact,
            "category": payload.category,
            "content": payload.content,
            "client_ip": client_ip,
        }
    )
    return _build_advice_out(record)


# ---------- Admin Management (Protected by Admin Access Policy + Admin Token) ----------


@router.get("/api/admin/advices", response_model=AdviceListResponse)
def list_advices(
    advice_status: AdviceStatus | None = Query(default=None, alias="status"),
    category: str | None = Query(default=None),
    anonymous: bool | None = Query(default=None),
    search: str | None = Query(default=None),
    store: JsonFileStore = Depends(get_store),
) -> AdviceListResponse:
    all_raw = store.list_advices()
    all_items = [_build_advice_out(r) for r in all_raw]

    counts = {
        "all": len(all_items),
        "pending": sum(1 for x in all_items if x.status == "pending"),
        "reviewed": sum(1 for x in all_items if x.status == "reviewed"),
        "adopted": sum(1 for x in all_items if x.status == "adopted"),
    }

    filtered = all_items
    if advice_status is not None:
        filtered = [x for x in filtered if x.status == advice_status]
    if category:
        filtered = [x for x in filtered if x.category == category]
    if anonymous is not None:
        filtered = [x for x in filtered if x.is_anonymous == anonymous]
    if search:
        kw = search.strip().lower()
        filtered = [
            x
            for x in filtered
            if kw in x.content.lower()
            or kw in x.author_name.lower()
            or kw in x.contact.lower()
            or kw in x.category.lower()
            or kw in x.admin_note.lower()
        ]

    return AdviceListResponse(counts=counts, items=filtered)


@router.patch("/api/admin/advices/{advice_id}", response_model=AdviceOut)
@router.put("/api/admin/advices/{advice_id}", response_model=AdviceOut)
def update_advice(
    advice_id: int,
    payload: AdviceAdminUpdate,
    store: JsonFileStore = Depends(get_store),
) -> AdviceOut:
    updated = store.update_advice(
        advice_id, status=payload.status, admin_note=payload.admin_note
    )
    if updated is None:
        raise HTTPException(status_code=404, detail=f"建议 #{advice_id} 不存在")
    return _build_advice_out(updated)


@router.delete("/api/admin/advices/{advice_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_advice(advice_id: int, store: JsonFileStore = Depends(get_store)) -> Response:
    ok = store.delete_advice(advice_id)
    if not ok:
        raise HTTPException(status_code=404, detail=f"建议 #{advice_id} 不存在")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
