"""GraceAttend CLI entrypoint."""

from __future__ import annotations

import argparse

import uvicorn

from graceattend.config import get_host, get_lan_ips, get_port


def main() -> None:
    parser = argparse.ArgumentParser(description="Run GraceAttend web server.")
    parser.add_argument("--host", default=get_host(), help="Bind host (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=get_port(), help="Bind port (default: 8000)")
    parser.add_argument("--reload", action="store_true", help="Enable auto-reload for development")
    args = parser.parse_args()

    lan_ips = get_lan_ips()
    print("=" * 60)
    print("GraceAttend 签到系统已启动")
    print(f"  管理员后台（仅本机可访问）: http://127.0.0.1:{args.port}/admin")
    print(f"  本机签到页:               http://127.0.0.1:{args.port}/attend")
    for ip in lan_ips:
        print(f"  局域网签到页（开放）:      http://{ip}:{args.port}/attend")
    print("=" * 60)

    uvicorn.run(
        "graceattend.app:app",
        host=args.host,
        port=args.port,
        reload=args.reload,
    )
