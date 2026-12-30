# 星页（Karo-Desktop）Agent 跨会话交接文档

> **用途**：供新会话的 AI 助手在开工前快速建立 100% 准确的上下文，避免重复踩坑、破坏既有设计或违背工作区红线。  
> **最后更新**：2026-12-30（基线提交 `707b217`，首个云端 Release `v0.3.0` 已发布）

---

## 1. 铁律与协作边界（必读）

1. **双仓库严格隔离**
   - **当前个人桌面端仓库**：`d:\kora\Karo-Desktop`（远端 `https://github.com/Chenkeye-666/Karo-Desktop.git`，主分支 `main`），品牌名 **「星页」**。
   - **团队主仓库**：`d:\kora\Karo` —— **严禁任何改动或污染**，每次提交前可顺手确认 `git -C d:\kora\Karo status -s` 为空。
2. **Git / PR 边界**（遵循 `d:\kora\GEMINI.md`）
   - 绝不代替用户执行任何合并操作（`gh pr merge` / `git merge` 合入主分支等），除非用户在同一轮明确指令。
   - 默认先改代码 → 跑测试与构建 → 启动本地 Electron 预览让用户体验 → **等用户确认满意后再提交推送 / 打包**。
3. **技术方案与答复前必须「核码 + 反例推演」**
   - 禁止凭记忆回答接口字段、UI 状态或规则行为，必须先读真实源码。
   - 改动算法、正则、解析、状态机或提示词前，主动构造 2–3 个破坏性反例（如否定句、子串误命中、空值/越权、并发写锁、高 DPI 裁切）验证无副作用。
4. **用户真实本地数据目录**
   - 数据已通过 `%APPDATA%\星页\storage-location.json` 迁移并固定在 **`D:\XingyeData`**（含 `data/karo.db`、壁纸、音乐、学伴动态立绘、加密 API Key、备份 ZIP）。
   - 严禁清空、覆盖或破坏 `D:\XingyeData`。

---

## 2. 当前项目基线快照

- **版本与发布**：`v0.3.0`（Commit `707b217`，Tag `v0.3.0`）
  - 首个正式 GitHub Release 已由 GitHub Actions 自动构建并发布：  
    `https://github.com/Chenkeye-666/Karo-Desktop/releases/tag/v0.3.0`
  - 线上资产：`Xingye-0.3.0-win-x64-Setup.exe`（`152.23 MB`）+ `latest.yml`（SHA-512 强校验通过，客户端内 `electron-updater` 可直接检查并在线更新）。
- **后端 API 规模**：7 大模块（`account / timer / twin / brain / solve / palace / los`）共 **82 个接口**，契约见 `contracts/api.md`。
- **自动化测试基线（全部通过）**：
  - 前端 Vitest：**20 个测试文件 / 75 个用例**（`pnpm run test:web`）
  - 后端 Pytest：`test_contract.py` + `test_twin.py` **107/107 通过**，全量 `pnpm run test:backend` 通过；CI（`.github/workflows/ci.yml`）全绿。

---

## 3. 核心模块现状与文件地图

### 3.1 外观主题与动效
- **主题体系**（`src/constants/themes.ts`、`src/index.css`）：
  - 包含 **星夜书斋 (`dark`)、星云暮紫 (`twilight`)、巴黎晨雾粉 (`rose`)、极简暗夜 (`midnight`)、宣纸书卷 (`light`)、茶杯复古绘本 (`cuphead`)**。
  - 用户当前高频使用 **茶杯复古绘本 (`cuphead`)** 和 **巴黎晨雾粉 (`rose`)**：
    - `rose`：高对比深墨黑底 `#0c0910` + 发光粉高光 `#f09bb0 / #fff0f3` + 缓慢持续流动的极光丝绸动效，配套专注场景 `src/assets/focus-parisian-rose.webp` + `dawnsilk` Canvas 丝绸流光。
    - `cuphead`：暖羊皮纸 `#f3e7ce` + 复古砖红 `#c8503d` + 深咖墨线；右侧用户聊天气泡 `--user-bubble-bg` 已统一为柔和复古砖红 `#b2513e -> #943d2d`（不再使用突兀墨绿色）。
- **侧栏品牌图标**：已压缩为 `src/assets/xingye-icon.webp`（高清晰低体积）。

### 3.2 专注圣殿（`src/pages/TimerPage.tsx`）
- **单屏等高 Bento 布局**（`.page-full.timer-studio-page` + `.timer-bento-grid`）：无需上下滚动即可一眼看全。
  - 左侧：顶部精简 4-KPI 横带（`.timer-kpi-ribbon`）+ 响应式居中番茄钟表盘（放在滚动容器之外，避免缩放重叠）+ 底部科目芯片条与控制栏。
  - 右侧：三合一融合卡片（`今日建议 / 专注足迹 / 状态概览`，带 `layoutId="timer-hub-tab"` 滑动药丸，`LosDispatchCard` 支持 `embedded` 模式）。
- **专注奖励联动**：完成 **≥ 5 分钟**（`duration_sec >= 300`）的有效专注结算时，自动上报 `POST /api/v1/twin/intimacy`（`event_type: "focus_complete"`，`+6` 羁绊）。
- **学习周报（LOS-08）**（`src/components/WeeklyReportModal.tsx`）：杂志手记式周报，支持 AI 结合本周真实学习数据手写寄语、按周/学伴缓存、导出长图，学伴头像使用 `256×256` 脸部近景高清图（`src/assets/avatars/avatar-a1..a4.webp`）。

### 3.3 AI 学伴（`src/pages/TwinPage.tsx`、`backend/app/modules/twin/`）
- **4 位内置学伴 + 多自定义 OC**（`src/constants/companions.ts`、`src/components/CompanionStudioModal.tsx`）：
  - 柳木诗梦 (`a1`)、柳木叶梦 (`a2`)、斯卡蕾特 (`a3`)、鸿纱由美 (`a4`) + 自定义 OC (`custom` / `oc_*`)。
  - 聊天上下文与羁绊严格按 `avatar_id` 独立隔离；长期记忆全学伴共享。
  - 戳一戳台词气泡采用 Floating UI 定位不挡立绘脸部；切换学伴会派发 `xingye:companion-changed` 事件实时同步到记忆宫殿。
- **一左一右 IM 对话排版**（`src/pages/TwinPage.tsx`、`src/index.css`）：
  - 去掉原先 780px 居中窄栏；学伴消息与开场问候贴左（`38×38` 头像 + 顶部名时栏 + 自适应气泡最大 `min(680px, 74%)`），「我」的消息贴右（配套右侧头像徽章 + 主题高对比气泡）；底部输入条与聊天区齐宽。
- **10 级羁绊体系**（`backend/app/modules/twin/service.py`、`src/constants/companions.ts`）：
  - 阈值统一源：`[0, 20, 60, 120, 200, 300, 430, 590, 780, 1000]`（`Lv.1 初识同桌` → `Lv.10 星夜共约`），10 档独立 AI 语气提示 `_INTIMACY_TONE_HINTS[1..10]`，全角色及自定义 OC 均配齐 10 段纪念片段，羁绊档案带 10 格里程碑阶梯条。
  - 计分项：`daily_login (+3)`、`chat (+2)`、`proactive_click (+5)`、`focus_complete (+6)`。
- **双态小纸条铁盒 + 铁盒内 3D 翻面双向回信（`TWN-09`）**：
  - 高清紧裁切双态贴图（`768×699`，底部中心像素对齐）：`src/assets/twin/note-box-closed.webp` / `note-box-open.webp`（侧栏 `94×82px`、弹窗头 `94×82px`、空盒 `156×142px`）。
  - 接口：`POST /api/v1/twin/proactive/<note_id>/reply`（表 `twin_proactive_reply`，启动期 `db.create_all()` 自动建表），`GET /twin/proactive` 全部 5 条返回分支统一通过 `_serialize_proactive_items` 批量附带 `replies`。
  - 每张纸条首次回信赠 `+5` 羁绊防刷分，单张上限 40 条，支持 `sync_to_chat` 同步进右侧聊天流。
- **对话内全站自主多步工具调用（ReAct）**（`backend/app/modules/twin/agent_tools.py`）：
  - **11 个全站跨模块工具**，覆盖星页全部数据模块（均严格按 `user_id` 隔离）：查全站学习全景与7天分科专注（`get_study_overview`）、检索与按段精读资料库上传文件 PDF/MD/Word/TXT/图片（`search_brain_files`）、检索与精读 Markdown 笔记（`list_brain_notes`）、查阅闪卡库（`list_flashcards`）、查阅学习日记（`list_brain_diaries`）、查阅错题本（`list_recent_wrongs`）、查阅记忆宫殿房间与藏书（`list_palace_contents`）、批量建闪卡（`create_flashcards`）、写笔记（`create_study_note`）、将资料/笔记/错题收入宫殿书架（`shelve_to_palace`）、预设番茄钟（`start_focus_timer`）；UI 展示工具执行轨迹与一键直达按钮。
- **升级后的长期记忆引擎（已解决 3 大边界并经 7 项审查加固）**（`backend/app/modules/twin/memory.py`、`repository.py`、`service.py`）：
  1. **规则 + 后台 AI 静默巩固**：0ms 确定性提炼（覆盖 `weakness / goal / habit / fact(喜好与日程) / emotion`）+ 配真实 Key 时后台守护线程静默调用 `complete_chat`（`user_id=None` 不扣用户日配额）输出结构化 `add / update / delete` JSON，带防注入转义与候选 ID 白名单。
  2. **旧记忆自动覆盖更新**：逐小句切分识别掌握度（防多子句误伤未掌握科目），自动升级过时 `weakness` 为 `[喜好/日常] 已攻克：…`；仓储 `update_twin_memory` 碰撞安全防 `UNIQUE(user_id, content_hash)` 冲突；同用户用 `_get_user_memory_lock(user_id)` 串行防 SQLite 写锁竞态；透传 `recent_auto_ids` 避免规则写入与 AI 精炼重复落库。
  3. **跨词语义概念簇 + 双层锚点 + 小纸条记忆同步**：15 组概念簇（ASCII 词严格词边界正则，防 `cos→os` / `udp→dp` / `zip→ip` 误命中）；对话双层召回（语义命中 + 近期核心画像锚点，`crushed` 情绪自动过滤 `weakness/goal` 压力锚点）；小纸条回信同步读取并巩固长期记忆；前端聊天/回信后做 `2.5s + 6.5s` 两段静默刷新。

### 3.4 学习智脑（`src/pages/BrainPage.tsx`）
- 6 大视图：笔记工坊、资料库、学伴陪读（RAG）、SM-2 3D 翻转闪卡、知识星图（手绘银河 + 透明贴纸星体）、学习日记。
- **资料库体验**：支持上传 `PDF / Word / Markdown (.md, .markdown) / TXT / 图片`（`.md/.markdown` 后端映射为 `txt` 走 UTF-8/GB18030 解码与切片，前端右侧预览自动用 `MarkdownView` 渲染公式与排版，划词出卡/问学伴同样生效）；「上传归类」位于上传框上方，「按科目筛选」独立置于上传框下方的「已上传资料 (N)」标题行右侧。
- **闪卡删除与管理**：除卡片正反面右下角删除按钮外，顶栏新增 **「管理卡片 (N)」** 网格清单模式（屏蔽 `Space / 1~4` 防误触），到期刷完空态提供「刷全部」与「管理 / 删除闪卡」快捷入口。

### 3.5 记忆宫殿（`src/pages/PalacePage.tsx`、`src/components/PalaceIsoStage.tsx`）
- 多房间 2.5D 等距书房 + **3 套家具皮肤**（典雅原木 / 茶杯绘本 / 手作黏土微缩，含书桌对齐校准与黏土星象仪 `12/12`）。
- `.palace-iso-svg` 已移除 `max-height: 610px` 硬限制（`.palace-iso-stage` 使用 `height: 100%; min-height: 0;`），避免高分屏最大化缩放时上下横切裁切。

### 3.6 Learning OS 总智能体底座（`backend/app/modules/los/`）
- LOS-01 ~ LOS-08 全量落地：跨模块事件总线、规则评估 + 疲惫护栏（不限夜间静默 / 日上限 5 条 / 忽略冷却 12h）、基于反馈（`accepted / snoozed / dismissed`）与近 30 天番茄钟完成率的偏好权重 & 黄金专注时长自学习。

### 3.7 设置、数据管理与桌面能力（`src/pages/SettingsPage.tsx`、`electron/`）
- **API 密钥连通性直连检测**（`electron/aiKeyTester.ts`、`karo:test-ai-config` IPC）：主进程直连目标 `/chat/completions` 发极小探针（`max_tokens: 1`），规避 CORS、无需先重启后端，精准区分 200（校验合法 JSON 防 HTML 假阳性）/ 401 / 402 / 403 / 404 / 429 / 超时，自动脱敏隐藏 `sk-...`，兼容不支持 `max_tokens` 的推理模型自动降级重试，并可同步检测识图模型；输入框带明/暗文切换小眼睛。
- **一键 ZIP 备份/恢复 + 每周自动备份**（`electron/backupManager.ts`）、**存储目录迁移**（`electron/storageManager.ts`）、**自动更新**（`electron/updater.ts`）。

---

## 4. 高频踩坑与防回退清单（务必牢记）

1. **`electron-builder.yml` 的 `win.artifactName` 必须是纯 ASCII**
   - 保持 `artifactName: "Xingye-${version}-win-${arch}-Setup.${ext}"`，**切勿改回 `${productName}`（中文「星页」）**；否则 `electron-builder` 会在 `latest.yml` 中把 `url` 回退成 `karo-desktop-setup-*.exe` 且 GitHub Release 会改写中文文件名，导致在线自动更新 404。（`productName: 星页` 与 `shortcutName: 星页` 保持中文不变即可。）
2. **启动本地 Electron 预览 / Windows 安装向导必须长驻会话**
   - 在 Windows PowerShell 工具调用中，裸 `Start-Process` 会在命令退出时随 Job Object 杀掉子进程；必须用 `Start-Process ... -Wait` 配合 `IsDaemon: true`。重启预览前只终止路径在 `d:\kora\Karo-Desktop*` 下的 `electron.exe`，别误杀其他 Electron 应用。
3. **修改 `electron/*.ts` 后必须重新跑 `pnpm run build:electron`**
   - `vite build` 不会编译 `dist-electron/main.cjs` 和 `dist-electron/preload.cjs`；涉及主进程或 Preload 改动务必跑 `pnpm run build`（或先 `pnpm run build:electron`）。
4. **AI 记忆后台巩固在 Pytest 中的隔离门禁**
   - `backend/app/modules/twin/service.py` 中 `_should_run_ai_memory_consolidation()` 在 `TESTING=True` 时默认跳过，除非用例显式设置 `app.config["TWIN_AI_MEMORY_SYNC"] = True`（防止无关测试设了假 `LLM_API_KEY` 触发真实外网 HTTP 请求）。
5. **CSS 层叠与高 DPI 清晰度陷阱**
   - 番茄钟 `.dial-center` 必须维持 `z-index: 2`（高于 `.dial-wrap svg` 的 `z-index: 1`），且不要在 `.card` / `.sidebar` / `.main-area` 随意加 `backdrop-filter` 或孤立 `z-index` 破坏弹窗/色盘层级。
   - 专注页 `.timer-subject-strip` 维持 `flex-shrink: 0; max-height: 92px; padding: 4px 6px` 防芯片顶部裁切。
   - 细线条贴图（如小纸条铁盒）待机悬浮动画避免使用微角度 `rotate(-1.6deg)`，纯纵向 `translateY` 在 Windows 125%/150% DPI 下更清晰。
6. **主动小纸条 `list_proactive` 的 5 条返回分支**
   - 正常、静默、无触发、日上限、冷却 5 条分支均需走 `_serialize_proactive_items(user_id, items)`，确保 `replies` 永不丢失；且疲惫安抚场景严格引用 `PROACTIVE_CRUSHED_FORBIDDEN`（无前导下划线）。
7. **文本去重指纹禁止用 `NFKC`**
   - `memory_content_hash` 刻意只做定向全半角归一化，保留数学上下标区分（`x²` 与 `x₂` 不可坍缩）。

---

## 5. 常用命令速查（工作目录均为 `d:\kora\Karo-Desktop`）

```powershell
# 1. 全量校验（TypeScript + Vitest + Pytest）
pnpm run test

# 2. 单独跑前端 / 后端测试
pnpm run typecheck && pnpm run test:web
backend\.venv\Scripts\python.exe -m pytest -q backend/tests

# 3. 完整编译（Electron 主进程 + 前端 dist）
pnpm run build

# 4. 本地打精简 Windows 安装包并强校验 latest.yml + SHA-512
pnpm run pack:win
pnpm run release:verify

# 5. 一键升版、全量测试、打 tag 并推送触发 GitHub Actions 自动发布新 Release
pnpm run release:prepare -- patch --push   # 0.3.0 -> 0.3.1
pnpm run release:prepare -- minor --push   # 0.3.0 -> 0.4.0
pnpm run release:prepare -- 0.3.5 --push   # 指定版本号
```

---

## 6. 后续可选演进方向（按需由用户决定）

- **自动更新实战验收**：后续发布 `v0.3.1` 时，可在已安装的 `v0.3.0` 客户端「设置 → 检查更新」实测一次完整的一键下载并静默覆盖升级流程。
- **代码签名（可选）**：当前安装包未配 Windows EV/OV 代码签名证书，首次安装若触发 SmartScreen 提示点「更多信息 → 仍要运行」即可。
- **语义记忆向量化（可选）**：当前为「规则 + 后台 AI 静默巩固 + 15 组跨词概念簇 + 双层锚点」，零重依赖且保持安装包约 `152 MB`；若未来希望支持任意长尾语义召回，可考虑接入外部轻量 Embedding API（无需打入本地 PyTorch）。
- **与团队主仓 `Karo` 同步**：仅在用户明确要求时，按 `docs/ARCHITECTURE.md` 中的同步规范选择性 cherry-pick 后端通用改进，严禁主动改动 `d:\kora\Karo`。
