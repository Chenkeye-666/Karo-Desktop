# Karo API 契约（/api/v1 · 唯一真源 · 86 端点 · V0.3 本地开发）

> `account`（14 已实现）、`timer`（9 已实现）、`twin`（17 已实现）、`brain`（17 已实现）、`solve`（10 已实现）、`palace`（12 已实现）与 `los`（7 已实现）共 **86** 个契约端点（86 已实现）；message 含「负责人 / Sprint / 功能号 / 规格书章节」。

## 通用约定
- 必带 `X-Client-Timezone`（缺失/非法 400）；普通 JSON 成功 `{data,meta}`，失败 `{error,meta}`；除 otp/send、login、wechat/login 外均需 `Authorization: Bearer`。
- userId 只从 JWT 取；资源越权或不存在 404；标「后续」的接口在未切换实现前按契约返回 501。
- **通用探针**：`GET /healthz` 位于 `/api/v1/` 之外，不要求 `X-Client-Timezone` 与 JWT，返回 `200 {"data": {"status": "ok"}, "meta": {...}}`（仅运维探活，不计入 81 个业务契约端点）。
- **微信 PATCH 转发适配**：小程序端对 `PATCH` 接口发同路径 `POST` + `X-HTTP-Method-Override: PATCH`，后端 Flask WSGI 白名单中间件自动改写为 `PATCH`（覆盖 `/account/me`、`/timer/sessions/{id}`、`/solve/wrongs/{id}`、`/palace/items/{id}`、`/palace/room`、`/brain/notes/{id}`）；原生 `PATCH` 照常可用。
- **统一 NDJSON 流式约定**（`POST /twin/messages`、`POST /solve/sessions`、`POST /brain/chat` 共用 `app/common/streaming.py`）：
  - 请求头带 `Content-Type: application/json`、`Accept: application/x-ndjson`；
  - 成功响应头：`Content-Type: application/x-ndjson; charset=utf-8`、`Cache-Control: no-cache`、`X-Accel-Buffering: no`；
  - UTF-8 每行一条完整 JSON（`\n` 结尾）：增量发 `{"type":"delta","text":"新增文字"}`；`POST /twin/messages` 启用多步自主工具调用时可穿插发 `{"type":"tool_call","tool":"...","label":"..."}` 与 `{"type":"tool_result","tool":"...","label":"...","ok":true,"summary":"..."}`；服务端落库成功后发且仅发一次 `{"type":"done","data":{...}}`；
  - 失败约定：首行发出前报错返回标准 HTTP 4xx/5xx + 普通错误 JSON `{error,meta}`；流开始后报错发一行 `{"error":{"code":"STREAM_INTERRUPTED","message":"生成中断，请重试"}}` 后关闭；缺少 `done` 按失败处理，服务端不落库、前端保留输入可手动重试。

## account 账号与画像（14 · B · W1-W2 / V0.2 / V0.3）
- ★ ACC-01 POST /account/otp/send — 发送验证码（Sprint W1 / 规格书 §1 ACC-01）
- ★ ACC-01 POST /account/login — 登录 / 自动建档（Sprint W1 / 规格书 §1 ACC-01）
- ★ ACC-02 POST /account/wechat/login — 微信快捷登录（Sprint W5 / 规格书 §1 ACC-02）
- ★ ACC-03 GET /account/me — 我的账号资料（Sprint W1 / 规格书 §1 ACC-03）
- ★ ACC-03 PATCH /account/me — 修改资料（Sprint W1 / 规格书 §1 ACC-03）
- ★ ACC-06 GET /account/profile — 画像标签 + 隐私开关（Sprint W2 / 规格书 §1 ACC-06）
- ★ ACC-06 PUT /account/privacy — 更新隐私偏好（Sprint W2 / 规格书 §1 ACC-06）
- ACC-04 POST /account/questionnaire — 提交 / 重测 25 题问卷（Sprint W2 / 规格书 §1 ACC-04）
- ACC-07 GET /account/devices — 登录设备列表（Sprint W2 / 规格书 §1 ACC-07）
- ACC-07 DELETE /account/devices/{id} — 下线指定登录设备（Sprint W5 / 规格书 §1 ACC-07）
- ACC-08 POST /account/data-export — 发起个人学习数据导出申请（Sprint V0.3 / 规格书 §1 ACC-08）
- ACC-08 GET /account/data-requests — 查看数据导出与注销申请状态（Sprint V0.3 / 规格书 §1 ACC-08）
- ACC-08 POST /account/delete-request — 发起 7 天冷静期账号注销申请（Sprint V0.3 / 规格书 §1 ACC-08）
- ACC-08 POST /account/delete-request/cancel — 冷静期内撤回账号注销申请（Sprint V0.3 / 规格书 §1 ACC-08）

## timer 专注时钟（9 · C · W1-W2）
- ★ TMR-01 POST /timer/sessions — 开始专注（Sprint W1 / 规格书 §2 TMR-01）
- ★ TMR-01 PATCH /timer/sessions/{id} — 暂停 / 继续 / 心跳（Sprint W1 / 规格书 §2 TMR-01）
- ★ TMR-07 POST /timer/sessions/{id}/complete — 完成专注（结算 + 连签，幂等）（Sprint W1 / 规格书 §2 TMR-07）
- ★ TMR-01 POST /timer/sessions/{id}/abort — 放弃本次专注（Sprint W1 / 规格书 §2 TMR-01）
- ★ TMR-08 GET /timer/sessions/active — 进行中会话（重启恢复）（Sprint W1 / 规格书 §2 TMR-08）
- ★ TMR-08 GET /timer/sessions — 专注历史（Sprint W1 / 规格书 §2 TMR-08）
- ★ TMR-08 GET /timer/stats — 今日 / 本周统计（Sprint W1 / 规格书 §2 TMR-08）
- TMR-05 POST /timer/sessions/{id}/interrupt — 中断上报（Sprint W2 / 规格书 §2 TMR-05）
- TMR-08 GET /timer/stats/month — 月度统计（Sprint W2 / 规格书 §2 TMR-08）

## twin 数字孪生（学伴）（18 · B · W3-W4 / V0.3）
- ★ TWN-02 POST /twin/config — 形象选择（Sprint W3 / 规格书 §3 TWN-02）
- ★ TWN-07 GET /twin/profile — 亲密度 / 学伴资料（Sprint W3 / 规格书 §3 TWN-07）
- ★ TWN-08 GET /twin/messages — 历史会话（Sprint W3 / 规格书 §3 TWN-08）
- ★ TWN-03 POST /twin/messages — 流式对话（Sprint W3 / 规格书 §3 TWN-03）
- TWN-08 DELETE /twin/messages — 清空指定学伴会话记录（Sprint V0.3 / 规格书 §3 TWN-08）
- TWN-08 DELETE /twin/messages/{id} — 删除本人单条对话消息（Sprint V0.3 / 规格书 §3 TWN-08）
- TWN-04 POST /twin/memory/search — 长期记忆检索（Sprint V0.3 / 规格书 §3 TWN-04）
- TWN-04 GET /twin/memories — 长期记忆分页列表（Sprint V0.3 / 规格书 §3 TWN-04）
- TWN-04 DELETE /twin/memories/{id} — 手动删除单条长期记忆（Sprint V0.3 / 规格书 §3 TWN-04）
- TWN-06 GET /twin/proactive — 主动消息列表（Sprint V0.3 / 规格书 §3 TWN-06）
- TWN-09 POST /twin/proactive/{id}/reply — 小纸条背面回信与学伴回笺（Sprint V0.3 / 规格书 §3 TWN-09）
- TWN-07 POST /twin/intimacy — 亲密度事件上报（Sprint W3 / 规格书 §3 TWN-07）
- TWN-05 GET /twin/mood — 当前情绪状态（Sprint W7 / 规格书 §3 TWN-05）
- TWN-05 POST /twin/mood/reset — 重置当前情绪状态（Sprint W7 / 规格书 §3 TWN-05）
- TWN-10 GET /twin/study-sessions — 获取当前活跃与近期交互式带学复习计划（Sprint V0.3 / 规格书 §3 TWN-10）
- TWN-10 POST /twin/study-sessions — 创建交互式带学计划（支持按资料库文件自动拆章）（Sprint V0.3 / 规格书 §3 TWN-10）
- TWN-10 PATCH /twin/study-sessions/{id} — 更新带学节点进度、资料断点与归档/重启（Sprint V0.3 / 规格书 §3 TWN-10）
- TWN-10 DELETE /twin/study-sessions/{id} — 删除指定带学复习计划（Sprint V0.3 / 规格书 §3 TWN-10）

## brain 智脑（学习大脑）（17 · B · W4 / V0.2 / V0.3）
- ★ BRN-01 POST /brain/files — 上传并解析文件（Sprint W4 / 规格书 §4 BRN-01）
- ★ BRN-05 GET /brain/files — 文件列表 / 搜索筛选（Sprint W4 / 规格书 §4 BRN-05）
- ★ BRN-01 GET /brain/files/{id} — 文件详情与切片（Sprint W4 / 规格书 §4 BRN-01）
- BRN-06 DELETE /brain/files/{id} — 删除文件（软删与宫殿解绑）（Sprint W7 / 规格书 §4 BRN-06）
- ★ BRN-02 POST /brain/notes — 写 Markdown 笔记（Sprint W4 / 规格书 §4 BRN-02）
- BRN-02 GET /brain/notes — 笔记列表 / 搜索筛选（Sprint W7 / 规格书 §4 BRN-02）
- ★ BRN-02 GET /brain/notes/{id} — 笔记详情（Sprint W4 / 规格书 §4 BRN-02）
- BRN-06 PATCH /brain/notes/{id} — 编辑笔记 / 自动草稿（Sprint W7 / 规格书 §4 BRN-06）
- BRN-06 DELETE /brain/notes/{id} — 删除笔记（软删与宫殿解绑）（Sprint W7 / 规格书 §4 BRN-06）
- BRN-03 POST /brain/diaries — 写学习日记（Sprint W4 / 规格书 §4 BRN-03）
- BRN-03 GET /brain/diaries — 日记时间线（Sprint W4 / 规格书 §4 BRN-03）
- BRN-04 POST /brain/chat — 带引用的资料问答（Sprint W6 / 规格书 §4 BRN-04）
- BRN-08 POST /brain/flashcards — 创建 SM-2 复习闪卡（Sprint V0.3 / 规格书 §4 BRN-08）
- BRN-08 GET /brain/flashcards — 闪卡列表与今日待复习队列（Sprint V0.3 / 规格书 §4 BRN-08）
- BRN-08 POST /brain/flashcards/{id}/review — 提交 SM-2 闪卡复习评分（Sprint V0.3 / 规格书 §4 BRN-08）
- BRN-08 DELETE /brain/flashcards/{id} — 删除复习闪卡（Sprint V0.3 / 规格书 §4 BRN-08）
- BRN-09 POST /brain/ai-assist — 智脑 AI 辅助（今日复盘总结 / 费曼语义点评 / 划词提炼闪卡）（Sprint V0.3 / 规格书 §4 BRN-09）

## solve AI解题室（10 · C · W3-W4）
- SLV-01 POST /solve/ocr — 拍照 OCR 识题（Sprint W3 / 规格书 §5 SLV-01）
- ★ SLV-03 POST /solve/sessions — 提交求解（流式）（Sprint W3 / 规格书 §5 SLV-03）
- ★ SLV-03 GET /solve/sessions/{id} — 解题结果（Sprint W3 / 规格书 §5 SLV-03）
- SLV-06 GET /solve/sessions — 解题历史（Sprint V0.3 / 规格书 §3 SLV-06）
- ★ SLV-04 POST /solve/wrongs — 一键收入错题本（Sprint W3 / 规格书 §5 SLV-04）
- ★ SLV-05 GET /solve/wrongs — 错题筛选 / 重做（Sprint W3 / 规格书 §5 SLV-05）
- SLV-05 PATCH /solve/wrongs/{id} — 补错因 / 标记掌握（Sprint W3 / 规格书 §5 SLV-05）
- SLV-05 DELETE /solve/wrongs/{id} — 删除错题（Sprint W3 / 规格书 §5 SLV-05）
- SLV-07 POST /solve/hints — 引导式分步求解（Sprint V0.3 / 规格书 §3 SLV-07）
- SLV-08 POST /solve/variants — 变式题推荐（Sprint V0.3 / 规格书 §3 SLV-08）

## palace 记忆宫殿（12 · C · W4 / V0.3）
- ★ PLS-01 GET /palace/room — 房间初始化 / 读取（Sprint W4 / 规格书 §6 PLS-01）
- ★ PLS-02 POST /palace/items — 摆放物品（Sprint W4 / 规格书 §6 PLS-02）
- ★ PLS-05 PATCH /palace/items/{id} — 移动 / 重命名物品（Sprint W4 / 规格书 §6 PLS-05）
- PLS-05 DELETE /palace/items/{id} — 删除物品（Sprint W4 / 规格书 §6 PLS-05）
- ★ PLS-03 POST /palace/items/{id}/link — 链接文件 / 笔记 / 错题（Sprint W4 / 规格书 §6 PLS-03）
- ★ PLS-04 POST /palace/items/{id}/review — 点击复习并记录（Sprint W4 / 规格书 §6 PLS-04）
- PLS-08 POST /palace/items/{id}/books — 向书柜/家具放入藏书（Sprint V0.3 / 规格书 §6 PLS-08）
- PLS-08 DELETE /palace/items/{id}/books/{book_id} — 从书柜取出藏书（Sprint V0.3 / 规格书 §6 PLS-08）
- PLS-08 POST /palace/items/{id}/books/{book_id}/review — 翻阅柜内指定藏书并打卡复习（Sprint V0.3 / 规格书 §6 PLS-08）
- PLS-05 GET /palace/items — 物品管理列表（Sprint W4 / 规格书 §6 PLS-05）
- PLS-06 GET /palace/rewards — 奖励物品列表（Sprint V0.3 / 规格书 §6 PLS-06）
- PLS-07 PATCH /palace/room — 主题切换（Sprint V0.3 / 规格书 §6 PLS-07）

## los 总智能体 Learning OS（7 · B · V0.3 轻量同库）
- LOS-01 POST /los/events — 幂等接入学习领域事件（Sprint V0.3 / 规格书 §7 LOS-01）
- LOS-02 GET /los/profile — 读取统一学情画像投影（Sprint V0.3 / 规格书 §7 LOS-02）
- LOS-02 POST /los/profile/rebuild — 基于事件流重放重建学情画像（Sprint V0.3 / 规格书 §7 LOS-02）
- LOS-05 GET /los/signals — 拉取当前有效学习建议与采纳/护栏状态（Sprint V0.3 / 规格书 §7 LOS-05）
- LOS-03 POST /los/signals/evaluate — 运行规则引擎、AI 决策增强与护栏策略生成建议（Sprint V0.3 / 规格书 §7 LOS-03）
- LOS-06 POST /los/signals/{id}/feedback — 记录建议采纳/稍后/忽略反馈并驱动冷却与采纳率统计（Sprint V0.3 / 规格书 §7 LOS-06）
- LOS-08 GET /los/weekly-report — 按客户端时区生成自然周学习周报（专注趋势、薄弱科目、闪卡遗忘曲线与学伴鼓励）（Sprint V0.3 / 规格书 §7 LOS-08）

## W3 联调协议补充（2026-12-10 三方确认）
- **计时中断（`TMR-05`）**：`POST /timer/sessions/{id}/interrupt` 入参 `{"count": 1}`（范围 1–99，默认 1，本期固定传 1），前端节流、后端直接累加 `interrupt_count`，返回标准成功信封。
- **学伴（`TWN-02/03/05/07/08`）**：
  - `avatar_id` 支持内置角色 `"a1" | "a2" | "a3" | "a4"` 及自定义 OC（`"custom"` 或 `"oc_*"`）；未选形象时 `GET /twin/profile` 默认返回 `{"avatar_id": "a1", "intimacy": 0}`；
  - `GET /twin/messages` 按 `id` 倒序返回 `{items, next_before_id}`（无历史 `items: []`，无下一页 `next_before_id: null`）；
  - `POST /twin/messages` 流结束发 `done.data.{user_message, message}`，两条均含数值 `id`、`role`、`content`、UTC `created_at`；仅流生成完整后同一事务落双消息，断流不落库；
  - 亲密度统一由前端在对话成功后调用 `POST /twin/intimacy` 计分，`/twin/messages` 内部不重复累加。
- **解题（`SLV-01~05`）**：
  - `POST /solve/ocr`（multipart `file <= 10MB`，格式 `png/jpg/jpeg`，可选 `subject_tag`）：不写 `solve_session`，回 `{question_text, image_url?, uncertain_segments: string[]}`（无存疑片段返回 `[]`，不用 `null`）；超限返回 `413 FILE_TOO_LARGE`；
  - `POST /solve/sessions`（流式 NDJSON，与 `TWN-03` 同口径）：`delta.text` 输出用户可读的解题文本；仅在流生成完整后解析结构化结果并单事务落库 `solve_session(status='solved')`，落库成功后发且仅发一次 `{"type":"done","data":{"session_id": <正整数>}}`；流中断发 `STREAM_INTERRUPTED` 且**不落库**（不留孤儿 `solving`/`failed` 记录）；
  - `GET /solve/sessions/{id}` 回 `{id, subject_tag, source, question_text, image_url, solution_steps: string[], final_answer: string, knowledge_tags: string[], needs_review: boolean, created_at}`（`needs_review` 必为布尔值）；
  - `POST /solve/wrongs` 按 `(user_id, question_hash)` 唯一约束去重，重复收录返回 `409 WRONG_DUPLICATE`；`GET /solve/wrongs`（可选 `subject_tag`/`review_status`，空串视为不筛）回 `{items: [{id, session_id, question_text, subject_tag, answer, knowledge_tags, wrong_reason, review_status, reviewed_at, created_at}]}`；`PATCH /solve/wrongs/{id}` 至少传一项（允许 `wrong_reason: ""` 清空错因），`review_status` 枚举 `new / reviewed / mastered`；`DELETE /solve/wrongs/{id}` 固定返回 `200 {"data": {}, "meta": {...}}`（非空响应体，绝不返回 204）；
  - 跨模块只读归属校验：`solve/service.py` 暴露 `get_linkable_resource(user_id, resource_type, resource_id)`（支持 `resource_type="wrong"`），仅返回纯 dict `{id, type: "wrong", title, content}` 或 `None`，供 `palace` `PLS-03/04` 调用，严禁跨模块 JOIN。

## W4 联调协议补充（2026-12-13 冻结：智脑 & 记忆宫殿）
- **智脑（`BRN-01/02/03/05`）**：
  - `POST /brain/files`（multipart `file <= 20MB`，白名单 `pdf/png/jpg/jpeg/doc/docx/txt`，可选 `subject_tag`、`filename`（小程序透传原始文件名 `selected.name`，≤128 字））：超限 `413 FILE_TOO_LARGE`，同用户同 hash 重复 `409 FILE_DUPLICATE`（`parse_status=failed` 或超时卡死 `parsing` 允许重传重试），后台解析生成 `summary` 与 `brain_chunk`；
  - `GET /brain/files`（`keyword/file_type/subject_tag/page/page_size`）回 `{items, total, page}`；`GET /brain/files/{id}` 回文件详情 + `chunks: [{seq, content}]`；
  - `POST /brain/notes`（`title <= 128`、`content_md <= 20000`、`tags?: string[]`）回完整笔记；`GET /brain/notes/{id}` 仅本人可见；
  - `POST /brain/diaries`（`entry_date`、`mood <= 16`、`content <= 2000`，同日可多篇）；`GET /brain/diaries`（`start_date/end_date/page/page_size`）按 `entry_date DESC, id DESC` 回 `{items, total, page}`；
  - 跨模块只读归属校验：`brain/service.py` 暴露 `get_linkable_resource(user_id, resource_type, resource_id)` 返回纯 dict `{id, type, title, content, parse_status?}` 或 `None`，供 `palace` `PLS-03/04` 调用。
- **记忆宫殿（`PLS-01~05`）**：
  - `GET /palace/room`：首次访问自动初始化默认房间（`theme='library'`、`grid_w=10`、`grid_h=10`）及 2 件默认物品（`uk_room_user` 并发安全），回 `{room: {id, theme, grid_w, grid_h}, items: [PalaceItem]}`；
  - `PalaceItem` 字段：`{id, room_id, item_type, skin_id, grid_x, grid_y, z_index, link_type, link_id, name, is_reward, review_count, last_review_at}`；
  - `POST /palace/items`（`201`）：入参 `{item_type, grid_x, grid_y, skin_id?, z_index?, name?}`，校验 `0 <= grid_x < room.grid_w` 且 `0 <= grid_y < room.grid_h`；房间物品上限 20 件（超限 `409 PALACE_SLOT_LIMIT`）；目标格已被占用时按曼哈顿距离最小（同距优先 `grid_y` 更小、再 `grid_x` 更小）自动避让至最近空位，回新物品对象；
  - `GET /palace/items`：回 `{items: [PalaceItem]}`；
  - `PATCH /palace/items/{id}`：入参至少传 `name`（去空白 1–64 字）或成对 `{grid_x, grid_y}`（房间边界内）；目标格已被其他物品占用时返回 `409 PALACE_SLOT_OCCUPIED`；回更新后的 `PalaceItem`；
  - `DELETE /palace/items/{id}`：奖励物品（`is_reward=true`）禁止删除并返回 `409 PALACE_REWARD_LOCKED`；删除物品不删关联的源资料/笔记/错题；固定返回 `200 {"data": {}, "meta": {...}}`（非空响应体，绝不返回 204）；
  - `POST /palace/items/{id}/link`：入参 `{link_type: "file"|"note"|"wrong", link_id: 正整数}`；通过 `brain/service.py:get_linkable_resource` 或 `solve/service.py:get_linkable_resource` 校验本人归属（严禁跨模块 JOIN），资源不存在或越权返回 `404 NOT_FOUND`，若关联文件 `parse_status == "failed"` 返回 `409 PALACE_LINK_UNAVAILABLE`；绑定成功更新 `link_type`/`link_id`（仅当原 `name` 为空时用资源标题补齐），回更新后的 `PalaceItem`；
  - `POST /palace/items/{id}/review`：未绑定资源（`link_type == "none"` 或 `link_id is None`）返回 `409 PALACE_ITEM_UNLINKED`；关联资源已被删返回 `404 NOT_FOUND`；解析失败返回 `409 PALACE_LINK_UNAVAILABLE`；原子累加 `review_count += 1` 并更新 `last_review_at`，回 `{item_id, title, content, review_count, last_review_at}`。

## V0.2 联调协议冻结（2026-12-20 基线）
- **全站统一科目标签与自定义科目（`timer` / `solve` / `brain` 共用 `app/common/subjects.py`）**：
  - 预置参考科目含 `["未分类", "数学", "英语", "政治", "专业课", "物理", "化学", "编程", "其他"]`，同时桌面端完全放行用户自定义的任意学习科目（清洗控制字符并折叠空白，长度 `1–32` 字）；
  - 写入侧：先 `strip()`，历史值 `"高数"` 自动映射为 `"数学"`，其余有效自定义科目原样保留；仅空串/空白/缺失统一降级为 `"未分类"`；
  - 查询筛选侧：空串/空白视为不筛选；`"高数"` 自动映射为 `"数学"`；任意自定义科目原样透传匹配（绝不静默降级为 `"未分类"`）；
  - `brain_note.tags` 为自由标签数组。
- **账号与微信登录（`ACC-02` / `ACC-07`）**：
  - `POST /account/wechat/login`（`ACC-02`，公开端点，个人主体小程序即可用）：前端调 `wx.login()` 获取临时 `code` 后提交 `{code, phone_code?, device_id?, platform?}`，后端调用微信 `jscode2session` 换取 `openid`（与可选 `unionid`），经 `user_oauth (provider='wechat', openid)` 查找或自动建档（`user_account.phone` 允许 `NULL`，响应 `user.phone` 仍保证为字符串 `""`），返回与 `/account/login` 完全一致的 `{access_token, is_new, user}`；微信上游校验失败/超时/未配置返回 `502 WECHAT_AUTH_FAILED`（绝不落库）；锁定/删除账号返回 `401 UNAUTHORIZED`；开发环境无 `WX_APPID`/`WX_APPSECRET` 时提供可控本地 mock，生产环境未配置密钥一律返回 `502 WECHAT_AUTH_FAILED`；
  - `DELETE /account/devices/{id}`（`ACC-07`）：将本人指定登录设备置 `revoked_at` 并吊销对应会话凭证，越权/不存在回 `404 NOT_FOUND`，成功固定回 `200 {"data": {}, "meta": {...}}`（绝不返回 204）。
- **智脑补齐与 RAG（`BRN-02` / `BRN-04` / `BRN-06`）**：
  - `GET /brain/notes`（`keyword/tag/page/page_size`）：按 `updated_at DESC, id DESC` 分页返回 `{items: [{id, title, summary, tags, version, updated_at}], total, page}`，取代前端本机 Storage 20 条上限；
  - `PATCH /brain/notes/{id}`（已在微信 PATCH 白名单内）：可选传 `title`/`content_md`/`tags` 与乐观锁 `version`；版本冲突返回 `409 NOTE_VERSION_CONFLICT`；
  - `DELETE /brain/files/{id}` 与 `DELETE /brain/notes/{id}`：软删本人记录、清理 `brain_chunk`（文件同步删存储对象并改写 hash 防重传 409），并调用 `palace/service.py` 公开函数自动解绑关联宫殿物品，成功固定回 `200 {"data": {}, "meta": {...}}`；
  - `POST /brain/chat`（`{question, scope?: "file"|"note"|"all"}`）：复用统一 NDJSON 流式协议，末帧 `done.data` 回 `{answer, citations: [{source_type, source_id, title, seq, snippet}]}`；零命中时不调大模型直接返回确定性提示与 `citations: []`。
- **学伴情绪、长期记忆与主动关怀（`TWN-04` / `TWN-05` / `TWN-06` / `TWN-07`）**：
  - `POST /twin/memory/search`（`{query, top_k?: 1..10}`）：基于本人对话沉淀的 `twin_memory` 执行 BM25+ 检索并返回 `{items: [{id, memory_type, content, score, source_message_id, created_at, updated_at}], personalized_enabled}`；零命中返回 `items: []` 不编造；关闭 `user_profile.personalized_rec` 后立即停用提炼、对话注入与检索；
  - `GET /twin/proactive`（可选查询参数 `call_name`/`companion_name`/`companion_style`）：混合驱动生成学伴私密小纸条并返回 `{items: [{id, scene, title, content, status, ai_generated, author_avatar_id, created_at, replies}], push_enabled, suppressed_reason}`；规则引擎决定何时触发（严格遵守 `user_profile.push_enabled` 开关、客户端本地 `07:30–22:30` 夜间静默、自然日与滚动 24h 双重上限 6 条及同类 6h 冷却），在配置真实 API Key 且开启 `personalized_rec` 时结合近期专注、错题、闪卡与学伴长期记忆由 AI 现写角色专属小纸条（无 Key/异常/触发违禁词时自动无缝降级预置模板），低落情绪（`crushed`）仅安抚不催促；
  - `POST /twin/proactive/{id}/reply`（`{content, avatar_id?, call_name?, companion_name?, companion_style?, sync_to_chat?: true}`）：在本人指定小纸条背面写入回信并生成学伴回笺（有真实 API Key 时顺着原纸条与历史往来由 AI 手写回笺，否则自动按角色人设兜底），首次回信自动赠送 `+5` 羁绊，支持同步写入 `twin_message` 聊天流，返回 `{note, user_reply, assistant_reply, intimacy_delta, intimacy, level, level_title, synced_to_chat}`；
  - `GET /twin/mood`：返回当前情绪与对应语气策略 `{emotion, label, mood_today, tone, tone_guidance, reduce_push, updated_at}`（未对话默认 `emotion="calm"`、`mood_today=""`；`mood_today` 按 `X-Client-Timezone` 自然日实时计算；`crushed` 时 `reduce_push=true`）；
  - `POST /twin/intimacy`：`event_type="daily_login"` 按客户端自然日单调递增幂等计分（同日重复或切回旧时区回退返回 `delta: 0` 且不重复累加）；`chat`（`+2`）/ `proactive_click`（`+5`）/ `focus_complete`（`+6`）保持每次上报原子累加。羁绊共 10 级（阈值 `0 / 20 / 60 / 120 / 200 / 300 / 430 / 590 / 780 / 1000`，满级 `Lv.10 星夜共约`）。
- **AI 解题室与记忆宫殿（`SLV-01/06/07` / `PLS-03/06/07`）**：
  - `POST /solve/ocr`（及 `BRN-01` 图片解析）：复用现有 OpenAI 兼容视觉大模型接口，走独立 `scope="ocr"` 日额度桶（`OCR_DAILY_QUOTA_PER_USER`，不挤占聊天/解题 `AI_DAILY_QUOTA_PER_USER`）；
  - `POST /palace/items/{id}/link` 扩展支持显式解绑：入参 `{"link_type": "none", "link_id": null}` 将物品重置为未关联状态；
  - `PATCH /palace/room`（已在微信 PATCH 白名单内）：切换未解锁主题返回 `409 PALACE_THEME_LOCKED`。

## V0.3 契约约定（`v0.3-dev` 隔离分支，待 V0.2 封板后合入）
- **学伴长期记忆管理（`TWN-04`）**：`GET /twin/memories` 按 `created_at DESC, id DESC` 分页返回本人长期记忆 `{items, total, page, personalized_enabled}`（支持 `memory_type` 筛选，关闭 `personalized_rec` 后仍允许用户查看与清理旧记忆）；`DELETE /twin/memories/{id}` 删除本人单条记忆并固定返回 `200 {"data": {}, "meta": {...}}`。
- **学伴交互式带学导师与复习闭环（`TWN-10`）**：`GET/POST/PATCH/DELETE /twin/study-sessions` 维护持久化带学计划（含知识点清单、当前焦点与资料精读断点 `next_chunk_offset`，传 `source_file_id` 自动提取全书章节目录），跨天跨 20 轮对话自动注入 Prompt 实现断点续讲；`POST /twin/messages` 支持 `quick_scene="tutor"` 与 `study_session_id`，并在 ReAct 工具集中提供 16 项全站闭环工具（含 `get_file_outline` 全书拆章、`manage_study_session` 进度推进、`review_flashcard` SM-2 打分、`update_wrong_status` 错题标掌握与 `record_wrong_question` 新盲区入错题本）。
- **智脑 SM-2 复习闪卡（`BRN-08`）**：`POST /brain/flashcards`（`201`）创建手动或关联 `file`/`note` 闪卡（强校验本人归属与未软删状态，科目复用 9 科字典）；`GET /brain/flashcards` 支持 `due_only`/`subject_tag` 分页查询并返回 `{items, total, due_count, page}`；`POST /brain/flashcards/{id}/review` 提交 `quality(0..5)` 严格整数评分更新 SM-2 `ease_factor`（1.30–3.00）、`interval_days`（封顶 365 天）与 `due_at`；`DELETE /brain/flashcards/{id}` 软删并固定返回 `200 {}`。
- **个人数据导出与 7 天冷静期注销（`ACC-08`）**：`POST /account/data-export`（`201`）生成只读可携带 JSON 导出快照 `{request, export_data}`（脱敏不暴露第三方 `openid`/`unionid`，DB `result_summary` 仅存聚合统计元信息，不触发跨模块写副作用）；`GET /account/data-requests` 分页查看本人申请记录 `{items, total, page}`；`POST /account/delete-request`（`201`）要求显式输入 `confirm_text="确认注销"` 进入 7 天冷静期（重复申请返回 `409 ACCOUNT_REQUEST_CONFLICT`，冷静期内仍允许导出与撤回）；`POST /account/delete-request/cancel`（`200`）撤回生效中的注销申请（无生效申请返回 `409 ACCOUNT_REQUEST_CONFLICT`）。
- **记忆宫殿多房间与多皮肤扩展（`PLS-01/02/05/06/07/08`）**：
  - 4 套独立房间（`library` / `warm_study` / `snow_cabin` / `cuphead_parlor`）：`GET /palace/room?theme=<theme>` 与 `GET /palace/items?theme=<theme>` 支持按主题切换独立房间，`POST /palace/items` 支持 `room_theme` 与 `skin_id`（`classic` / `cuphead` / `clay`，落地灯支持 `:lit` / `:off` 后缀）；
  - `PATCH /palace/items/{id}` 支持 `name`、成对 `{grid_x, grid_y}`、`skin_id`（皮肤切换与开关灯）以及 `target_room_theme`（跨房间搬家并自动避让占位）；成就纪念摆件全宫殿唯一。
- **LOS 总智能体轻量同库（`LOS-01`~`LOS-07`）**：`POST /los/events` 校验 `event_name`（前缀须匹配 `source_module`）/`event_id`/`payload`（不含 NaN/Infinity 且 ≤8KB）并按 `(user_id, event_name, event_id)` 幂等落库（新事件 `201`，重复事件 `200` 且 `duplicate=true`）；`GET /los/profile` 只读返回 4 维统一学情画像投影（未建档或缺失维度标 `status="unknown"`）；`POST /los/profile/rebuild` 按本人最近 5,000 条事件流全量重放重建，严禁反向写 6 个业务模块库表；`GET /los/signals` 只读拉取当前有效学习建议、30 日采纳率统计与护栏状态；`POST /los/signals/evaluate` 运行 LOS-03 5 大跨模块规则引擎 + LOS-04 可选 AI 决策排序与学伴口吻增强（无 Key/异常/关闭个性化时自动降级规则）+ LOS-07 疲惫护栏（最高优先级抑制高压催促并转推安抚/轻热身）、不限夜间静默、自然日上限 10 条与 12h 忽略冷却，并基于近 30 天按规则三态反馈与番茄完成记录执行平滑偏好权重自学习（返回 `preference_profile` 反向调节排序与推荐番茄时长）；`POST /los/signals/{id}/feedback`（`accepted`/`snoozed`/`dismissed`）更新建议状态、写入冷却截止时间与反馈审计记录并返回最新采纳统计与偏好画像。`POST /twin/messages` 在配置真实 LLM Key 时支持多步自主 Function Calling 协同工具（查询全景/错题/笔记、批量制闪卡、写笔记、收入记忆宫殿书架、预设番茄钟），流式透出 `tool_call`/`tool_result` NDJSON 帧并在不支持 `tools` 的模型上自动无缝降级。

## 错误码

| HTTP | code | 产生层 | 说明 |
|---|---|---|---|
| 400 | TIMEZONE_REQUIRED / TIMEZONE_INVALID | 框架 | 时区头缺失 / 非法 |
| 400 | OTP_INVALID | 业务 | 验证码错误或过期 |
| 401 | UNAUTHORIZED | 框架 | 未登录或 token 无效 |
| 404 | NOT_FOUND | 业务 | 资源不存在或不属于本人 |
| 409 | SESSION_ACTIVE / SESSION_STATE_INVALID | 业务 | 计时状态冲突 |
| 409 | WRONG_DUPLICATE | 业务 | 题目已在错题本（重复收录） |
| 409 | FILE_DUPLICATE | 业务 | 智脑同内容文件重复上传（hash 去重） |
| 409 | NOTE_VERSION_CONFLICT | 业务 | 编辑智脑笔记携带的 version 与当前版本冲突（乐观锁） |
| 409 | PALACE_SLOT_LIMIT | 业务 | 记忆宫殿房间物品数量已达上限（20 件） |
| 409 | PALACE_SLOT_OCCUPIED | 业务 | 记忆宫殿目标网格已被其他物品占用 |
| 409 | PALACE_REWARD_LOCKED | 业务 | 记忆宫殿奖励物品不可删除 |
| 409 | PALACE_ITEM_UNLINKED | 业务 | 记忆宫殿物品尚未关联资料，无法复习 |
| 409 | PALACE_LINK_UNAVAILABLE | 业务 | 关联源文件解析失败或暂不可用于复习 |
| 409 | PALACE_THEME_LOCKED | 业务 | 记忆宫殿目标房间主题尚未解锁 |
| 409 | ACCOUNT_REQUEST_CONFLICT | 业务 | 账号数据导出/冷静期注销申请状态冲突（重复发起或无可撤回申请） |
| 413 | FILE_TOO_LARGE | 业务 / 框架 | 上传文件或请求体超过大小上限 |
| 422 | VALIDATION_ERROR | 框架 | 入参校验失败 |
| 429 | OTP_TOO_FREQUENT | 业务 | 60 秒内重复发送验证码 |
| 429 | AI_QUOTA_EXCEEDED | 公共 AI 层 | 单用户每日 AI 调用次数超限 |
| 429 | TOO_MANY_REQUESTS | 网关 | 全局限流（业务代码不用） |
| 500 | INTERNAL_ERROR | 框架 | 未捕获异常 |
| 501 | NOT_IMPLEMENTED | 框架 | 接口未实现 |
| 502 | WECHAT_AUTH_FAILED | 业务 | 微信登录凭证校验失败或上游服务超时 |
| 200(流内) / 502 | STREAM_INTERRUPTED | 公共流层 | NDJSON 流式输出中途失败或上游中断 |

规则：一个 code 只有一种含义；业务码统一 `领域_原因`（OTP_/SESSION_/…）；新增错误码先登记本表再写代码。
