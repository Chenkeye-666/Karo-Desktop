# Karo Desktop 架构与维护指南

本文档记录 `Karo-Desktop` 的核心工程设计、安全边界，以及未来与团队主仓库 `Karo` 同步后端升级的标准步骤。

---

## 1. 总体架构（Electron + 内置 Flask Sidecar）

```text
┌──────────────────────────────────────────────────────────┐
│ Electron Main Process (electron/main.ts)                 │
│  ├─ BrowserWindow (React 19 + Vite UI, contextIsolation) │
│  ├─ safeStorage (Windows DPAPI 加密 LLM / Vision Key)    │
│  ├─ IPC Handlers (设置读写 / 重启引擎 / 打开目录 / 导出)  │
│  └─ FlaskSidecar (electron/sidecar.ts)                   │
│       ├─ 申请 127.0.0.1 空闲端口（首选 15080）            │
│       ├─ 注入 DATABASE_URL / UPLOAD_DIR / LLM_* 环境变量  │
│       ├─ 轮询 GET /healthz 就绪                           │
│       └─ 退出或重启时 Windows 执行 taskkill /T /F 杀进程树 │
└──────────────────────────┬───────────────────────────────┘
                           │ HTTP / NDJSON Stream (127.0.0.1)
┌──────────────────────────▼───────────────────────────────┐
│ 内置 Flask 3.0 后端 (backend/)                            │
│  ├─ 7 个模块 66 已实现端点（account/timer/twin/brain/    │
│  │   solve/palace/los）                                  │
│  ├─ 本地回环白名单 CORS（仅放行 localhost/127.0.0.1/null）│
│  └─ SQLite WAL (%APPDATA%\Karo-Desktop\data\karo.db)     │
└──────────────────────────────────────────────────────────┘
```

### 关键设计决策
1. **为什么内置一份独立 `backend/` 而非直接引用主仓？**
   - 与主仓 `d:\kora\Karo` 彻底解耦，避免在主仓切分支审 PR 时打断桌面端运行；
   - 可安全承载桌面端专属增强（本地回环 CORS、`solve/ocr` 视觉大模型接入），不污染团队代码。
2. **Windows 进程树回收（防僵尸 Python 进程）**
   - Windows 上 Python `.venv\Scripts\python.exe` 是 launcher stub，会再派生实际解释器子进程；仅调用 `child.kill()` 会残留监听端口的 Flask 子进程。
   - `electron/sidecar.ts` 在 Windows 下统一执行 `taskkill /pid <pid> /T /F`，确保应用退出与配置热重启时零进程残留、不锁 SQLite 文件。
3. **无感单人本地登录**
   - 后端仅监听 `127.0.0.1` 且运行在 `APP_ENV=development`；
   - `src/api/client.ts` 在缺少有效 JWT 时通过单例 Promise 锁自动调用 `POST /account/otp/send` + `POST /account/login` 完成无感登录，防止并发 401 撞 `429 OTP_TOO_FREQUENT`；
   - 设置页识别 `api.getCurrentDeviceId()` 禁止误下线当前桌面设备。
4. **切页保活（Keep-Alive）**
   - `src/App.tsx` 通过 CSS `display: flex | none` 保持 6 大模块挂载，确保后台番茄钟每秒运行并按 `autoSettledIdRef` 防重到点自动结算、流式生成不中断、笔记草稿不丢失；
   - 全局快捷键（智脑 `Ctrl+S`、解题室窗口级 `Ctrl+V` 贴图）通过 `isActive` 精准限定仅在对应页面激活时监听。

---

## 2. 安全边界
- **API Key 加密**：`electron/main.ts` 使用 Electron `safeStorage`（Windows DPAPI）加密 `llmApiKey` 与 `visionApiKey` 后写入 `desktop-settings.json`（权限 `0600`），仅通过进程环境变量传给本地子进程，日志永不打印密钥。
- **窗口防导航劫持**：`mainWindow.webContents.on('will-navigate', ...)` 拦截非 dev server 导航，防止拖拽 PDF/图片偏出投放区时把整个客户端冲毁为文件预览器；外部链接仅允许 `http(s)://` 由系统默认浏览器打开。
- **Markdown + KaTeX XSS 防护**：`src/components/MarkdownView.tsx` 先抽离代码块和数学公式到单次随机 nonce 槽位，转义全部原始 HTML 标签，并通过自定义 `marked` 安全 `Renderer` 严格白名单校验 `href`/`src` 协议（拒绝 `javascript:`、`data:` 等危险协议）。
- **本地 CORS 收口**：`backend/app/__init__.py` 仅对 `Origin: null` 与 `http(s)://(localhost|127.0.0.1)(:\d+)?` 返回 CORS 头，并放行 `OPTIONS` 预检请求。

---

## 3. 从团队主仓 `Karo` 同步后端升级指南

当未来主仓 `Karo` 合入新功能（例如后端 C 完成 `SLV-06` 解题历史、`SLV-07` 三层引导提示、`PLS-06` 奖励、`PLS-07` 房间主题切换）并希望同步到桌面端时：

1. 在主仓目录使用 `git archive` 导出最新 `code/server`（不污染主仓工作区）：
   ```powershell
   cd d:\kora\Karo
   git archive main code/server | tar -x --strip-components=2 -C d:\kora\Karo-Desktop\backend
   git show main:code/contracts/api.md | Out-File -FilePath d:\kora\Karo-Desktop\contracts\api.md -Encoding utf8
   ```
2. 保留桌面端对后端的 2 处专属改动（可用 `git diff` 核对并恢复）：
   - `backend/app/__init__.py`：本地回环 CORS 与 `OPTIONS` 预检；
   - `backend/app/modules/solve/service.py`：`OCR_PROVIDER=vision` 真实视觉识题分支（若主仓已官方实现 `SLV-01` 真 OCR，可直接采用主仓版本）。
3. 同步存量 SQLite 数据库迁移（如有新 `migrations/*.sqlite.sql`）：
   ```powershell
   cd d:\kora\Karo-Desktop\backend
   $env:DATABASE_URL="sqlite:///" + ("$env:APPDATA\Karo-Desktop\data\karo.db" -replace '\\','/')
   .\.venv\Scripts\python.exe scripts/migrate.py
   .\.venv\Scripts\python.exe -m pytest -q
   ```
