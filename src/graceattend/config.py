"""Application configuration and network interface discovery helpers."""

from __future__ import annotations

import ctypes
import ipaddress
import locale
import os
import re
import socket
import subprocess
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DEFAULT_DATA_DIR = BASE_DIR / "Data"
STATIC_DIR = Path(__file__).resolve().parent / "static"

_IPV4_RE = re.compile(r"\b(\d{1,3}(?:\.\d{1,3}){3})\b")
_VIRTUAL_ADAPTER_HINTS = (
    "clash",
    "flclash",
    "mihomo",
    "sing-box",
    "tun",
    "tap",
    "vpn",
    "vethernet",
    "hyper-v",
    "wsl",
    "vmware",
    "virtualbox",
    "vbox",
    "npcap",
    "loopback",
    "docker",
    "zerotier",
    "tailscale",
    "wireguard",
)


def get_host() -> str:
    return os.getenv("GRACEATTEND_HOST", "0.0.0.0")


def get_port() -> int:
    return int(os.getenv("GRACEATTEND_PORT", "8000"))


def get_data_dir() -> Path:
    data_dir = Path(os.getenv("GRACEATTEND_DATA_DIR", str(DEFAULT_DATA_DIR)))
    (data_dir / "groups").mkdir(parents=True, exist_ok=True)
    (data_dir / "courses").mkdir(parents=True, exist_ok=True)
    return data_dir


def _is_usable_lan_ipv4(ip_str: str) -> bool:
    try:
        ip = ipaddress.IPv4Address(ip_str)
    except ValueError:
        return False
    return not (ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_unspecified)


def _ip_priority(ip_str: str, adapter_name: str) -> tuple[int, int, str]:
    """Lower tuple sorts first: prefer real RFC1918 physical LAN interfaces over VPN/TUN/VM."""
    ip = ipaddress.IPv4Address(ip_str)
    name_lower = adapter_name.lower()

    # 198.18.0.0/15 is commonly used by proxy TUN adapters (Clash/Mihomo/FlClash)
    is_benchmark_tun = ip in ipaddress.IPv4Network("198.18.0.0/15")
    # Common VirtualBox / VMware host-only subnets
    is_virtual_subnet = ip_str.startswith("192.168.56.") or ip_str.startswith("192.168.137.")
    is_virtual_name = any(hint in name_lower for hint in _VIRTUAL_ADAPTER_HINTS)

    if ip.is_private and not is_benchmark_tun and not is_virtual_subnet and not is_virtual_name:
        tier = 0  # Real physical LAN (Wi-Fi / Ethernet)
    elif ip.is_private and not is_benchmark_tun:
        tier = 1  # Secondary private / VM / hotspot adapter
    elif not is_benchmark_tun:
        tier = 2  # Other routable IPv4
    else:
        tier = 3  # Proxy TUN (198.18.x.x)

    # Slightly prefer 192.168.* over 10.* and 172.* within the same tier
    sub_rank = 0 if ip_str.startswith("192.168.") else (1 if ip_str.startswith("10.") else 2)
    return (tier, sub_rank, ip_str)


def _discover_windows_ipconfig_interfaces() -> list[tuple[str, str]]:
    """Return list of (ip, adapter_name) from Windows `ipconfig`."""
    if sys.platform != "win32":
        return []
    try:
        try:
            oem_cp = ctypes.windll.kernel32.GetOEMCP()  # type: ignore[attr-defined]
            enc = f"cp{oem_cp}" if oem_cp else (locale.getpreferredencoding(False) or "utf-8")
        except Exception:
            enc = locale.getpreferredencoding(False) or "utf-8"
        proc = subprocess.run(
            ["ipconfig"],
            capture_output=True,
            text=True,
            encoding=enc,
            errors="replace",
            timeout=3,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout:
            return []
    except OSError:
        return []

    results: list[tuple[str, str]] = []
    current_adapter = "局域网接口"

    for raw_line in proc.stdout.splitlines():
        line = raw_line.rstrip()
        if not line:
            continue
        # Adapter header lines are not indented and end with ':'
        if not line[0].isspace() and line.endswith(":"):
            header = line[:-1].strip()
            # Trim common English/Chinese prefixes for concise display
            for prefix in (
                "Ethernet adapter ",
                "Wireless LAN adapter ",
                "Unknown adapter ",
                "PPP adapter ",
                "以太网适配器 ",
                "无线局域网适配器 ",
                "未知适配器 ",
            ):
                if header.startswith(prefix):
                    header = header[len(prefix) :].strip()
                    break
            current_adapter = header or "局域网接口"
            continue

        # Match IPv4 Address lines (skip Subnet Mask / Default Gateway / DNS)
        lower_line = line.lower()
        if "ipv4" in lower_line and ":" in line:
            val = line.split(":", 1)[1]
            m = _IPV4_RE.search(val)
            if m and _is_usable_lan_ipv4(m.group(1)):
                results.append((m.group(1), current_adapter))

    return results


def get_lan_interfaces() -> list[dict[str, object]]:
    """Discover all usable LAN IPv4 interfaces with adapter names, sorted by recommendation."""
    by_ip: dict[str, str] = {}

    for ip_str, adapter_name in _discover_windows_ipconfig_interfaces():
        if ip_str not in by_ip:
            by_ip[ip_str] = adapter_name

    # Merge any IPv4 addresses discovered via hostname resolution
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip_str = str(info[4][0])
            if _is_usable_lan_ipv4(ip_str) and ip_str not in by_ip:
                by_ip[ip_str] = "局域网接口"
    except OSError:
        pass

    # Merge primary outbound IP if not already seen
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            primary_ip = s.getsockname()[0]
            if _is_usable_lan_ipv4(primary_ip) and primary_ip not in by_ip:
                by_ip[primary_ip] = "默认出口"
    except OSError:
        pass

    sorted_items = sorted(by_ip.items(), key=lambda kv: _ip_priority(kv[0], kv[1]))
    interfaces: list[dict[str, object]] = []
    for idx, (ip_str, name) in enumerate(sorted_items):
        tier = _ip_priority(ip_str, name)[0]
        interfaces.append(
            {
                "ip": ip_str,
                "name": name,
                "is_recommended": idx == 0 and tier <= 1,
            }
        )
    return interfaces


def get_lan_ips() -> list[str]:
    """Return ordered list of usable LAN IPv4 addresses."""
    return [str(item["ip"]) for item in get_lan_interfaces()]
