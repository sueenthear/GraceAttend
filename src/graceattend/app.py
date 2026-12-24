"""FastAPI application factory and main web page routes (/admin and /attend)."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from graceattend.config import STATIC_DIR
from graceattend.routers import advice, attend, auth, courses, groups, system
from graceattend.security import LocalhostAdminMiddleware
from graceattend.storage import get_store


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_store().init_dirs()
    yield


def create_app() -> FastAPI:
    app = FastAPI(
        title="GraceAttend",
        description="教会聚会与团契考勤签到系统（支持 /admin 与 /attend 动态本机/局域网策略、Data/ 明文 JSON 存储）",
        version="0.1.0",
        lifespan=lifespan,
    )

    # Enforce strict localhost-only policy for /admin & management APIs
    app.add_middleware(LocalhostAdminMiddleware)

    # Register REST API routers
    app.include_router(auth.router)
    app.include_router(groups.router)
    app.include_router(courses.router)
    app.include_router(attend.router)
    app.include_router(advice.router)
    app.include_router(system.router)

    # Serve static assets
    STATIC_DIR.mkdir(parents=True, exist_ok=True)
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    @app.get("/", include_in_schema=False)
    def root_redirect() -> RedirectResponse:
        return RedirectResponse(url="/attend", status_code=302)

    @app.get("/admin", include_in_schema=False)
    @app.get("/admin/", include_in_schema=False)
    def admin_page() -> FileResponse:
        return FileResponse(STATIC_DIR / "admin.html")

    @app.get("/attend", include_in_schema=False)
    @app.get("/attend/", include_in_schema=False)
    def attend_page() -> FileResponse:
        return FileResponse(STATIC_DIR / "attend.html")

    @app.get("/advice", include_in_schema=False)
    @app.get("/advice/", include_in_schema=False)
    def advice_page() -> FileResponse:
        return FileResponse(STATIC_DIR / "advice.html")

    return app


app = create_app()
