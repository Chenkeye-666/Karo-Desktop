# 星页（Karo-Desktop）架构与维护指南

本文档记录 `Karo-Desktop` 的桌面端架构、Learning OS 与 Agent 协同设计、安全边界、精简打包方案，以及与团队主仓库 `Karo` 同步升级的规范流程。

---

## 1. 总体架构（Electron + 独立 Flask Sidecar）

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Electron Main Process (electron/main.ts)                             │
│  ├─ 多窗口编排                                                        │
│  │   ├─ MainWindow (React 19 + Vite Keep-Alive 工作台, 无边框自绘标题栏) │
│  │   ├─ FloatingTimerWindow (#/floating-timer 置顶迷你专注小窗)        │
│  │   └─ SnipOverlayWindow (#/snip-overlay 全局 Ctrl+Shift+Q 框选截屏)  │
│  ├─ 安全存储与系统集成                                                 │
│  │   ├─ safeStorage (Windows DPAPI 加密 LLM / Vision API Key)         │
│  │   ├─ storageManager.ts (启动期指针重定向 + 停服安全迁移数据盘符)     │
│  │   ├─ media.ts (karo-media:// Range 流式协议 + 本地素材导入/管理)     │
│  │   ├─ dndManager.ts (Windows WASAPI 进程级勿扰 + 崩溃自动恢复音量)    │
│  │   └─ Tray & 39 个强类型 contextBridge IPC 通道 (electron/preload.ts)│
│  └─ FlaskSidecar (electron/sidecar.ts)                                │
│      ├─ 开发态：backend/.venv/Scripts/python.exe run.py               │
│      ├─ 打包态：resources/backend/xingye-backend.exe（脱离本机 Python）│
│      ├─ 自动探测 127.0.0.1 空闲端口（首选 15080）并轮询 /healthz        │
│      └─ 退出/重启时 Windows 执行 taskkill /T /F 彻底清理进程树          │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │ HTTP / NDJSON Stream (127.0.0.1)
┌──────────────────────────────────▼───────────────────────────────────┐
│ 内置 Flask 3.0 后端 (backend/)                                        │
│  ├─ 7 大业务模块共 80 端点（account / timer / twin / brain /          │
│  │   solve / palace / los），严格按 JWT user_id 隔离，禁止跨模块 JOIN   │
│  ├─ 公共层：ai_client（流式/OCR/ReAct Function Calling）、streaming、   │
│  │   subjects（自定义科目规范化）、auth（HS256 JWT）、errors/response   │
│  ├─ 本地回环 CORS 白名单（仅放行 localhost / 127.0.0.1 / null）        │
│  └─ SQLite WAL (<数据目录>/data/karo.db，启动期自动幂等补齐增量列/表)   │
└──────────────────────────────────────────────────────────────────────┘
```

### 关键工程决策

1. **独立内置 `backend/` 与主仓 `Karo` 完全隔离**
   - 避免在团队主仓 `d:\kora\Karo` 切分支或评审 PR 时破坏桌面端运行；
   - 安全承载个人桌面端专属能力（本地回环 CORS、视觉大模型 OCR、多房间记忆宫殿与 3 套家具皮肤、LOS 偏好自学习、对话内 ReAct 多步工具调用、AI 混合私密小纸条），确保主仓保持零污染。
2. **开发态与打包态双路径解耦（`PROJECT_ROOT` vs `RESOURCES_ROOT`）**
   - `PROJECT_ROOT = path.resolve(__dirname, '..')`：指向包含 `dist/index.html` 与 `dist-electron/` 的应用包（打包态为 `resources/app.asar`）；
   - `RESOURCES_ROOT = app.isPackaged ? process.resourcesPath : PROJECT_ROOT`：指向包含 `resources/icons/`、`resources/media/` 与打包态 `backend/xingye-backend.exe` 的真实磁盘目录，确保 Windows 图标加载、大体积 4K MP4 视频 `Range` 流式读取及独立可执行后端完全绕开 ASAR 限制；
   - 渲染窗口统一通过 `win.loadFile(indexHtml, { hash })` 加载主页面及 `#/floating-timer`、`#/snip-overlay` 子路由，免疫中文安装路径（如 `星页`）导致的 `file://` URL 编码问题。
3. **启动早期数据目录重定向与安全迁移（`electron/storageManager.ts`）**
   - 在 `requestSingleInstanceLock()` 与 `app.whenReady()` 之前读取默认目录 `%APPDATA%\星页\storage-location.json`；若自定义目标目录可读写（如 `D:\XingyeData`），立即调用 `app.setPath('userData', targetDir)`；
   - 因 `package.json` 固定 `productName: "星页"`，开发态与打包 `.exe` 共享同一入口指针，天然无缝继承已有数据库与素材；
   - 迁移时先停掉 `FlaskSidecar` 释放 SQLite WAL 锁，拷贝全部业务目录并校验 `karo.db` 字节大小一致（覆盖已有库前自动生成 `.bak` 备份），同步导出并导入前端 `localStorage` 快照后再重启生效。
4. **Windows 进程树清理**
   - Windows `.venv\Scripts\python.exe` 为 launcher stub，单独 `child.kill()` 会遗留实际监听端口的子进程；`FlaskSidecar.stop()` 在 Windows 统一执行 `taskkill /pid <pid> /T /F`，彻底避免残留锁库。
5. **切页保活与无感单人登录**
   - `src/App.tsx` 采用 CSS `display: flex | none` 保活 6 大页面，保障后台番茄钟每秒滴答与到点自动结算、AI 流式输出不中断、笔记草稿不丢失；全局热键通过 `isActive` 精准约束生效范围；
   - `src/api/client.ts` 通过单例 Promise 锁自动完成本地 `otp/send + login` 无感续期，防止并发 401 触发 60 秒限频。

---

## 2. 学习智能体架构（Learning OS + Twin ReAct）

### 2.1 Learning OS 总智能体闭环（`backend/app/modules/los/`）
- **事件汇聚（LOS-01）**：专注完成/放弃、错题收录/掌握、闪卡复习、智脑笔记/日记、记忆宫殿复习 5 大模块自动幂等写入 `los_event`（按 `(user_id, event_name, event_id)` 去重），并支持对老用户历史数据幂等回填。
- **4 维画像与 AI 心境洞察（LOS-02）**：基于事件流投影专注节律、学科强弱、情绪曲线与遗忘风险；配置 API Key 时异步生成温和的学习心境总结（无 Key 自动降级规则模板）。
- **决策引擎 + 护栏 + 偏好自学习（LOS-03 ~ LOS-07）**：
  - 5 大跨模块决策规则 + 可选 LLM 排序与学伴口吻润色；
  - **护栏策略**：疲惫护栏最高优先级（低落/疲惫态抑制高压催促，改推安抚/轻热身）、不限夜间静默、自然日上限 10 条、单条忽略 12 小时冷却；
  - **偏好权重自学习**：按近 30 天各规则的 `accepted / snoozed / dismissed` 反馈执行平滑贝叶斯得分修正（`[-16, +16]`），并结合近 30 天已完成番茄钟计算 `preferred_focus_min`，反向调节规则排序与推荐时长；
  - 前端 `LosDispatchUI.tsx` 与 `App.tsx` 承接跨模块一键调度，支持从任意模块直接跳转并预填目标参数（如预设番茄时长、打开到期闪卡或定位记忆宫殿书架）。

### 2.2 学伴对话内多步自主 ReAct 工具调用（`backend/app/modules/twin/agent_tools.py`）
- 配置真实 LLM Key 且开启个性化时，`POST /api/v1/twin/messages` 自动注入 7 个用户隔离的安全工具（`get_study_overview`、`list_recent_wrongs`、`list_brain_notes`、`create_flashcards`、`create_study_note`、`shelve_to_palace`、`start_focus_timer`）；
- 流式 ReAct 回路上限 4 轮 / 8 次调用，单轮对话仅扣 1 次 AI 额度，实时通过 NDJSON 推送 `tool_call` 与 `tool_result` 帧供前端展示执行轨迹，并在末帧 `done.data` 返回 `tool_runs` 与 `client_actions` 跨模块快捷跳转按钮；
- 严禁暴露任何不可逆删除工具，所有资源读写强制绑定服务端认证的 `g.user_id`；若上游模型不支持 `tools`（返回 HTTP 400/422），自动抛出 `ToolCallingUnsupportedError` 并静默降级为纯文本流式回复。

### 2.3 规则 + AI 混合私密小纸条（`TWN-06`）
- 规则引擎负责决定触发时机（遵守 `push_enabled` 开关、自然日/24h 上限 6 条、同类 6h 冷却与 `crushed` 情绪安抚策略）；
- 配有真实 API Key 且开启 `personalized_rec` 时，在数据库写锁之外结合近期专注、错题、闪卡与长期记忆生成角色专属私密小纸条（带 `care_crushed` 违禁词防线与角色防串台过滤），无 Key 或异常时无缝回退预置模板。

---

## 3. 记忆宫殿 2.5D 等距空间架构

- **4 间独立房间**（`library` 星夜藏书室、`warm_study` 午后宣纸书斋、`snow_cabin` 雪夜暖木屋、`cuphead_parlor` 茶杯绘本屋）：`palace_room` 按 `UNIQUE(user_id, theme)` 存储，支持各房间独立摆放、家具跨房间搬家与全宫殿唯一成就纪念摆件。
- **手绘贴图与等距校准**：
  - 房间采用 21:9 全景墙面 + 1:1 俯视地板 WebP 贴图经 `isoSurfaceTextureMatrices` 仿射折叠；
  - 内置 3 套透明底手绘家具皮肤包（`classic` 经典手绘 / `cuphead` 复古茶杯头 / `clay` 手作黏土），书架具备空/半满/满载 3 态贴图（同尺寸联合包围盒，零穿模），书桌均按 2:1 等距斜率（`±0.500`）与 `34px` 单格步长精确校准，支持连排成笔直长桌；
  - 3D 悬浮半透明闪光金边学伴立牌通过 `xingye:companion-changed` 自定义事件跨页即时同步，并与房间无损 SVG 镜头缩放/平移、全屏沉浸入室及漫步跟焦联动。

---

## 4. 安全边界
- **密钥与本地存储安全**：API Key 经 Electron `safeStorage`（Windows DPAPI）加密落盘（`0600`），仅通过进程环境变量传给本地子进程，日志永不输出密钥。
- **窗口与渲染隔离**：全窗口启用 `contextIsolation: true`、`nodeIntegration: false`；拦截所有非 dev server 的 `will-navigate` 防止拖拽文件冲毁应用；外部链接仅白名单放行 `http(s)://` 由系统浏览器打开。
- **Markdown + KaTeX XSS 防护**：`src/components/MarkdownView.tsx` 先以单次随机 nonce 抽离代码块和公式，转义全部原始 HTML 标签，再经自定义安全 `Renderer` 白名单校验链接协议（仅允许 `https?:/mailto:/#`；图片仅允许 `https?://`）。
- **后端纵深隔离**：仅监听 `127.0.0.1`、回环 CORS 白名单、JWT 仅允许 `HS256`、`userId` 只从认证态读取、上传魔数校验与路径穿越防护（`safeResolve`）。

---

## 5. 打包构建、语言包裁剪与后端依赖剥离

打包流水线由 `package.json`、`electron-builder.yml`、`scripts/build-sidecar.py` 与 `scripts/afterPack.cjs` 组成（详见 [PACKAGING.md](PACKAGING.md)）：
- **前端与主进程精简**：`dist-electron/*.cjs` 经 esbuild 单文件打包且只依赖 `electron` 与 `node:*`，`electron-builder.yml` 显式排除 `!node_modules/**/*`，`app.asar` 仅约 `13.4 MB`。
- **Electron 语言包裁剪**：`afterPack.cjs` 清理 53 个多国语言 `.pak`，仅保留 `zh-CN.pak` 与 `en-US.pak`，立省 `40.6 MB`。
- **独立后端依赖剥离**：`build-sidecar.py` 使用 PyInstaller `--onedir` 仅在打包输出中排除桌面端用不到的 `PyMySQL`、`cryptography`、`cffi`、`pytest`、非 SQLite SQLAlchemy 方言及 `tkinter` 等标准库冗余，同时保留 `tzdata`、`packaging`、`pypdf` 与 OpenSSL DLL，产出约 `31 MB` 独立后端并自动跑通 6 项端到端冒烟检查；本地 `backend/.venv` 保持原样，毫不影响开发与 `pytest`。

---

## 6. 与团队主仓 `Karo` 同步升级规范

1. **严禁污染团队主仓**：所有桌面端开发、打包与实验均限定在 `d:\kora\Karo-Desktop`，保持 `d:\kora\Karo` 工作区干净。
2. 如需从主仓同步新后端能力，优先使用 `git archive` 导出 `code/server` 并逐项 diff 合并，避免覆盖桌面端专属增强（回环 CORS、`solve/ocr` 视觉识题、多房间宫殿、LOS 偏好自学习、Twin ReAct 工具与混合 AI 小纸条）。
3. 合并后在桌面端执行完整回归验证：
   ```powershell
   cd d:\kora\Karo-Desktop
   pnpm run check
   ```
