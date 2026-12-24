"""Dynamic access control & admin token authentication middleware for GraceAttend."""

from __future__ import annotations

import ipaddress
import secrets

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from graceattend.storage import get_store

ADMIN_COOKIE_NAME = "graceattend_admin_token"

# Paths belonging to the public LAN route group (/attend and /advice)
PUBLIC_LAN_EXACT_PATHS: set[str] = {
    "/",
    "/attend",
    "/attend/",
    "/advice",
    "/advice/",
    "/api/advice",
    "/api/advice/",
    "/favicon.ico",
    "/static/common.css",
    "/static/attend.js",
    "/static/attend.css",
    "/static/advice.js",
}

PUBLIC_LAN_PREFIXES: tuple[str, ...] = ("/api/attend/",)

# Admin APIs that require valid Admin Token authentication
ADMIN_TOKEN_PROTECTED_PREFIXES: tuple[str, ...] = (
    "/api/groups",
    "/api/courses",
    "/api/system",
    "/api/admin",
)


def is_localhost_ip(host: str | None) -> bool:
    """Check whether the TCP peer IP is strictly a loopback address.

    Never inspects X-Forwarded-For or Host headers to prevent spoofing from LAN clients.
    """
    if not host:
        return False
    cleaned = host.strip().lower()
    if cleaned == "localhost":
        return True
    try:
        ip = ipaddress.ip_address(cleaned)
    except ValueError:
        return False

    if ip.is_loopback:
        return True
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return ip.ipv4_mapped.is_loopback
    return False


def is_attend_route_path(path: str) -> bool:
    if path in PUBLIC_LAN_EXACT_PATHS:
        return True
    return any(path.startswith(prefix) for prefix in PUBLIC_LAN_PREFIXES)


def is_token_protected_admin_api(path: str) -> bool:
    return any(
        path == prefix or path.startswith(prefix + "/")
        for prefix in ADMIN_TOKEN_PROTECTED_PREFIXES
    )


def extract_request_admin_token(request: Request) -> str | None:
    """Extract admin token from Authorization Bearer header, X-Admin-Token header, or HttpOnly cookie."""
    auth_header = request.headers.get("authorization", "").strip()
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        if token:
            return token

    header_token = request.headers.get("x-admin-token", "").strip()
    if header_token:
        return header_token

    cookie_token = request.cookies.get(ADMIN_COOKIE_NAME, "").strip()
    if cookie_token:
        return cookie_token

    return None


def verify_admin_token(candidate: str | None, expected: str) -> bool:
    if not candidate or not expected:
        return False
    return secrets.compare_digest(candidate, expected)


def _resolve_store(request: Request):
    """Resolve the active JsonFileStore (respecting FastAPI dependency overrides in tests)."""
    override = request.app.dependency_overrides.get(get_store)
    return override() if override is not None else get_store()


class LocalhostAdminMiddleware(BaseHTTPMiddleware):
    """Enforce live network access policies (/admin vs /attend & /advice) and Admin Token auth."""

    async def dispatch(self, request: Request, call_next):
        client_host = request.client.host if request.client else None
        is_local = is_localhost_ip(client_host)
        store = _resolve_store(request)
        settings = store.get_settings()
        path = request.url.path

        # 1. Network scope enforcement (localhost vs LAN)
        if not is_local:
            if is_attend_route_path(path):
                if settings.get("attend_access", "lan") != "lan":
                    return JSONResponse(
                        status_code=403,
                        content={
                            "detail": "当前签到与建议页面已设置为仅本机可访问，局域网访问已关闭。",
                            "code": "ATTEND_LOCALHOST_ONLY",
                            "client_ip": client_host,
                        },
                    )
            else:
                if settings.get("admin_access", "localhost") != "lan":
                    return JSONResponse(
                        status_code=403,
                        content={
                            "detail": "管理界面与管理接口仅允许本机（localhost / 127.0.0.1）访问，局域网设备请访问 /attend 或 /advice。",
                            "code": "LOCALHOST_ONLY",
                            "client_ip": client_host,
                        },
                    )

        # 2. Admin Token authentication for all protected admin APIs
        if is_token_protected_admin_api(path):
            expected_token = str(settings.get("admin_token", "Admin123"))
            provided = extract_request_admin_token(request)
            if not verify_admin_token(provided, expected_token):
                return JSONResponse(
                    status_code=401,
                    content={
                        "detail": "管理员鉴权失败，请先登录或携带有效的管理员 Token（默认 Admin123）",
                        "code": "ADMIN_AUTH_REQUIRED",
                    },
                )

        return await call_next(request)
