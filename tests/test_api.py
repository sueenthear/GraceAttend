"""Comprehensive API, plain-text Data/ JSON storage, and localhost/LAN security tests."""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from graceattend.app import create_app
from graceattend.storage import JsonFileStore, get_store


@pytest.fixture()
def test_data_dir(tmp_path: Path) -> Path:
    return tmp_path / "Data"


@pytest.fixture()
def app_with_temp_store(test_data_dir: Path):
    store = JsonFileStore(data_dir=test_data_dir)
    store.init_dirs()

    app = create_app()
    app.dependency_overrides[get_store] = lambda: store
    return app


@pytest.fixture()
def local_client(app_with_temp_store):
    return TestClient(
        app_with_temp_store,
        client=("127.0.0.1", 50000),
        headers={"X-Admin-Token": "Admin123"},
    )


@pytest.fixture()
def unauth_local_client(app_with_temp_store):
    return TestClient(app_with_temp_store, client=("127.0.0.1", 50000))


@pytest.fixture()
def lan_client(app_with_temp_store):
    return TestClient(app_with_temp_store, client=("192.168.1.88", 50001))


def iso_offset(minutes: int) -> str:
    return (datetime.now().replace(microsecond=0) + timedelta(minutes=minutes)).isoformat()


# ---------- 1. Access Control (Localhost-only Admin vs LAN-open Attend) ----------


def test_localhost_vs_lan_access_control(local_client: TestClient, lan_client: TestClient):
    assert local_client.get("/admin").status_code == 200
    assert local_client.get("/api/groups").status_code == 200
    assert local_client.get("/api/courses").status_code == 200
    assert local_client.get("/api/system/info").status_code == 200
    assert local_client.get("/static/admin.js").status_code == 200

    for path in [
        "/admin",
        "/api/groups",
        "/api/courses",
        "/api/system/info",
        "/static/admin.js",
        "/docs",
        "/openapi.json",
    ]:
        res = lan_client.get(path)
        assert res.status_code == 403, f"Expected 403 for LAN GET {path}, got {res.status_code}"
        assert res.json()["code"] == "LOCALHOST_ONLY"

    spoof = lan_client.get("/api/groups", headers={"X-Forwarded-For": "127.0.0.1"})
    assert spoof.status_code == 403

    assert lan_client.get("/attend").status_code == 200
    assert lan_client.get("/static/common.css").status_code == 200
    assert lan_client.get("/static/attend.js").status_code == 200

    root_res = lan_client.get("/", follow_redirects=False)
    assert root_res.status_code == 302
    assert root_res.headers["location"] == "/attend"


# ---------- 2. Plain-Text JSON Storage Verification (1 Group = 1 File, 1 Course = 1 File) ----------


def test_plain_text_json_files_per_group_and_course(
    local_client: TestClient, lan_client: TestClient, test_data_dir: Path
):
    g1 = local_client.post(
        "/api/groups",
        json={
            "name": "计算机1班",
            "description": "明文存储测试分组",
            "members": [{"name": "张三", "member_code": "2026001", "note": "班长"}],
        },
    ).json()
    g2 = local_client.post("/api/groups", json={"name": "计算机2班"}).json()

    # Verify exactly 2 plain-text JSON files in Data/groups/
    group_files = sorted((test_data_dir / "groups").glob("*.json"))
    assert [p.name for p in group_files] == [f"group_{g1['id']}.json", f"group_{g2['id']}.json"]

    raw_group_text = (test_data_dir / "groups" / f"group_{g1['id']}.json").read_text(
        encoding="utf-8"
    )
    # Must be unescaped readable UTF-8 plain-text JSON
    assert "计算机1班" in raw_group_text
    assert "张三" in raw_group_text
    parsed_group = json.loads(raw_group_text)
    assert parsed_group["id"] == g1["id"]
    assert len(parsed_group["members"]) == 1

    # Create 2 courses -> verify exactly 2 plain-text JSON files in Data/courses/
    c1 = local_client.post(
        "/api/courses",
        json={
            "title": "数据结构",
            "group_id": g1["id"],
            "checkin_start_time": iso_offset(-10),
            "auto_end_time": iso_offset(50),
        },
    ).json()
    c2 = local_client.post(
        "/api/courses",
        json={
            "title": "操作系统",
            "group_id": g2["id"],
            "checkin_start_time": iso_offset(30),
            "auto_end_time": iso_offset(90),
        },
    ).json()

    course_files = sorted((test_data_dir / "courses").glob("*.json"))
    assert [p.name for p in course_files] == [f"course_{c1['id']}.json", f"course_{c2['id']}.json"]

    # Check in a member via LAN and verify it is written directly into course_1.json
    member_id = g1["members"][0]["id"]
    lan_client.post(
        f"/api/attend/{c1['checkin_key']}/checkin",
        json={"member_id": member_id, "statuses": ["late", "early_leave"], "note": "测试记录"},
    )
    raw_course_text = (test_data_dir / "courses" / f"course_{c1['id']}.json").read_text(
        encoding="utf-8"
    )
    assert "数据结构" in raw_course_text
    assert "测试记录" in raw_course_text
    parsed_course = json.loads(raw_course_text)
    assert parsed_course["attendance_records"][str(member_id)]["statuses"] == [
        "late",
        "early_leave",
    ]

    # Deleting a member cleans up their record in the course JSON file
    assert local_client.delete(f"/api/groups/{g1['id']}/members/{member_id}").status_code == 204
    parsed_course_after = json.loads(
        (test_data_dir / "courses" / f"course_{c1['id']}.json").read_text(encoding="utf-8")
    )
    assert str(member_id) not in parsed_course_after["attendance_records"]

    # Force-deleting group removes both group file and its bound course file
    assert local_client.delete(f"/api/groups/{g1['id']}?force=true").status_code == 204
    assert not (test_data_dir / "groups" / f"group_{g1['id']}.json").exists()
    assert not (test_data_dir / "courses" / f"course_{c1['id']}.json").exists()
    assert (test_data_dir / "groups" / f"group_{g2['id']}.json").exists()
    assert (test_data_dir / "courses" / f"course_{c2['id']}.json").exists()


# ---------- 3. Groups & Members CRUD + Batch Operations ----------


def test_group_and_member_crud_and_batch(local_client: TestClient):
    batch_res = local_client.post(
        "/api/groups/batch",
        json={
            "on_duplicate": "skip",
            "groups": [
                {
                    "name": "计算机1班",
                    "description": "本科一班",
                    "members": [
                        {"name": "张三", "member_code": "2026001", "note": "班长"},
                        {"name": "李四", "member_code": "2026002"},
                    ],
                },
                {"name": "计算机2班", "description": "本科二班"},
            ],
        },
    )
    assert batch_res.status_code == 201
    data = batch_res.json()
    assert data["created_count"] == 2
    g1_id = data["created"][0]["id"]

    dup_res = local_client.post(
        "/api/groups/batch",
        json={"on_duplicate": "skip", "groups": [{"name": "计算机1班"}]},
    )
    assert dup_res.status_code == 201
    assert dup_res.json()["skipped_count"] == 1

    upd_res = local_client.put(
        f"/api/groups/{g1_id}", json={"description": "本科一班（更新）"}
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["description"] == "本科一班（更新）"

    m_batch = local_client.post(
        f"/api/groups/{g1_id}/members/batch",
        json={
            "on_duplicate": "skip",
            "members": [
                {"name": "张三", "member_code": "2026001"},
                {"name": "王五", "member_code": "2026003"},
                {"name": "赵六", "member_code": "2026004"},
            ],
        },
    )
    assert m_batch.status_code == 201
    assert m_batch.json()["created_count"] == 2
    assert m_batch.json()["skipped_count"] == 1
    wang_id = m_batch.json()["created"][0]["id"]
    zhao_id = m_batch.json()["created"][1]["id"]

    m_upd = local_client.patch(
        f"/api/groups/{g1_id}/members/{wang_id}", json={"note": "学习委员"}
    )
    assert m_upd.status_code == 200
    assert m_upd.json()["note"] == "学习委员"

    m_del = local_client.post(
        f"/api/groups/{g1_id}/members/batch-delete",
        json={"member_ids": [zhao_id]},
    )
    assert m_del.status_code == 200
    assert m_del.json()["deleted_count"] == 1

    g1 = local_client.get(f"/api/groups/{g1_id}").json()
    assert g1["member_count"] == 3


# ---------- 4. Courses Lifecycle & Manual Start/End Time Updates ----------


def test_courses_lifecycle_and_manual_time_updates(local_client: TestClient, lan_client: TestClient):
    g = local_client.post(
        "/api/groups",
        json={
            "name": "软件工程班",
            "members": [
                {"name": "林一", "member_code": "S01"},
                {"name": "陈二", "member_code": "S02"},
            ],
        },
    ).json()
    gid = g["id"]

    c_batch = local_client.post(
        "/api/courses/batch",
        json={
            "courses": [
                {
                    "title": "未开始课程",
                    "group_id": gid,
                    "checkin_start_time": iso_offset(30),
                    "auto_end_time": iso_offset(90),
                },
                {
                    "title": "进行中课程",
                    "group_id": gid,
                    "checkin_start_time": iso_offset(-15),
                    "auto_end_time": iso_offset(45),
                },
                {
                    "title": "已结束课程",
                    "group_id": gid,
                    "checkin_start_time": iso_offset(-120),
                    "auto_end_time": iso_offset(-30),
                },
            ]
        },
    )
    assert c_batch.status_code == 201
    c_future, c_live, c_ended = c_batch.json()["created"]
    assert len({c_future["checkin_key"], c_live["checkin_key"], c_ended["checkin_key"]}) == 3
    assert c_future["status"] == "not_started"
    assert c_live["status"] == "in_progress"
    assert c_ended["status"] == "ended"

    listing = local_client.get("/api/courses").json()
    assert listing["counts"] == {"all": 3, "not_started": 1, "in_progress": 1, "ended": 1}
    assert len(local_client.get("/api/courses?status=in_progress").json()["items"]) == 1

    assert local_client.delete(f"/api/groups/{gid}").status_code == 409

    # Future course starts with 0 marked (not started yet); after manual start, all members default to absent
    assert c_future["attendance_summary"]["unmarked_count"] == 2
    assert c_future["attendance_summary"]["absent_marked_count"] == 0

    started = local_client.post(f"/api/courses/{c_future['id']}/start", json={}).json()
    assert started["status"] == "in_progress"
    assert started["checkin_start_time"] != c_future["checkin_start_time"]
    assert started["auto_end_time"] == c_future["auto_end_time"]
    assert started["attendance_summary"]["absent_marked_count"] == 2
    assert started["attendance_summary"]["unmarked_count"] == 0

    ended = local_client.post(f"/api/courses/{c_live['id']}/end").json()
    assert ended["status"] == "ended"
    assert ended["auto_end_time"] != c_live["auto_end_time"]

    member_id = g["members"][0]["id"]
    att_fail = lan_client.post(
        f"/api/attend/{c_live['checkin_key']}/checkin",
        json={"member_id": member_id, "statuses": ["normal"]},
    )
    assert att_fail.status_code == 403

    reopened = local_client.post(f"/api/courses/{c_ended['id']}/start", json={}).json()
    assert reopened["status"] == "in_progress"
    assert reopened["checkin_start_time"] != c_ended["checkin_start_time"]
    assert reopened["auto_end_time"] != c_ended["auto_end_time"]


# ---------- 5. Attend Statuses & Late + Early Leave Co-selection ----------


def test_attend_statuses_and_late_early_coselection(
    local_client: TestClient, lan_client: TestClient
):
    g = local_client.post(
        "/api/groups",
        json={
            "name": "产品设计班",
            "members": [
                {"name": "周明", "member_code": "P01"},
                {"name": "吴华", "member_code": "P02"},
                {"name": "郑杰", "member_code": "P03"},
                {"name": "王丽", "member_code": "P04"},
            ],
        },
    ).json()
    m1, m2, m3, m4 = [m["id"] for m in g["members"]]

    course = local_client.post(
        "/api/courses",
        json={
            "title": "设计评审课",
            "group_id": g["id"],
            "checkin_start_time": iso_offset(-10),
            "auto_end_time": iso_offset(50),
        },
    ).json()
    key = course["checkin_key"]

    # 1) Course starts -> all 4 members automatically default to 'absent'
    view = lan_client.get(f"/api/attend/{key.lower()}")
    assert view.status_code == 200
    view_data = view.json()
    assert view_data["can_checkin"] is True
    assert len(view_data["members"]) == 4
    assert all(m["statuses"] == ["absent"] for m in view_data["members"])
    assert view_data["attendance_summary"]["absent_marked_count"] == 4
    assert view_data["attendance_summary"]["unmarked_count"] == 0

    # 2) Normal
    r1 = lan_client.post(
        f"/api/attend/{key}/checkin", json={"member_id": m1, "statuses": ["normal"]}
    )
    assert r1.status_code == 200
    assert r1.json()["entry"]["statuses"] == ["normal"]
    assert r1.json()["entry"]["status_labels"] == ["正常"]

    # 3) Co-select Late + Early Leave (also verify Chinese aliases work!)
    r2 = lan_client.post(
        f"/api/attend/{key}/checkin",
        json={"member_id": m2, "statuses": ["早退", "迟到"], "note": "迟到且早退"},
    )
    assert r2.status_code == 200
    assert r2.json()["entry"]["statuses"] == ["late", "early_leave"]
    assert r2.json()["entry"]["status_labels"] == ["迟到", "早退"]

    # 4) Explicitly set Absent on m3
    r3 = lan_client.post(
        f"/api/attend/{key}/checkin", json={"member_id": m3, "statuses": ["absent"]}
    )
    assert r3.status_code == 200
    assert r3.json()["entry"]["statuses"] == ["absent"]

    for invalid in [["normal", "late"], ["absent", "early_leave"], ["normal", "absent"], []]:
        bad = lan_client.post(
            f"/api/attend/{key}/checkin", json={"member_id": m4, "statuses": invalid}
        )
        assert bad.status_code == 422

    # m1=normal, m2=late+early_leave, m3=absent, m4=default absent
    summary = lan_client.get(f"/api/attend/{key}").json()["attendance_summary"]
    assert summary["total_members"] == 4
    assert summary["normal_count"] == 1
    assert summary["late_and_early_leave_count"] == 1
    assert summary["late_total_count"] == 1
    assert summary["early_leave_total_count"] == 1
    assert summary["absent_marked_count"] == 2
    assert summary["unmarked_count"] == 0

    # Resetting m1 via DELETE returns m1 back to 'absent'
    reset_res = lan_client.delete(f"/api/attend/{key}/checkin/{m1}")
    assert reset_res.status_code == 200
    assert reset_res.json()["entry"]["statuses"] == ["absent"]
    assert reset_res.json()["attendance_summary"]["absent_marked_count"] == 3
    assert reset_res.json()["attendance_summary"]["normal_count"] == 0

    # Verify /api/system/info returns lan_interfaces list for IP switcher
    sys_info = local_client.get("/api/system/info").json()
    assert isinstance(sys_info["lan_interfaces"], list)
    assert len(sys_info["lan_interfaces"]) >= 1
    assert all("ip" in it and "name" in it and "url" in it for it in sys_info["lan_interfaces"])

    # Verify /api/system/overview returns aggregated stats (localhost only; LAN blocked with 403)
    assert lan_client.get("/api/system/overview").status_code == 403
    ov_res = local_client.get("/api/system/overview")
    assert ov_res.status_code == 200
    ov = ov_res.json()
    assert ov["totals"]["groups_count"] == 1
    assert ov["totals"]["members_count"] == 4
    assert ov["totals"]["started_courses_count"] == 1
    assert ov["totals"]["total_slots"] == 4
    assert ov["totals"]["late_and_early_leave_count"] == 1
    assert ov["totals"]["absent_marked_count"] == 3
    assert ov["totals"]["overall_attendance_rate"] == 25.0
    assert len(ov["group_stats"]) == 1
    assert len(ov["course_details"]) == 1
    assert len(ov["member_ranking"]) == 4
    assert len(ov["member_ranking"][0]["course_records"]) == 1

    # Time partition filtering: exclude course using a future-only time window
    ov_empty = local_client.get(
        "/api/system/overview",
        params={"start_time": iso_offset(120), "end_time": iso_offset(240)},
    ).json()
    assert ov_empty["totals"]["courses_total"] == 0
    assert ov_empty["totals"]["total_slots"] == 0
    assert ov_empty["course_details"] == []
    assert all(m["courses_count"] == 0 for m in ov_empty["member_ranking"])

    # Invalid time partition (end < start) returns 422
    bad_range = local_client.get(
        "/api/system/overview",
        params={"start_time": iso_offset(60), "end_time": iso_offset(-60)},
    )
    assert bad_range.status_code == 422


# ---------- 6. App Settings (Dynamic Route Access) & Storage Inspection ----------


def test_app_settings_dynamic_access_and_storage(
    local_client: TestClient, lan_client: TestClient, test_data_dir: Path
):
    # Create sample group so storage has files
    g = local_client.post(
        "/api/groups",
        json={"name": "存储测试组", "members": [{"name": "测试员", "member_code": "T01"}]},
    ).json()

    # Default policy: admin=localhost, attend=lan
    s0 = local_client.get("/api/system/settings").json()
    assert s0["settings"]["admin_access"] == "localhost"
    assert s0["settings"]["attend_access"] == "lan"
    assert lan_client.get("/attend").status_code == 200
    assert lan_client.get("/admin").status_code == 403

    # Tighten /attend to localhost only -> LAN immediately blocked with 403 ATTEND_LOCALHOST_ONLY
    s1 = local_client.put("/api/system/settings", json={"attend_access": "localhost"})
    assert s1.status_code == 200
    assert s1.json()["settings"]["attend_access"] == "localhost"
    assert (test_data_dir / "settings.json").exists()

    lan_attend_blocked = lan_client.get("/attend")
    assert lan_attend_blocked.status_code == 403
    assert lan_attend_blocked.json()["code"] == "ATTEND_LOCALHOST_ONLY"
    assert local_client.get("/attend").status_code == 200

    # Open /admin to LAN -> LAN can access /admin shell, and /api/groups with valid Admin Token
    s2 = local_client.put(
        "/api/system/settings", json={"admin_access": "lan", "attend_access": "lan"}
    )
    assert s2.status_code == 200
    assert lan_client.get("/admin").status_code == 200
    assert lan_client.get("/api/groups").status_code == 401
    assert lan_client.get("/api/groups", headers={"X-Admin-Token": "Admin123"}).status_code == 200
    assert lan_client.get("/attend").status_code == 200

    # Restore /admin to localhost only -> LAN blocked again immediately
    local_client.put("/api/system/settings", json={"admin_access": "localhost"})
    assert lan_client.get("/admin").status_code == 403

    # Inspect storage status
    st = local_client.get("/api/system/storage").json()
    assert st["summary"]["groups_file_count"] == 1
    assert st["summary"]["total_members"] == 1
    assert st["summary"]["settings_exists"] is True
    assert st["summary"]["disk_total_bytes"] > 0
    assert any(f["relative_path"] == f"groups/group_{g['id']}.json" for f in st["files"])

    # Preview valid JSON file inside Data/
    prev = local_client.get(
        "/api/system/storage/preview", params={"path": f"groups/group_{g['id']}.json"}
    )
    assert prev.status_code == 200
    assert "存储测试组" in prev.json()["content"]

    # Reject path traversal outside Data/
    bad_prev = local_client.get(
        "/api/system/storage/preview", params={"path": "../pyproject.toml"}
    )
    assert bad_prev.status_code == 400

    # Update status endpoint returns matched origin remote & blocks LAN by default
    assert lan_client.get("/api/system/update/status").status_code == 403
    upd_res = local_client.get("/api/system/update/status?fetch=false")
    assert upd_res.status_code == 200
    upd = upd_res.json()
    assert upd["is_git_repo"] is True
    assert "GraceAttend.git" in upd["remote_url"]


def test_git_updater_detects_and_pulls_from_remote(tmp_path: Path):
    import subprocess

    from graceattend.updater import get_update_status, perform_update_pull

    def git(cmd: list[str], cwd: Path) -> None:
        subprocess.run(["git", *cmd], cwd=str(cwd), check=True, capture_output=True)

    remote_bare = tmp_path / "remote.git"
    upstream_work = tmp_path / "upstream"
    local_work = tmp_path / "local"
    remote_bare.mkdir()
    upstream_work.mkdir()

    git(["init", "--bare"], remote_bare)
    git(["init", "-b", "master"], upstream_work)
    git(["config", "user.email", "test@example.com"], upstream_work)
    git(["config", "user.name", "Tester"], upstream_work)
    (upstream_work / "hello.txt").write_text("v1\n", encoding="utf-8")
    git(["add", "hello.txt"], upstream_work)
    git(["commit", "-m", "init v1"], upstream_work)
    git(["remote", "add", "origin", str(remote_bare)], upstream_work)
    git(["push", "-u", "origin", "master"], upstream_work)

    # Clone into local_work
    git(["clone", str(remote_bare), str(local_work)], tmp_path)
    git(["config", "user.email", "test@example.com"], local_work)
    git(["config", "user.name", "Tester"], local_work)

    # Initially up-to-date
    s0 = get_update_status(local_work, fetch=True)
    assert s0["status_code"] == "up_to_date"
    assert s0["has_update"] is False

    # Push v2 to remote
    (upstream_work / "hello.txt").write_text("v2\n", encoding="utf-8")
    git(["add", "hello.txt"], upstream_work)
    git(["commit", "-m", "release v2"], upstream_work)
    git(["push", "origin", "master"], upstream_work)

    # Local detects 1 incoming commit
    s1 = get_update_status(local_work, fetch=True)
    assert s1["status_code"] == "update_available"
    assert s1["behind_count"] == 1
    assert s1["incoming_commits"][0]["subject"] == "release v2"

    # Perform fast-forward pull update
    pulled = perform_update_pull(local_work, sync_deps=False)
    assert pulled["ok"] is True
    assert pulled["updated"] is True
    assert pulled["status"]["status_code"] == "up_to_date"
    assert (local_work / "hello.txt").read_text(encoding="utf-8") == "v2\n"


# ---------- 7. Verse Library & /attend Public Scrolling Verses ----------


def test_verse_library_and_public_attend_verses(
    local_client: TestClient, lan_client: TestClient, test_data_dir: Path
):
    # LAN cannot access admin verse endpoints, but CAN fetch /api/attend/public/verses
    assert lan_client.get("/api/system/verses").status_code == 403
    pub0 = lan_client.get("/api/attend/public/verses")
    assert pub0.status_code == 200
    pub0_data = pub0.json()
    assert pub0_data["enabled"] is True
    assert len(pub0_data["verses"]) == 200
    assert (test_data_dir / "verses.json").exists()

    # Admin inspects verse bank (200 verses across 7 categories)
    adm = local_client.get("/api/system/verses").json()
    assert adm["total_count"] == 200
    assert adm["active_count"] == 200
    assert len(adm["categories"]) == 7

    # Filter enabled_categories to only '安慰'
    cfg = local_client.put(
        "/api/system/verses/config",
        json={"interval_seconds": 12, "shuffle": False, "enabled_categories": ["安慰"]},
    )
    assert cfg.status_code == 200
    assert cfg.json()["interval_seconds"] == 12
    pub1 = lan_client.get("/api/attend/public/verses").json()
    assert pub1["interval_seconds"] == 12
    assert pub1["shuffle"] is False
    assert len(pub1["verses"]) > 0
    assert all(v["category"] == "安慰" for v in pub1["verses"])

    # Create, update, and delete a custom verse
    created = local_client.post(
        "/api/system/verses",
        json={"category": "安慰", "reference": "诗篇 1:1", "text": "自定义测试金句"},
    )
    assert created.status_code == 201
    vid = created.json()["id"]
    upd = local_client.put(f"/api/system/verses/{vid}", json={"text": "更新后测试金句"})
    assert upd.status_code == 200
    assert upd.json()["text"] == "更新后测试金句"
    assert local_client.delete(f"/api/system/verses/{vid}").status_code == 204

    # Turning enabled=False hides verses on /attend
    local_client.put("/api/system/verses/config", json={"enabled": False})
    pub_off = lan_client.get("/api/attend/public/verses").json()
    assert pub_off["enabled"] is False
    assert pub_off["verses"] == []

    # Reset restores all 200 enabled verses
    reset = local_client.post("/api/system/verses/reset")
    assert reset.status_code == 200
    assert reset.json()["total_count"] == 200
    assert reset.json()["active_count"] == 200


# ---------- 8. Admin Token Auth (Default Admin123, Cookie Login, Token Rotation) ----------


def test_admin_token_auth_and_rotation(
    unauth_local_client: TestClient, local_client: TestClient, lan_client: TestClient
):
    # /admin page loads without token so user sees login gate; admin APIs reject with 401
    assert unauth_local_client.get("/admin").status_code == 200
    r_unauth = unauth_local_client.get("/api/groups")
    assert r_unauth.status_code == 401
    assert r_unauth.json()["code"] == "ADMIN_AUTH_REQUIRED"
    assert unauth_local_client.get("/api/courses").status_code == 401
    assert unauth_local_client.get("/api/system/settings").status_code == 401
    assert unauth_local_client.get("/api/admin/advices").status_code == 401

    # Auth status before login
    st0 = unauth_local_client.get("/api/auth/status").json()
    assert st0["authenticated"] is False
    assert st0["using_default_token"] is True

    # Wrong token fails with 401
    bad_login = unauth_local_client.post("/api/auth/login", json={"token": "WrongPass"})
    assert bad_login.status_code == 401

    # Default token Admin123 succeeds and sets HttpOnly cookie
    ok_login = unauth_local_client.post("/api/auth/login", json={"token": "Admin123"})
    assert ok_login.status_code == 200
    assert ok_login.json()["authenticated"] is True
    assert unauth_local_client.get("/api/groups").status_code == 200

    # Bearer header also works
    assert (
        local_client.get("/api/groups", headers={"Authorization": "Bearer Admin123"}).status_code
        == 200
    )

    # Rotate admin token via settings -> old token rejected, new token accepted
    rot = unauth_local_client.put("/api/system/settings", json={"admin_token": "Grace2026!"})
    assert rot.status_code == 200
    assert rot.json()["settings"]["using_default_token"] is False

    # Old local_client carrying X-Admin-Token: Admin123 is now rejected with 401
    assert local_client.get("/api/groups").status_code == 401
    # unauth_local_client had its cookie refreshed automatically by PUT /api/system/settings
    assert unauth_local_client.get("/api/groups").status_code == 200
    assert (
        local_client.get("/api/groups", headers={"X-Admin-Token": "Grace2026!"}).status_code == 200
    )

    # Logout clears session cookie
    assert unauth_local_client.post("/api/auth/logout").status_code == 200
    assert unauth_local_client.get("/api/groups").status_code == 401

    # LAN is still blocked by localhost policy before auth
    assert lan_client.get("/api/auth/status").status_code == 403


# ---------- 9. Leave ('请假') Status & Per-Course Annotations ('批注') ----------


def test_leave_status_and_course_annotations(
    local_client: TestClient, lan_client: TestClient, test_data_dir: Path
):
    g = local_client.post(
        "/api/groups",
        json={
            "name": "主日学小组",
            "members": [
                {"name": "林恩典", "member_code": "G01"},
                {"name": "苏平安", "member_code": "G02"},
                {"name": "陈喜乐", "member_code": "G03"},
            ],
        },
    ).json()
    m1, m2, m3 = [m["id"] for m in g["members"]]

    course = local_client.post(
        "/api/courses",
        json={
            "title": "主日分享会",
            "group_id": g["id"],
            "checkin_start_time": iso_offset(-10),
            "auto_end_time": iso_offset(50),
        },
    ).json()
    key = course["checkin_key"]

    # Check in m1 as normal, m2 as leave (via Chinese alias '请假'), m3 stays absent
    assert (
        lan_client.post(
            f"/api/attend/{key}/checkin", json={"member_id": m1, "statuses": ["normal"]}
        ).status_code
        == 200
    )
    r_leave = lan_client.post(
        f"/api/attend/{key}/checkin", json={"member_id": m2, "statuses": ["请假"]}
    )
    assert r_leave.status_code == 200
    assert r_leave.json()["entry"]["statuses"] == ["leave"]
    assert r_leave.json()["entry"]["status_labels"] == ["请假"]

    # 'leave' is exclusive — cannot co-select with late/early_leave/normal/absent
    for bad_combo in [["leave", "late"], ["leave", "early_leave"], ["leave", "normal"], ["leave", "absent"]]:
        assert (
            lan_client.post(
                f"/api/attend/{key}/checkin", json={"member_id": m3, "statuses": bad_combo}
            ).status_code
            == 422
        )

    # Verify summary counts leave separately from absent
    view = lan_client.get(f"/api/attend/{key}").json()
    summary = view["attendance_summary"]
    assert summary["normal_count"] == 1
    assert summary["leave_count"] == 1
    assert summary["absent_marked_count"] == 1
    assert summary["absent_effective_count"] == 1

    # Update course annotations from /attend while in_progress
    ann_res = lan_client.put(
        f"/api/attend/{key}/annotations",
        json={"annotations": "@苏平安 家里有事请假\n课堂分享气氛很好"},
    )
    assert ann_res.status_code == 200
    assert "@苏平安" in ann_res.json()["annotations"]
    assert ann_res.json()["annotations_updated_at"] is not None

    # Verify persisted in plain-text course JSON
    raw_course = json.loads(
        (test_data_dir / "courses" / f"course_{course['id']}.json").read_text(encoding="utf-8")
    )
    assert "@苏平安 家里有事请假" in raw_course["annotations"]

    # Verify overview includes leave_count and has_annotations
    ov = local_client.get("/api/system/overview").json()
    assert ov["totals"]["leave_count"] == 1
    assert ov["totals"]["absent_marked_count"] == 1
    assert ov["group_stats"][0]["leave_count"] == 1
    assert ov["course_details"][0]["leave_count"] == 1
    assert ov["course_details"][0]["has_annotations"] is True
    m2_rank = next(m for m in ov["member_ranking"] if m["member_id"] == m2)
    assert m2_rank["leave_count"] == 1
    assert m2_rank["absent_count"] == 0

    # End course -> /attend annotations editing blocked with 403, but admin can still edit
    assert local_client.post(f"/api/courses/{course['id']}/end").status_code == 200
    assert (
        lan_client.put(
            f"/api/attend/{key}/annotations", json={"annotations": "结束后尝试修改"}
        ).status_code
        == 403
    )
    adm_ann = local_client.put(
        f"/api/courses/{course['id']}/annotations",
        json={"annotations": "@苏平安 家里有事请假（管理员补充确认）"},
    )
    assert adm_ann.status_code == 200
    assert "管理员补充确认" in adm_ann.json()["annotations"]


# ---------- 10. Mobile /advice Route & Admin Advice Management ----------


def test_lan_advice_submission_and_admin_management(
    local_client: TestClient, lan_client: TestClient, test_data_dir: Path
):
    # Mobile /advice page & JS accessible from LAN
    assert lan_client.get("/advice").status_code == 200
    assert lan_client.get("/static/advice.js").status_code == 200

    # Named submission without author_name rejected with 422
    bad_named = lan_client.post(
        "/api/advice",
        json={
            "is_anonymous": False,
            "author_name": "",
            "category": "功能建议",
            "content": "没有写名字的实名建议",
        },
    )
    assert bad_named.status_code == 422

    # Anonymous submission from LAN succeeds
    a1 = lan_client.post(
        "/api/advice",
        json={
            "is_anonymous": True,
            "category": "签到体验",
            "content": "希望可以在签到页隐藏已请假人员，查找更快。",
        },
    )
    assert a1.status_code == 201
    a1_data = a1.json()
    assert a1_data["is_anonymous"] is True
    assert a1_data["author_name"] == ""
    assert a1_data["status"] == "pending"

    # Named submission from LAN succeeds
    a2 = lan_client.post(
        "/api/advice",
        json={
            "is_anonymous": False,
            "author_name": "林恩典",
            "contact": "青年团契",
            "category": "聚会安排",
            "content": "建议提前 10 分钟开放签到窗口。",
        },
    )
    assert a2.status_code == 201
    a2_data = a2.json()
    assert a2_data["is_anonymous"] is False
    assert a2_data["author_name"] == "林恩典"

    # Persisted as plain-text JSON in Data/advices.json
    assert (test_data_dir / "advices.json").exists()
    raw_advices = (test_data_dir / "advices.json").read_text(encoding="utf-8")
    assert "林恩典" in raw_advices

    # LAN blocked from admin advice endpoints
    assert lan_client.get("/api/admin/advices").status_code == 403

    # Admin lists & filters advices
    lst = local_client.get("/api/admin/advices").json()
    assert lst["counts"] == {"all": 2, "pending": 2, "reviewed": 0, "adopted": 0}
    assert len(lst["items"]) == 2
    assert len(local_client.get("/api/admin/advices?anonymous=true").json()["items"]) == 1
    assert len(local_client.get("/api/admin/advices?anonymous=false").json()["items"]) == 1

    # Admin updates status & note
    upd = local_client.patch(
        f"/api/admin/advices/{a1_data['id']}",
        json={"status": "adopted", "admin_note": "已在新版本上线该功能"},
    )
    assert upd.status_code == 200
    assert upd.json()["status"] == "adopted"
    assert upd.json()["status_label"] == "已采纳"
    assert upd.json()["admin_note"] == "已在新版本上线该功能"

    # Admin deletes advice
    assert local_client.delete(f"/api/admin/advices/{a2_data['id']}").status_code == 204
    lst2 = local_client.get("/api/admin/advices").json()
    assert lst2["counts"]["all"] == 1
    assert lst2["counts"]["adopted"] == 1
