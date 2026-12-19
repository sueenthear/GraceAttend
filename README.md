# GraceAttend

轻量级局域网考勤签到 Web 系统，基于 Python (`uv`) + FastAPI 构建，数据以 **纯明文 JSON 文件** 存储在 `Data/` 目录下。

> Author: **Sue Enthear** · powered by Gemini
> 在线静态展示与交互体验页：https://sueenthear.github.io/GraceAttend/

## 核心特性

- **双主路由与网络隔离**：
  - `/admin`：管理员后台（**仅允许本机 `127.0.0.1` / `localhost` 访问**）。
  - `/attend`：课程签到页（**开放局域网访问**，输入课程 Key 开启对应分组名单签到）。
- **纯明文 JSON 存储（单分组单文件、单课程单文件）**：
  - `Data/groups/group_<id>.json`：保存单个分组信息及全部成员。
  - `Data/courses/course_<id>.json`：保存单个课程信息、签到 Key、签入/终止时间及全部签到记录。
- **分组与成员管理**：支持分组 CRUD、成员 CRUD、文本批量导入与批量删除。
- **课程管理**：
  - 单课程绑定单分组，创建后自动生成唯一签到 `Key`。
  - 支持设置允许签入时间与自动终止时间，按 **未开始 / 进行中 / 已结束** 三类管理。
  - 支持 **手动允许签入** 与 **手动终止**，并同步更新对应的显示时间。
- **多维度签到状态**：支持 **正常 / 迟到 / 早退 / 缺勤**，其中 **迟到与早退可共选**。
- **Agent 友好 API**：所有管理与批量接口详见 [agentuse.md](./agentuse.md)。

## 快速启动

```bash
uv sync
uv run graceattend
```

默认监听 `0.0.0.0:8000`：
- 本机管理后台：`http://127.0.0.1:8000/admin`
- 局域网签到页：`http://<你的局域网IP>:8000/attend`

## 运行测试

```bash
uv run pytest
```
