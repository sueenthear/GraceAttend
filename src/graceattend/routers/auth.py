"""Admin token authentication endpoints (/api/auth/*)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from graceattend.security import (
    ADMIN_COOKIE_NAME,
    extract_request_admin_token,
    verify_admin_token,
)
from graceattend.storage import JsonFileStore, get_store

router = APIRouter(prefix="/api/auth", tags=["auth"])


class AdminLoginRequest(BaseModel):
    token: str = Field(..., min_length=1, max_length=128, description="管理员鉴权 Token（默认 Admin123）")


@router.get("/status")
def auth_status(request: Request, store: JsonFileStore = Depends(get_store)) -> dict:
    """Check whether the current browser/client carries a valid admin token."""
    settings = store.get_settings()
    expected = str(settings.get("admin_token", "Admin123"))
    provided = extract_request_admin_token(request)
    is_auth = verify_admin_token(provided, expected)
    return {
        "authenticated": is_auth,
        "using_default_token": expected == "Admin123",
    }


@router.post("/login")
def admin_login(
    payload: AdminLoginRequest,
    response: Response,
    store: JsonFileStore = Depends(get_store),
) -> dict:
    """Verify admin token and issue an HttpOnly session cookie."""
    settings = store.get_settings()
    expected = str(settings.get("admin_token", "Admin123"))
    candidate = payload.token.strip()
    if not verify_admin_token(candidate, expected):
        raise HTTPException(status_code=401, detail="管理员 Token 不正确，请核对后重试")

    response.set_cookie(
        key=ADMIN_COOKIE_NAME,
        value=candidate,
        httponly=True,
        samesite="lax",
        max_age=60 * 60 * 24 * 30,  # 30 days
    )
    return {
        "authenticated": True,
        "using_default_token": expected == "Admin123",
    }


@router.post("/logout")
def admin_logout(response: Response) -> dict:
    response.delete_cookie(key=ADMIN_COOKIE_NAME, samesite="lax")
    return {"authenticated": False}
