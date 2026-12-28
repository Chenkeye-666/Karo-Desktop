# 星页

独立运行的个人 Windows 桌面学习空间（**Electron 35 + React 19 + TypeScript + Vite 6**），内置独立本地服务与 SQLite 数据存储。数据完全保存在本机，开箱即用。

---

## 核心特性

### 视觉与桌面体验（「星夜书斋 · Celestial Atelier」）
- **双主题一键切换**：默认 **深夜墨砚**（暖墨炭底 + 琥珀金主色 + 月桂青辅色，深夜久看不刺眼），支持左下角一键切换 **宣纸日光**（温润米白纸感 + 鎏金棕）。
- **定制艺术插画**：内置 5 张统一风格高清插画——深夜星窗书斋（专注圣殿）、三套学伴立绘（星屿 / 曦光 / 青岚）、等距建筑剖面星夜藏书室（记忆宫殿）。
- **全局切页保活（Keep-Alive）**：切换侧边栏时后台番茄钟持续计时并到点自动结算，侧栏同步显示呼吸脉动计时胶囊；AI 流式回答不中断、未保存笔记草稿不丢失。

### 六大模块工作台
1. **专注圣殿（Timer + 4K 沉浸自习室 + Learning OS）**
   - **番茄钟（5–120m）**：按**净专注时长**计，中途暂停结束时间顺延；
   - **倒计时（最长 12h）**：按**绝对截止时刻**（硬交卷）计，支持「到下一整点 / 模考 90m / 120m / 180m」快捷预设、跨午夜自动识别，到点服务端自动结算；
   - **自由正向计时**：不预设上限（单次 4h 封顶）；
   - **4K 沉浸自习室**：内置 7 套书房场景 + 实时氛围微粒（雪雾/樱瓣/细雨/光尘/星芒），支持导入本地 `.mp4/.webm` 动态壁纸与 **Wallpaper Engine** 创意工坊视频；一键进入纯净全屏液态玻璃 HUD（`Esc` 退出）；
   - **双轨声景混音台**：6 款真实自然白噪音 + 7 首离线专注纯音乐独立调音叠加，支持导入本地 `.mp3/.wav/.flac`；
   - **置顶悬浮迷你计时窗 & 系统托盘**：切到浏览器/PDF/IDE 时角落常驻可拖动小窗，托盘悬停显示实时倒计时；
   - **Windows 进程级专注勿扰（WASAPI）**：静音微信 / QQ / 飞书 / 浏览器与系统提示音，**绝不静音 Karo 自身声景音乐**，退出与崩溃重启自动恢复；
   - 48 刻度 SVG 环形渐变表盘、全站 9 科标准字典、日/周/月统计、连签打卡、专注足迹与可折叠的 V0.3 **Learning OS 四维学情投影**。
2. **AI 学伴（二次元伴学舞台）**
   - 4 位全新二次元人设、高清立绘与内置全套 L2 多状态动态素材（**柳木诗梦**·腼腆软萌同桌 / **柳木叶梦**·元气小恶魔少女 / **斯卡蕾特**·冰雪傲娇大小姐 / **鸿纱由美**·腹黑温柔学姐）+ **多自定义 OC 工坊**；
   - 支持**日常大立绘舞台 ⇄ Galgame 剧场模式**一键切换、点击立绘戳一戳互动、羁绊档案与专属称呼自定义、真实学习状态感知与 5 个情景快捷指令；
   - 实时情绪识别与语气策略提示、亲密度进度条、暖金主动关怀卡片；
   - NDJSON 流式对话（随时中止并保留草稿）、V0.3 长期记忆自动提炼、BM25+ 检索与单条删除。
3. **学习智脑（Brain）**
   - **Markdown + KaTeX 笔记工坊**：Notion/Obsidian 风格无边框衬线标题，支持「纯编辑 / 双栏对照 / 纯净阅读」三模式切换、乐观锁版本保护、脏检查防误丢稿、`Ctrl+S` 快捷保存；
   - **知识资料库**：拖拽上传 PDF / DOCX / TXT / 图片（≤20MB），支持中文压缩 PDF 正文提取、450/80 重叠切片与状态自动轮询；
   - **引用流式 RAG 问答**：BM25+ 召回并附原文出处片段，零命中不瞎编、不扣配额；
   - **V0.3 SM-2 复习闪卡**：居中翻转实体卡片舞台，4 档记忆评分自动调度下次复习间隔；
   - **学习日记**：按日期记录与复盘时间线。
4. **AI 解题室与精装错题本（Solve）**
   - 支持点击上传或激活页任意位置 **`Ctrl+V` 直接粘贴题目截图**，实时显示缩略图预览；
   - 在设置页填入视觉模型（`VISION_MODEL`）即激活**真实视觉大模型公式 OCR**（未填时优雅回退占位模式）；
   - NDJSON 流式分步推导，以编号步骤时间轴 + KaTeX 数学公式 + 鎏金「最终答案」框展示；
   - 一键收入错题本（公式安全指纹去重）、错因复盘、按科目与掌握度筛选。
5. **记忆宫殿（Palace）**
   - 等距星夜藏书室实景空间地图（10×10 坐标，上限 20 枚锚点）；
   - 6 类物品矢量徽标摆放、命名、移动、删除，支持绑定智脑笔记/资料/错题并发起空间回忆打卡。
6. **个人与引擎设置（Account & Desktop Settings）**
   - 界面内配置 OpenAI 兼容 `LLM_API_KEY` / `BaseURL` / 模型 / 视觉模型，保存后自动热重启本地后端；
   - 个人基础资料、25 题学习画像问卷（带进度条，提交实时派生学伴人格）、隐私三开关、登录设备管理、V0.3 **一键导出全部学习数据为本地 JSON** 与 7 天冷静期注销管理。

---

## 目录结构

```text
Karo-Desktop/
├── README.md                  # 项目总览与使用指南
├── CHANGELOG.md               # 版本变更日志
├── docs/
│   └── ARCHITECTURE.md        # 桌面架构、安全设计与同步后端指南
├── contracts/
│   └── api.md                 # 71 端点 API 契约参考（当前 66 实现 / 5 占位）
├── electron/
│   ├── main.ts                # Electron 主进程：窗口、DPAPI 加密配置、IPC、防导航拦截
│   ├── preload.ts             # contextBridge 安全桥接（window.karoDesktop）
│   └── sidecar.ts             # 内置 Flask Sidecar 生命周期与 Windows 进程树清理
├── backend/                   # 独立内置的 Karo V0.3 Flask 后端（66 端点 + 411 pytest）
│   ├── app/
│   ├── migrations/
│   ├── scripts/
│   ├── tests/
│   ├── requirements.txt
│   ├── run.py
│   └── schema.sql
└── src/
    ├── assets/                # 5 张定制高清插画（学伴立绘 / 专注书斋 / 记忆宫殿）
    ├── api/client.ts          # 统一 HTTP/NDJSON 流式/上传客户端与单人无感自动登录
    ├── components/            # Sidebar / MarkdownView（安全 XSS+KaTeX）/ Toast
    ├── constants/             # 9 科标准字典 & 25 题问卷完整题库
    ├── pages/                 # Timer / Twin / Brain / Solve / Palace / Settings
    ├── types/                 # 严格对齐后端响应的 TypeScript 类型定义
    ├── App.tsx                # Keep-Alive 切页工作台与启动引导
    └── index.css              # 「星夜书斋」双主题设计系统
```

---

## 环境准备与启动

### 环境要求
- **Node.js** 22+ 与 **pnpm** 10+（推荐 12+）
- **Python** 3.11+（本项目测试基于 Python 3.13）

### 1. 初始化内置后端 Python 虚拟环境（首次）
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
```

### 2. 安装前端与 Electron 依赖（首次）
```powershell
cd ..
pnpm install
```
> 注：根目录已配置 `pnpm-workspace.yaml` 的 `allowBuilds` 允许 `electron` 与 `esbuild` 下载原生二进制。

### 3. 启动桌面客户端
```powershell
# 推荐：生产构建并启动 Electron 窗口
pnpm run start

# 开发调试模式（Vite 热重载 + Electron 窗口）
pnpm run dev
```

### 4. 配置真实大模型（可选）
首次打开软件会自动完成本地账号无感登录并进入主界面：
1. 点击左下角 **「个人与引擎设置 → AI 与引擎」**；
2. 填入你的 OpenAI 兼容 `LLM API Key`、`Base URL`（默认 DeepSeek `https://api.deepseek.com/v1`）与模型名；
3. 如需在「AI 解题室」与「智脑图片资料」启用真实多模态公式识图，填写 `视觉 OCR 模型`（如 `deepseek-flash` / `qwen-vl-plus`）；
4. 点击 **「保存并立即生效」**，桌面端会自动用 Windows DPAPI 加密落盘并热重启内置后端。
> 留空 API Key 时，全站对话、解题、RAG 与 OCR 均自动使用离线可控模拟响应，可完整体验全部交互流程。

---

## 常用脚本与快捷键

| 命令 | 说明 |
|---|---|
| `pnpm run start` | 编译主进程与前端资源并启动桌面端 |
| `pnpm run dev` | 启动 Vite 热更新开发服并拉起 Electron |
| `pnpm run typecheck` | 执行 TypeScript 静态类型检查 |
| `pnpm run test:web` | 运行 Vitest 前端单元测试 |
| `pnpm run test:backend` | 运行内置后端全部 `pytest` 用例 |
| `pnpm run test` | 一键运行类型检查 + 前端单测 + 后端全量测试 |
| `pnpm run check` | 完整 CI 校验（`test` + `build`） |

> 每次推送到 `main` 分支都会自动触发 GitHub Actions CI（[.github/workflows/ci.yml](.github/workflows/ci.yml)），并行校验前端类型、Vitest 单测、生产构建与后端 Pytest 全量用例。

| 场景 | 快捷键 |
|---|---|
| 学习智脑 · 笔记编辑器 | `Ctrl + S` 快速保存当前笔记 |
| AI 解题室 · 分步演草纸 | `Ctrl + V` 任意位置直接粘贴题目截图触发 OCR |
| AI 学伴 · 对话输入框 | `Enter` 发送，`Shift + Enter` 换行 |

---

## 本机数据存放与安全说明（Windows）

所有个人数据均保存在本机用户目录下（不进入 Git 仓库）：
- **SQLite 数据库**：`%APPDATA%\Karo-Desktop\data\karo.db`（WAL 模式 + 外键约束）
- **上传资料与题图**：`%APPDATA%\Karo-Desktop\uploads\`
- **桌面端配置与加密密钥**：`%APPDATA%\Karo-Desktop\desktop-settings.json`（API Key 经 Electron `safeStorage` / Windows DPAPI 加密存储）
- **JSON 导出归档**：`%APPDATA%\Karo-Desktop\exports\`

在 **「个人与引擎设置 → AI 与引擎」** 可点击 **「数据目录」** 直接在资源管理器打开上述文件夹。

---

## 常见问题排查

- **启动时提示「等待内置后端 `/healthz` 超时」**：检查 `backend/.venv` 是否已安装完 `requirements.txt`，并在设置页查看内置 Sidecar 日志输出。
- **修改 API Key 后未立即生效**：确认点击了「保存并立即生效」且引擎状态灯恢复绿灯；若本地无配置 `VISION_MODEL`，解题室 OCR 会保持占位模式。
- **端口 15080 被占用**：内置 Sidecar 会自动退避申请空闲本地端口（`127.0.0.1:0`），无需手动干预。
