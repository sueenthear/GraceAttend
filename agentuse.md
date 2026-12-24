# GraceAttend Agent API 使用手册 (`agentuse.md`)

本文档面向自动化脚本与 AI Agent，提供 **GraceAttend** 签到系统的完整 REST API 规范与批量化操作示例。

---

## 1. 服务启动与网络访问策略

### 启动服务

```bash
uv run graceattend
# 可选指定端口（默认监听 0.0.0.0:8000）
uv run graceattend --host 0.0.0.0 --port 8000
```

### 访问控制与鉴权规则（重要）

| 路径范围 | 允许来源 | 鉴权要求 | 说明 |
| --- | --- | --- | --- |
| `/admin`, `/api/groups/**`, `/api/courses/**`, `/api/system/**`, `/api/admin/**`, `/docs`, `/openapi.json` | **默认仅限本机** (`127.0.0.1` / `::1`) | `/api/groups/**`, `/api/courses/**`, `/api/system/**`, `/api/admin/**` **必须携带管理员 Token** | 服务端严格校验 TCP 来源 IP（不信任 `X-Forwarded-For`），非本机访问返回 `403 Forbidden`；未携带或错误 Token 返回 `401 Unauthorized`（`code: "ADMIN_AUTH_REQUIRED"`） |
| `/api/auth/status`, `/api/auth/login`, `/api/auth/logout` | 跟随 `/admin` 策略（默认仅本机） | 无需预先携带 Token | 用于浏览器管理后台登录验证并下发 `HttpOnly` Cookie (`graceattend_admin_token`) |
| `/attend`, `/api/attend/**`, `/advice`, `/api/advice` | **默认开放局域网** | 无需管理员 Token | 局域网设备通过课程 `checkin_key` 签到，或通过 `/advice` 提交匿名/实名改良建议 |

> **管理员鉴权 Token（默认 `Admin123`）**：
> - Agent 调用管理 API 时，必须在请求头携带 **`X-Admin-Token: Admin123`** 或 **`Authorization: Bearer Admin123`**（若在「应用设置」中修改过 Token 或设置了环境变量 `GRACEATTEND_ADMIN_TOKEN`，请替换为最新值）。
> - **Agent 调用基地址**：请始终使用 `http://127.0.0.1:8000`（如果自定义了端口，请替换为对应本地端口）。

---

## 1.5 数据存储结构（`Data/` 纯明文 JSON）

系统无外部数据库依赖，所有数据以 **UTF-8 纯明文 JSON**（`ensure_ascii=False, indent=2`）原子写入 `Data/` 目录，**单分组对应一个文件，单课程对应一个文件**：

```text
Data/
├── settings.json         # 应用设置（/admin 与 /attend 的本地/局域网开放策略、管理员鉴权 admin_token）
├── verses.json           # 金句库与 /attend 滚动轮播配置（默认内置 200 条，7 大分类）
├── advices.json          # 成员通过 /advice 提交的匿名/实名改良建议记录
├── groups/
│   ├── group_1.json      # 分组 #1 元信息 + 该分组全部 members
│   └── group_2.json
└── courses/
    ├── course_1.json     # 课程 #1 元信息、checkin_key、时间窗口、annotations 批注 + 全部 attendance_records
    └── course_2.json
```

> 可通过环境变量 `GRACEATTEND_DATA_DIR` 自定义数据目录路径（默认项目根目录下的 `Data/`）。

---

## 2. 通用数据规范

- **请求/响应格式**：`Content-Type: application/json`，UTF-8 编码。
- **时间格式**：ISO 8601 本地时间 `YYYY-MM-DDTHH:MM:SS`（例如 `2026-12-13T18:00:00`）。如传入带时区的时间字符串，服务端会自动换算为本机时间。
- **课程三状态分类 (`status`)**：
  - `not_started`（**未开始**）：`当前时间 < checkin_start_time`
  - `in_progress`（**进行中**）：`checkin_start_time <= 当前时间 < auto_end_time`
  - `ended`（**已结束**）：`当前时间 >= auto_end_time`
- **签到状态 (`statuses`) 与共选规则**：
  - 支持 5 种基础状态（同时兼容中文别名）：
    - `normal`（正常）— **互斥**，不能与其他状态同选
    - `leave`（请假）— **互斥**，不能与其他状态同选（独立于缺勤，不计入缺勤数）
    - `absent`（缺勤）— **互斥**，不能与其他状态同选
    - `late`（迟到）— **可与 `early_leave` 共选**
    - `early_leave`（早退）— **可与 `late` 共选**
  - **开课自动归位缺勤**：课程未开始（`not_started`）时成员无初始签到记录；一旦课程到达 `checkin_start_time` 或被管理员手动开启（`POST /api/courses/{id}/start`），分组内所有尚未签到的成员会自动归位为 `["absent"]`（`缺勤`）并写入对应 `Data/courses/course_{id}.json`。
  - 合法的 `statuses` 数组组合仅限以下 6 种：
    1. `["normal"]`
    2. `["late"]`
    3. `["early_leave"]`
    4. `["late", "early_leave"]`
    5. `["leave"]`
    6. `["absent"]`
  - 传入非法组合（如 `["normal", "late"]`、`["leave", "late"]` 或 `[]`）将返回 `422 Unprocessable Entity`。

---

## 3. 分组管理 API (`/api/groups`)

### 3.1 查询分组列表

- `GET /api/groups?search=<可选关键词>`

响应示例 (`200 OK`):

```json
[
  {
    "id": 1,
    "name": "计算机2026级1班",
    "description": "本科一班",
    "member_count": 32,
    "course_count": 3,
    "created_at": "2026-12-13T16:30:00",
    "updated_at": "2026-12-13T16:30:00"
  }
]
```

### 3.2 创建单个分组（支持同时带入初始成员）

- `POST /api/groups`

```json
{
  "name": "计算机2026级1班",
  "description": "本科一班",
  "members": [
    { "name": "张三", "member_code": "2026001", "note": "班长" },
    { "name": "李四", "member_code": "2026002", "note": "" }
  ]
}
```

> `members` 字段为可选，省略时创建空分组。返回 `201 Created`（含分组详情与成员列表）。

### 3.3 批量创建分组（支持嵌套成员，Agent 推荐）

- `POST /api/groups/batch`

```json
{
  "on_duplicate": "skip",
  "groups": [
    {
      "name": "高数A班",
      "description": "周一三五",
      "members": [
        { "name": "王小明", "member_code": "A001" },
        { "name": "赵小红", "member_code": "A002" }
      ]
    },
    {
      "name": "高数B班",
      "description": "周二四",
      "members": [
        { "name": "陈大伟", "member_code": "B001" }
      ]
    }
  ]
}
```

- `on_duplicate`：`"error"`（默认，重名直接回滚报错 `409`）或 `"skip"`（跳过已存在的同名分组）。
- 返回：`{ "created": [...], "skipped_names": [...], "created_count": 2, "skipped_count": 0 }`。

### 3.4 查询分组详情（含成员列表）

- `GET /api/groups/{group_id}`

### 3.5 修改分组

- `PUT /api/groups/{group_id}` 或 `PATCH /api/groups/{group_id}`

```json
{
  "name": "计算机2026级1班（更新）",
  "description": "新说明"
}
```

### 3.6 删除分组

- `DELETE /api/groups/{group_id}`
- `DELETE /api/groups/{group_id}?force=true`

> 若分组下存在关联课程，未传 `force=true` 时返回 `409 Conflict` 防止误删；传入 `force=true` 将级联删除关联课程及签到记录。

---

## 4. 分组成员管理 API (`/api/groups/{group_id}/members`)

同分组内以 `(name, member_code)` 作为唯一约束。

### 4.1 查询分组成员

- `GET /api/groups/{group_id}/members?search=<可选关键词>`

### 4.2 添加单个成员

- `POST /api/groups/{group_id}/members`

```json
{
  "name": "孙七",
  "member_code": "2026007",
  "note": "旁听"
}
```

### 4.3 批量导入成员（Agent 推荐）

- `POST /api/groups/{group_id}/members/batch`

```json
{
  "on_duplicate": "skip",
  "members": [
    { "name": "张三", "member_code": "2026001", "note": "班长" },
    { "name": "李四", "member_code": "2026002" },
    { "name": "王五" }
  ]
}
```

- `on_duplicate`：`"skip"`（默认，跳过重复成员，适合幂等重跑）或 `"error"`（遇重复则整体回滚并返回 `409`）。
- 返回：`{ "created": [...], "skipped": [...], "created_count": 3, "skipped_count": 0 }`。

### 4.4 修改成员信息

- `PUT /api/groups/{group_id}/members/{member_id}` 或 `PATCH /api/groups/{group_id}/members/{member_id}`

```json
{
  "name": "张三丰",
  "member_code": "2026001",
  "note": "学习委员"
}
```

### 4.5 删除单个成员

- `DELETE /api/groups/{group_id}/members/{member_id}`

### 4.6 批量删除成员

- `POST /api/groups/{group_id}/members/batch-delete`

```json
{
  "member_ids": [1, 2, 3]
}
```

---

## 5. 课程管理 API (`/api/courses`)

每个课程关联一个分组，创建后会自动生成唯一的 8 位签到 `checkin_key`（也支持手动传入自定义 key）。

### 5.1 查询课程列表（支持按 3 种状态分类筛选）

- `GET /api/courses`
- 可选查询参数：
  - `status`：`not_started` | `in_progress` | `ended`
  - `group_id`：按分组 ID 筛选
  - `search`：按课程名、说明、分组名或 `checkin_key` 模糊搜索

响应示例 (`200 OK`):

```json
{
  "server_time": "2026-12-13T17:00:00",
  "counts": {
    "all": 3,
    "not_started": 1,
    "in_progress": 1,
    "ended": 1
  },
  "items": [
    {
      "id": 1,
      "title": "高等数学（第3周）",
      "description": "一教 201",
      "group_id": 1,
      "group_name": "计算机2026级1班",
      "checkin_key": "7K9M2PQA",
      "checkin_start_time": "2026-12-13T16:50:00",
      "auto_end_time": "2026-12-13T18:00:00",
      "status": "in_progress",
      "status_label": "进行中",
      "attendance_summary": {
        "total_members": 32,
        "marked_count": 28,
        "unmarked_count": 4,
        "normal_count": 25,
        "late_only_count": 2,
        "early_leave_only_count": 0,
        "late_and_early_leave_count": 1,
        "late_total_count": 3,
        "early_leave_total_count": 1,
        "leave_count": 1,
        "absent_marked_count": 0,
        "absent_effective_count": 3
      },
      "annotations": "@张三 因家事请假一次",
      "annotations_updated_at": "2026-12-13T16:58:00",
      "created_at": "2026-12-13T16:35:00",
      "updated_at": "2026-12-13T16:35:00"
    }
  ]
}
```

### 5.2 创建单个课程

- `POST /api/courses`

```json
{
  "title": "高等数学（第3周）",
  "description": "一教 201",
  "group_id": 1,
  "checkin_start_time": "2026-12-13T18:00:00",
  "auto_end_time": "2026-12-13T19:30:00"
}
```

> 可选传入 `"checkin_key": "MATH03"` 自定义 key；省略则自动生成 8 位不混淆大写字母数字 key。

### 5.3 批量创建课程（Agent 推荐）

- `POST /api/courses/batch`

```json
{
  "courses": [
    {
      "title": "周一早课签到",
      "group_id": 1,
      "checkin_start_time": "2026-12-14T08:00:00",
      "auto_end_time": "2026-12-14T08:30:00"
    },
    {
      "title": "周三早课签到",
      "group_id": 1,
      "checkin_start_time": "2026-12-16T08:00:00",
      "auto_end_time": "2026-12-16T08:30:00"
    }
  ]
}
```

返回 `{ "created": [...], "created_count": 2 }`，每条课程均包含生成的 `checkin_key`。

### 5.4 查询 / 修改 / 删除课程

- `GET /api/courses/{course_id}`
- `PUT /api/courses/{course_id}` 或 `PATCH /api/courses/{course_id}`
- `DELETE /api/courses/{course_id}`

> 修改课程的 `group_id` 时，原分组下旧成员的签到记录会被清空以保持数据一致。

### 5.5 手动允许签入（会同步更改允许签入时间显示）

- `POST /api/courses/{course_id}/start`

请求体可为空 `{}`，或可选指定新的结束时间 / 持续时长：

```json
{
  "duration_minutes": 60
}
```
或：
```json
{
  "auto_end_time": "2026-12-13T20:00:00"
}
```

**行为说明**：
1. 立即将 `checkin_start_time` 更新为当前服务端时间（页面时间显示同步变更）。
2. 若原 `auto_end_time` 晚于当前时间且未传参数，则保持原 `auto_end_time` 不变；若原课程已结束（`auto_end_time <= 当前时间`）且未传参数，则自动顺延 60 分钟，使课程立即进入 `in_progress`（进行中）。

### 5.6 手动终止（会同步更改自动终止时间显示）

- `POST /api/courses/{course_id}/end`

**行为说明**：
1. 立即将 `auto_end_time` 更新为当前服务端时间（页面时间显示同步变更）。
2. 若课程原本尚未开始（`checkin_start_time > 当前时间`），同步将 `checkin_start_time` 调整为当前时间。
3. 课程立即进入 `ended`（已结束），`/attend` 立即停止接收签到。

### 5.7 重新生成签到 Key

- `POST /api/courses/{course_id}/regenerate-key`

### 5.8 更新课程批注（请假原因与课堂琐事）

- `PUT /api/courses/{course_id}/annotations`（管理员可随时编辑，不受课程是否已结束限制）

```json
{
  "annotations": "@张三 因出差请假\n@李四 今天协助司琴"
}
```

---

## 6. 签到记录管理 API（管理员本机调用）

### 6.1 查看课程完整签到名单与统计

- `GET /api/courses/{course_id}/attendance`

### 6.2 管理员设置/修改单个成员签到状态

- `PUT /api/courses/{course_id}/attendance/{member_id}`

```json
{
  "statuses": ["late", "early_leave"],
  "note": "迟到15分钟且提前离开"
}
```

### 6.3 管理员清除单个成员签到标记（恢复为未签到）

- `DELETE /api/courses/{course_id}/attendance/{member_id}`

### 6.4 管理员批量更新签到状态 / 一键将未签标记为缺勤

- `POST /api/courses/{course_id}/attendance/batch`

```json
{
  "records": [
    { "member_id": 1, "statuses": ["normal"], "note": "" },
    { "member_id": 2, "statuses": ["late", "early_leave"], "note": "迟到且早退" }
  ],
  "mark_unmarked_absent": true
}
```

---

## 7. 局域网公开签到 API (`/api/attend`)

局域网客户端通过 `/attend` 页面调用以下接口（无需本机限制，但必须持有有效 `checkin_key`）：

- `GET /api/attend/{checkin_key}` — 获取该课程信息、时间窗口、状态、分组成员列表及实时签到情况。
- `POST /api/attend/{checkin_key}/checkin` — 提交或更新成员签到状态（仅当课程处于 `in_progress` 时允许）：
  ```json
  {
    "member_id": 1,
    "statuses": ["normal"],
    "note": ""
  }
  ```
- `DELETE /api/attend/{checkin_key}/checkin/{member_id}` — 课程进行中撤销某成员的签到标记（归位为 `["absent"]`）。
- `PUT /api/attend/{checkin_key}/annotations` — 课程进行中更新本节课程的批注内容（用于记录请假原因与课堂琐事，支持 `@姓名` 高亮）：
  ```json
  {
    "annotations": "@张三 家里有事请假"
  }
  ```

### 7.1 局域网公开建议箱 API (`/api/advice`)

- `POST /api/advice`（遵循 `/attend` 开放策略，默认开放局域网；适配手机端 `/advice` 页面）：
  ```json
  {
    "is_anonymous": true,
    "author_name": "",
    "contact": "",
    "category": "功能建议",
    "content": "希望签到界面可以筛选未签到成员"
  }
  ```
  > 若 `is_anonymous` 为 `false`（实名提交），`author_name` 必填。

### 7.2 管理员建议箱与鉴权 API

- `GET /api/auth/status` — 检查当前请求是否已通过管理员 Token 鉴权。
- `POST /api/auth/login` — Body `{"token": "Admin123"}`，验证通过后下发 `HttpOnly` Cookie。
- `POST /api/auth/logout` — 清除管理登录 Cookie。
- `GET /api/admin/advices?status=<pending|reviewed|adopted>&anonymous=<true|false>&search=<关键词>` — 管理员查询建议列表与状态计数。
- `PATCH /api/admin/advices/{advice_id}` — 管理员更新建议处理状态（`pending` / `reviewed` / `adopted`）与管理员备注（`admin_note`）。
- `DELETE /api/admin/advices/{advice_id}` — 管理员删除指定建议。

---

## 8. 系统信息、数据总览与设置/存储 API

- `GET /api/system/info`（默认仅本机）— 返回本机所有可用局域网网卡信息 `lan_interfaces`（含网卡名称、IP、完整 `/attend` 地址及推荐标记）、`lan_ips`、`attend_urls`、当前生效路由策略与服务端时间。
- `GET /api/system/overview?group_id=<可选分组ID>&start_time=<可选起点>&end_time=<可选终点>`（默认仅本机）— 按圈定的时间统计分区（支持 `YYYY-MM-DD` 或 `YYYY-MM-DDTHH:MM:SS`）与可选分组聚合数据，返回全局指标 `totals`、按课程明细 `course_details`、按分组明细 `group_stats` 以及按成员明细 `member_ranking`（含成员在分区内的逐课签到记录 `course_records`）。
- `GET /api/system/settings` / `PUT /api/system/settings`（默认仅本机，需管理员 Token）— 读取或实时修改 `/admin` 与 `/attend` 的开放对象（`admin_access`、`attend_access` 均支持 `"localhost"` 或 `"lan"`）以及管理员鉴权 Token（`admin_token`，至少 4 位），写入 `Data/settings.json` 并热生效无需重启。
- `GET /api/system/storage`（默认仅本机）— 查看 `Data/` 目录路径、分组/课程/配置文件统计、文件大小与磁盘剩余空间。
- `GET /api/system/storage/preview?path=groups/group_1.json`（默认仅本机）— 安全预览 `Data/` 目录下单个 JSON 文件的纯明文内容。
- `GET /api/system/update/status?fetch=true`（默认仅本机）— 匹配当前仓库 `origin` 远程地址与分支，返回本地/远程最新提交、领先/落后提交数、工作区状态及待拉取提交日志。
- `POST /api/system/update/pull`（默认仅本机）— 工作区干净时以 `--ff-only` 安全拉取远程更新，若依赖变更自动执行 `uv sync`。
- `GET /api/system/verses?category=<分类>&search=<关键词>`（默认仅本机）— 查询金句库配置、分类统计与金句列表。
- `PUT /api/system/verses/config`（默认仅本机）— 修改 `/attend` 金句滚动总开关（`enabled`）、轮播间隔（`interval_seconds`）、随机/顺序（`shuffle`）与启用分类（`enabled_categories`）。
- `POST /api/system/verses` / `POST /api/system/verses/batch` / `PUT /api/system/verses/{id}` / `DELETE /api/system/verses/{id}` / `POST /api/system/verses/reset`（默认仅本机）— 单条/批量管理或恢复默认 200 条金句库。
- `GET /api/attend/public/verses`（跟随 `/attend` 开放策略，默认开放局域网）— 获取当前启用的滚动金句列表供 `/attend` 页面展示。

---

## 9. Agent 批量化操作端到端示例 (Python)

```python
import httpx

BASE = "http://127.0.0.1:8000"
ADMIN_TOKEN = "Admin123"  # 若已修改默认 Token，请同步替换

with httpx.Client(
    base_url=BASE,
    headers={"X-Admin-Token": ADMIN_TOKEN},
    timeout=10.0,
) as client:
    # 1. 批量创建分组并一并导入成员
    g_res = client.post(
        "/api/groups/batch",
        json={
            "on_duplicate": "skip",
            "groups": [
                {
                    "name": "AI实验班",
                    "description": "2026秋季",
                    "members": [
                        {"name": "张三", "member_code": "2026001", "note": "组长"},
                        {"name": "李四", "member_code": "2026002"},
                        {"name": "王五", "member_code": "2026003"},
                    ],
                }
            ],
        },
    )
    g_res.raise_for_status()
    groups = client.get("/api/groups", params={"search": "AI实验班"}).json()
    group_id = groups[0]["id"]

    # 2. 追加批量导入更多成员
    client.post(
        f"/api/groups/{group_id}/members/batch",
        json={
            "on_duplicate": "skip",
            "members": [
                {"name": "赵六", "member_code": "2026004"},
                {"name": "钱七", "member_code": "2026005"},
            ],
        },
    ).raise_for_status()

    # 3. 批量创建多节课程
    c_res = client.post(
        "/api/courses/batch",
        json={
            "courses": [
                {
                    "title": "AI实验课 第1讲",
                    "group_id": group_id,
                    "checkin_start_time": "2026-12-14T09:00:00",
                    "auto_end_time": "2026-12-14T11:00:00",
                },
                {
                    "title": "AI实验课 第2讲",
                    "group_id": group_id,
                    "checkin_start_time": "2026-12-16T09:00:00",
                    "auto_end_time": "2026-12-16T11:00:00",
                },
            ]
        },
    )
    c_res.raise_for_status()

    # 4. 获取局域网地址并打印每门课的签到 Key 与直达链接
    sys_info = client.get("/api/system/info").json()
    attend_base = sys_info["attend_urls"][0]
    for course in c_res.json()["created"]:
        print(
            f"{course['title']} | Key={course['checkin_key']} | "
            f"链接={attend_base}?key={course['checkin_key']}"
        )
```
