"""Dynamic access control middleware for /admin and /attend (localhost vs LAN)."""

from __future__ import annotations

import ipaddress

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from graceattend.storage import get_store

# Paths belonging to the /attend public route group
ATTEND_EXACT_PATHS: set[str] = {
    "/",
    "/attend",
    "/attend/",
    "/favicon.ico",
    "/static/common.css",
    "/static/attend.js",
    "/static/attend.css",
}

ATTEND_PREFIXES: tuple[str, ...] = ("/api/attend/",)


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
    if path in ATTEND_EXACT_PATHS:
        return True
    return any(path.startswith(prefix) for prefix in ATTEND_PREFIXES)


def _resolve_store(request: Request):
    """Resolve the active JsonFileStore (respecting FastAPI dependency overrides in tests)."""
    override = request.app.dependency_overrides.get(get_store)
    return override() if override is not None else get_store()


class LocalhostAdminMiddleware(BaseHTTPMiddleware):
    """Enforce live access policies for /admin and /attend (localhost-only vs LAN-open)."""

    async def dispatch(self, request: Request, call_next):
        client_host = request.client.host if request.client else None
        # Localhost always has full access to both /admin and /attend
        if is_localhost_ip(client_host):
            return await call_next(request)

        store = _resolve_store(request)
        settings = store.get_settings()
        path = request.url.path

        if is_attend_route_path(path):
            if settings.get("attend_access", "lan") == "lan":
                return await call_next(request)
            return JSONResponse(
                status_code=403,
                content={
                    "detail": "当前签到页（/attend）已设置为仅本机可访问，局域网访问已关闭。",
                    "code": "ATTEND_LOCALHOST_ONLY",
                    "client_ip": client_host,
                },
            )

        # Admin routes, management APIs, /docs, /static/admin.*
        if settings.get("admin_access", "localhost") == "lan":
            return await call_next(request)

        return JSONResponse(
            status_code=403,
            content={
                "detail": "管理界面与管理接口仅允许本机（localhost / 127.0.0.1）访问，局域网设备请访问 /attend。",
                "code": "LOCALHOST_ONLY",
                "client_ip": client_host,
            },
        )
