"""Plain-text JSON file storage under Data/ (one file per group, one file per course)."""

from __future__ import annotations

import json
import os
import secrets
import tempfile
import threading
from datetime import datetime
from pathlib import Path
from typing import Any

from graceattend.config import get_data_dir

# Unambiguous uppercase letters + digits (excludes 0/O, 1/I/L)
KEY_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"


DEFAULT_VERSES_FILE = Path(__file__).resolve().parent / "default_verses.json"


def now_local() -> datetime:
    """Return current naive local time truncated to seconds."""
    return datetime.now().replace(microsecond=0)


def format_iso(dt: datetime) -> str:
    return dt.replace(microsecond=0).isoformat()


def parse_iso(value: str) -> datetime:
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is not None:
        dt = dt.astimezone().replace(tzinfo=None)
    return dt.replace(microsecond=0)


class JsonFileStore:
    """Thread-safe plain-text JSON repository.

    Layout:
        Data/
          groups/
            group_{id}.json    # 1 group + its members per file
          courses/
            course_{id}.json   # 1 course + its attendance_records per file
    """

    def __init__(self, data_dir: Path | None = None) -> None:
        self._explicit_dir = data_dir
        self._lock = threading.RLock()
        self._last_group_id = 0
        self._last_member_id = 0
        self._last_course_id = 0
        self._settings_cache: dict[str, Any] | None = None

    @property
    def data_dir(self) -> Path:
        base = self._explicit_dir if self._explicit_dir is not None else get_data_dir()
        (base / "groups").mkdir(parents=True, exist_ok=True)
        (base / "courses").mkdir(parents=True, exist_ok=True)
        return base

    @property
    def groups_dir(self) -> Path:
        return self.data_dir / "groups"

    @property
    def courses_dir(self) -> Path:
        return self.data_dir / "courses"

    @property
    def lock(self) -> threading.RLock:
        return self._lock

    def init_dirs(self) -> None:
        _ = self.data_dir

    # ---------- Atomic File I/O ----------

    def _read_json(self, path: Path) -> dict[str, Any]:
        with path.open("r", encoding="utf-8") as f:
            return json.load(f)

    def _write_json_atomic(self, path: Path, payload: dict[str, Any]) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=str(path.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2)
                f.write("\n")
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp_name, path)
        except Exception:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
            raise

    def group_path(self, group_id: int) -> Path:
        return self.groups_dir / f"group_{group_id}.json"

    def course_path(self, course_id: int) -> Path:
        return self.courses_dir / f"course_{course_id}.json"

    def settings_path(self) -> Path:
        return self.data_dir / "settings.json"

    def verses_path(self) -> Path:
        return self.data_dir / "verses.json"

    # ---------- Verse Library (Data/verses.json) ----------

    def _load_bundled_default_verses(self) -> dict[str, Any]:
        if DEFAULT_VERSES_FILE.exists():
            raw = self._read_json(DEFAULT_VERSES_FILE)
            return {
                "enabled": bool(raw.get("enabled", True)),
                "interval_seconds": int(raw.get("interval_seconds", 8)),
                "shuffle": bool(raw.get("shuffle", True)),
                "enabled_categories": list(raw.get("enabled_categories", [])),
                "items": list(raw.get("items", [])),
                "updated_at": format_iso(now_local()),
            }
        return {
            "enabled": True,
            "interval_seconds": 8,
            "shuffle": True,
            "enabled_categories": [],
            "items": [],
            "updated_at": format_iso(now_local()),
        }

    def get_verses_data(self) -> dict[str, Any]:
        with self._lock:
            p = self.verses_path()
            if not p.exists():
                data = self._load_bundled_default_verses()
                self._write_json_atomic(p, data)
                return data
            raw = self._read_json(p)
            items = list(raw.get("items", []))
            all_cats = list(dict.fromkeys(str(i.get("category", "综合")) for i in items))
            enabled_cats = raw.get("enabled_categories")
            if enabled_cats is None:
                enabled_cats = all_cats
            return {
                "enabled": bool(raw.get("enabled", True)),
                "interval_seconds": max(3, min(60, int(raw.get("interval_seconds", 8)))),
                "shuffle": bool(raw.get("shuffle", True)),
                "enabled_categories": list(enabled_cats),
                "items": items,
                "updated_at": raw.get("updated_at"),
            }

    def save_verses_data(self, data: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            data = dict(data)
            data["updated_at"] = format_iso(now_local())
            self._write_json_atomic(self.verses_path(), data)
            return data

    def reset_verses_data(self) -> dict[str, Any]:
        with self._lock:
            data = self._load_bundled_default_verses()
            self._write_json_atomic(self.verses_path(), data)
            return data

    # ---------- Application Settings ----------

    def get_settings(self) -> dict[str, Any]:
        with self._lock:
            if self._settings_cache is not None:
                return dict(self._settings_cache)
            p = self.settings_path()
            defaults = {
                "admin_access": "localhost",
                "attend_access": "lan",
                "updated_at": None,
            }
            if p.exists():
                try:
                    raw = self._read_json(p)
                    if raw.get("admin_access") in ("localhost", "lan"):
                        defaults["admin_access"] = raw["admin_access"]
                    if raw.get("attend_access") in ("localhost", "lan"):
                        defaults["attend_access"] = raw["attend_access"]
                    defaults["updated_at"] = raw.get("updated_at")
                except (OSError, ValueError):
                    pass
            self._settings_cache = dict(defaults)
            return dict(defaults)

    def save_settings(self, *, admin_access: str, attend_access: str) -> dict[str, Any]:
        with self._lock:
            payload = {
                "admin_access": admin_access,
                "attend_access": attend_access,
                "updated_at": format_iso(now_local()),
            }
            self._write_json_atomic(self.settings_path(), payload)
            self._settings_cache = dict(payload)
            return dict(payload)

    # ---------- ID & Key Allocation ----------

    def next_group_id(self) -> int:
        with self._lock:
            disk_max = max((g["id"] for g in self.list_groups()), default=0)
            nxt = max(disk_max, self._last_group_id) + 1
            self._last_group_id = nxt
            return nxt

    def next_member_id(self) -> int:
        with self._lock:
            disk_max = 0
            for g in self.list_groups():
                for m in g.get("members", []):
                    if m["id"] > disk_max:
                        disk_max = m["id"]
            nxt = max(disk_max, self._last_member_id) + 1
            self._last_member_id = nxt
            return nxt

    def next_course_id(self) -> int:
        with self._lock:
            disk_max = max((c["id"] for c in self.list_courses()), default=0)
            nxt = max(disk_max, self._last_course_id) + 1
            self._last_course_id = nxt
            return nxt

    def generate_unique_checkin_key(
        self, length: int = 8, extra_reserved: set[str] | None = None
    ) -> str:
        with self._lock:
            used = {c["checkin_key"].upper() for c in self.list_courses()}
            if extra_reserved:
                used |= {k.upper() for k in extra_reserved}
            for _ in range(64):
                candidate = "".join(secrets.choice(KEY_ALPHABET) for _ in range(length))
                if candidate not in used:
                    return candidate
            raise RuntimeError("Failed to generate a unique checkin_key")

    # ---------- Group Files ----------

    def list_groups(self) -> list[dict[str, Any]]:
        with self._lock:
            items: list[dict[str, Any]] = []
            for p in sorted(self.groups_dir.glob("group_*.json")):
                items.append(self._read_json(p))
            items.sort(key=lambda g: g["id"], reverse=True)
            return items

    def get_group(self, group_id: int) -> dict[str, Any] | None:
        with self._lock:
            p = self.group_path(group_id)
            if not p.exists():
                return None
            return self._read_json(p)

    def get_group_by_name(self, name: str) -> dict[str, Any] | None:
        with self._lock:
            for g in self.list_groups():
                if g["name"] == name:
                    return g
            return None

    def save_group(self, group: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._write_json_atomic(self.group_path(group["id"]), group)
            return group

    def delete_group_file(self, group_id: int) -> None:
        with self._lock:
            p = self.group_path(group_id)
            if p.exists():
                p.unlink()

    # ---------- Course Files ----------

    def list_courses(self) -> list[dict[str, Any]]:
        with self._lock:
            items: list[dict[str, Any]] = []
            for p in sorted(self.courses_dir.glob("course_*.json")):
                items.append(self._read_json(p))
            items.sort(key=lambda c: c["id"], reverse=True)
            return items

    def list_courses_by_group(self, group_id: int) -> list[dict[str, Any]]:
        with self._lock:
            return [c for c in self.list_courses() if c["group_id"] == group_id]

    def get_course(self, course_id: int) -> dict[str, Any] | None:
        with self._lock:
            p = self.course_path(course_id)
            if not p.exists():
                return None
            return self._read_json(p)

    def get_course_by_key(self, checkin_key: str) -> dict[str, Any] | None:
        normalized = checkin_key.strip().upper()
        with self._lock:
            for c in self.list_courses():
                if c["checkin_key"].upper() == normalized:
                    return c
            return None

    def save_course(self, course: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._write_json_atomic(self.course_path(course["id"]), course)
            return course

    def delete_course_file(self, course_id: int) -> None:
        with self._lock:
            p = self.course_path(course_id)
            if p.exists():
                p.unlink()

    def remove_member_attendance_for_group(self, group_id: int, member_ids: set[int]) -> None:
        """Remove attendance entries of deleted members from all courses bound to group_id."""
        if not member_ids:
            return
        with self._lock:
            str_ids = {str(mid) for mid in member_ids}
            for course in self.list_courses_by_group(group_id):
                records = course.get("attendance_records", {})
                changed = False
                for key in str_ids:
                    if key in records:
                        del records[key]
                        changed = True
                if changed:
                    course["attendance_records"] = records
                    self.save_course(course)


default_store = JsonFileStore()


def get_store() -> JsonFileStore:
    return default_store
