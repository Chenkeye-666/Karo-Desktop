# 星页（Karo-Desktop）

独立运行的个人 Windows 桌面学习空间与学习智能体（**Electron 35 + React 19 + TypeScript + Vite 6 + 内置独立 Flask 3 / SQLite 后端**）。数据完全保存在本机，支持自定义存储盘符与离线精简打包，开箱即用。

---

## 核心特性

### 视觉体验、多主题与桌面能力
- **6 套全站主题盘（4 套护眼深色 + 2 套浅色手绘）**：
  - 深色系：**暖咖书斋夜**（`espresso`，默认）、**暮紫星穹**（`twilight`）、**巴黎晨雾粉**（`rose`，烟熏玫瑰玻璃 + 日蚀表盘 + 晨雾丝绸流光动效）、**极简曜石磨砂**（`obsidian`）；
  - 浅色系：**浅色宣纸**（`light`）、**茶杯复古绘本**（`cuphead`）。
- **丝滑微交互与动效系统**：接入 `motion`、`sonner`、`@floating-ui/react` 与自定义微光粒子，气泡锚点防遮挡、抽屉/弹窗与切页丝滑过渡。
- **全局切页保活（Keep-Alive）**：切换 6 大工作台时后台番茄钟持续计时并到点自动结算，侧栏同步展示呼吸计时胶囊；AI 流式对话与解题不中断、未保存笔记草稿不丢失。
- **全站 6 工作台实景新手引导**：覆盖专注圣殿、AI 学伴、学习智脑、AI 解题室、记忆宫殿与个人设置的交互式聚光灯引导，随时可在设置页重看。
- **自定义学习科目**：设置页自由增删个人学习科目（最多 30 个），全站专注、智脑、解题室、错题本与总智能体统一同步。
- **自定义数据目录、一键备份恢复与自动更新**：
  - 支持将全部业务数据一键安全迁移至 D 盘等非系统盘目录（如 `D:\XingyeData`）；
  - 内置**一键 `.zip` 完整备份与恢复**（覆盖数据库、资料、壁纸、音乐、学伴素材与设置，恢复前自动留存 `pre-restore` 快照）及**每 7 天启动自动备份**（自动滚动留存最近 5 份）；
  - 接入 `electron-updater` + GitHub Releases，安装打包版后支持软件内静默检查更新、进度下载与一键重启升级，配合 `.github/workflows/release.yml` 推送 `v*` 标签即可全自动打包发布。

### 六大工作台与学习智能体（Learning OS + Agent）
1. **专注圣殿（Timer + 4K 沉浸自习室 + Learning OS 看板）**
   - **三模式计时**：番茄钟（5–120m 净专注）、倒计时（绝对截止时刻硬交卷，最长 12h，含整点/模考预设与跨午夜识别）、自由正向计时（4h 封顶）；
   - **4K 沉浸自习室**：内置 8 套书房与氛围场景（含「巴黎晨雾 · 极光丝绸」动态丝带光波）+ Canvas 轻量氛围微粒（雪雾/樱瓣/细雨/光尘/星芒/极光丝绸），支持导入本地 `.mp4/.webm/.gif/图片` 及自动探测 **Wallpaper Engine** 创意工坊视频；一键无边框全屏液态玻璃 HUD（`Esc` 退出）；
   - **双轨声景混音台**：6 款自然白噪音 + 7 首离线专注纯音乐独立调音叠加，支持多选导入本地 `.mp3/.wav/.flac/.ogg/.m4a`；
   - **置顶悬浮迷你计时窗 & 系统托盘**：桌面角落可拖动双向同步小窗，托盘悬停显示实时倒计时与快捷操作；
   - **Windows 进程级专注勿扰（WASAPI）**：静音微信 / QQ / 飞书 / 浏览器与系统提示音，绝不静音星页自身声景音乐，结束/退出/异常重启自动恢复；
   - **Learning OS 总智能体中枢（LOS-01 ~ LOS-08）**：汇聚 5 大模块学习事件，实时构建 4 维学情画像与 AI 学习心境洞察；运行 5 大跨模块规则 + 可选 AI 决策排序 + **疲惫护栏**（高压防催促）+ **近 30 天偏好权重自学习**（动态调节建议排序与推荐番茄时长）；支持**每周学习复盘周报**（7 日专注趋势、薄弱科目诊断、SM-2 遗忘曲线、学伴鼓励信与一键导出高清分享长图，周日自动提醒），并在专注/智脑/解题/学伴间提供一键跨模块快捷调度卡片。
2. **AI 学伴（二次元伴学舞台 + 多步自主 ReAct 工具调用）**
   - 4 位高清立绘二次元学伴（**柳木诗梦**·腼腆软萌同桌 / **柳木叶梦**·元气小恶魔少女 / **斯卡蕾特**·冰雪傲娇大小姐 / **鸿纱由美**·腹黑温柔学姐）+ **多自定义 OC 工坊** + L2 多状态动态视频槽位；
   - 支持**日常大立绘舞台 ⇄ Galgame 剧场模式**切换、戳一戳外置浮层气泡（不遮立绘）、羁绊等级与专属称呼、实时情绪识别与语气引导；
   - **规则 + AI 混合私密小纸条**：规则引擎控制频控与冷却，配好 API Key 时结合近期专注/错题/闪卡与长期记忆由 AI 现写角色专属小纸条，无 Key 自动兜底模板；
   - **对话内自主多步调工具（ReAct Function Calling）**：配置真实 LLM Key 后，学伴可自主串联调用 7 个安全工具（查询学习全景、查阅待攻错题、检索笔记、批量制 SM-2 闪卡、撰写笔记、收入记忆宫殿书架、预设番茄钟），界面实时展示工具执行轨迹与跨模块跳转按钮，不支持 `tools` 的模型自动静默降级；
   - NDJSON 流式对话（随时中止保留草稿）、V0.3 长期记忆自动提炼、BM25+ 检索与单条管理。
3. **学习智脑（Brain + 手绘银河星图）**
   - **Markdown + KaTeX 笔记工坊**：纯编辑 / 双栏对照 / 纯净阅读三模式、乐观锁防冲突、`Ctrl+S` 快捷保存、AI 辅助（今日复盘 / 费曼点评 / 划词提炼闪卡）；
   - **知识资料库**：拖拽上传 PDF / DOCX / TXT / 图片（≤20MB），支持中文压缩 PDF 正文提取、重叠切片与状态轮询；
   - **引用流式 RAG 问答**：BM25+ 召回并附原文出处，零命中不瞎编、不扣配额；
   - **SM-2 间隔复习闪卡**、**学习日记**与**手绘银河星图**（透明底星体贴纸 + 银河星云背景，直观浏览全站知识节点）。
4. **AI 解题室与精装错题本（Solve）**
   - 支持全局快捷键 **`Ctrl+Shift+Q`** 跨屏框选截屏识题、页面任意位置 **`Ctrl+V`** 粘贴截图与文件上传；
   - 填写视觉模型即激活真实多模态公式 OCR（未填优雅降级占位模式）；
   - NDJSON 流式分步推导（KaTeX 数学公式 + 编号步骤时间轴 + 鎏金最终答案）、三层引导提示、变式题推荐与一键收录去重错题本。
5. **记忆宫殿（Palace · 4 套独立房间 + 3 套家具皮肤包）**
   - **4 套独立 2.5D 等距手绘房间**：星夜藏书室、午后宣纸书斋、雪夜暖木屋、茶杯绘本屋，房间独立布局、支持跨房间家具搬家与全宫殿唯一成就纪念摆件；
   - **3 套透明底手绘家具皮肤包（全套 12/12 齐全）**：经典手绘（`classic`）、复古茶杯头（`cuphead`）、手作黏土（`clay`，含透明镂空黄铜黏土星象仪），书架具备空/半满/满载 3 态贴图零穿模，书桌严格对齐 2:1 等距网格可无缝连排，落地灯支持双击开关真光影；
   - **沉浸浏览与学伴入驻**：滚轮无损 SVG 镜头缩放/平移、全屏沉浸入室、漫步复习自动跟焦、以及跨页自动同步的**半透明闪光金边 3D 悬浮学伴立牌**。
6. **个人与引擎设置（Account & Desktop Settings）**
   - 界面内配置 OpenAI 兼容 `LLM_API_KEY` / `Base URL` / 模型 / 视觉模型（Windows DPAPI 加密落盘，保存即热重启本地后端）；
   - 个人资料、自定义科目管理、25 题学习画像问卷、隐私三开关、数据存储目录迁移、一键导出全量 JSON 与 7 天冷静期注销管理。

---

## 目录结构

```text
Karo-Desktop/
├── README.md                  # 项目总览与快速上手
├── CHANGELOG.md               # 版本变更日志
├── electron-builder.yml       # Windows NSIS 打包配置（ASAR + 独立后端 + 资源外置）
├── docs/
│   ├── ARCHITECTURE.md        # 桌面端、学习智能体、安全边界与同步维护架构文档
│   └── PACKAGING.md           # 语言包裁剪、后端依赖剥离与 Windows 打包发布手册
├── contracts/
│   └── api.md                 # 81 端点 API 契约唯一真源（7 大模块全实现）
├── .github/workflows/
│   ├── ci.yml                 # 每次推送/PR 自动运行前后端校验
│   └── release.yml            # 推送 v* 标签自动在 Windows 打包并发布 GitHub Release
├── scripts/
│   ├── afterPack.cjs          # electron-builder 钩子：裁剪 Electron 多国语言包（省 ~40.6 MB）
│   └── build-sidecar.py       # PyInstaller 独立后端构建（剥离无用依赖 + 端到端冒烟自检）
├── electron/
│   ├── main.ts                # 主进程：多窗口、托盘、全局截屏、DPAPI 配置、IPC 与生命周期
│   ├── preload.ts             # contextBridge 安全桥接（强类型 IPC 通道）
│   ├── sidecar.ts             # Flask Sidecar 管理（开发态 venv / 打包态 xingye-backend.exe）
│   ├── media.ts               # karo-media:// Range 流式协议与本地壁纸/音频/学伴素材管理
│   ├── dndManager.ts          # Windows WASAPI 进程级专注勿扰管理器
│   ├── storageManager.ts      # 自定义数据目录解析、校验与安全迁移
│   ├── backupManager.ts       # 纯 Node ZIP 一键备份、安全恢复与每 7 天自动备份
│   ├── updater.ts             # electron-updater 自动检查/下载/安装 GitHub Releases 更新
│   └── gifDuration.ts         # 动态立绘 GIF 时长解析
├── backend/                   # 独立内置的 Flask 3 + SQLite 后端（81 端点 + 447 pytest）
│   ├── app/                   # common + 7 个业务模块（account/timer/twin/brain/solve/palace/los）
│   ├── migrations/            # 001–035 双库幂等迁移脚本（MySQL / SQLite）
│   ├── scripts/               # migrate.py 数据库迁移工具
│   ├── tests/                 # 446 条全模块/契约/一致性 pytest 用例
│   ├── requirements.txt       # 开发与测试依赖清单
│   ├── run.py                 # 服务入口（兼容直跑与 PyInstaller 冻结运行）
│   └── schema.sql             # 完整表结构基线
├── resources/                 # 内置图标与 4K 壁纸 / 轻音乐 / 白噪音 / L2 角色动效
└── src/
    ├── assets/                # 宫殿房间贴图、3 套家具皮肤包、银河星图贴纸、学伴立绘与立牌
    ├── api/client.ts          # 统一 HTTP / NDJSON 流式 / 上传客户端与无感自动登录
    ├── components/            # Sidebar / MarkdownView / PalaceIsoStage / LosDispatchUI / 引导等
    ├── constants/             # 6 主题 / 4 学伴 / 3 皮肤包 / 科目 / 星图 / 问卷 / 动效配置
    ├── core/                  # focusAudio 双轨声景混音引擎
    ├── pages/                 # Timer / Twin / Brain / Solve / Palace / Settings
    ├── utils/                 # 等距坐标、智脑星图、计时、动效等纯函数工具
    ├── __tests__/             # 19 组 Vitest 单元与核心流程组件测试（66 条用例）
    └── App.tsx                # Keep-Alive 工作台、跨模块调度路由与启动流程
```

---

## 环境准备与启动

### 环境要求
- **Node.js** 22+ 与 **pnpm** 10+（推荐 12+）
- **Python** 3.11+（CI 基于 3.12，本地开发与打包基于 3.13）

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
> 根目录已配置 `pnpm-workspace.yaml` 的 `allowBuilds` 允许 `electron` 与 `esbuild` 运行安装脚本，并跳过未使用的 `electron-winstaller`。

### 3. 启动桌面客户端
```powershell
# 推荐：编译主进程与前端后启动 Electron 窗口
pnpm run start

# 开发调试模式（Vite 热重载 + Electron 窗口）
pnpm run dev
```

### 4. 配置真实大模型（可选）
首次打开软件会自动完成本机无感登录并进入工作台：
1. 点击左下角 **「个人与引擎设置 → AI 与引擎」**；
2. 填入 OpenAI 兼容 `LLM API Key`、`Base URL`（默认 DeepSeek `https://api.deepseek.com/v1`）与模型名；
3. 如需在「AI 解题室」与「智脑图片资料」启用真实多模态公式识图，填入 `视觉 OCR 模型`；
4. 点击 **「保存并立即生效」**，API Key 会经 Windows DPAPI 加密落盘并自动热重启内置后端。
> 留空 API Key 时，全站对话、解题、RAG、OCR、小纸条与 LOS 决策均自动降级为离线可控响应，可完整体验全部功能。

---

## 常用脚本与打包命令

| 命令 | 说明 |
|---|---|
| `pnpm run start` | 编译主进程与前端资源并启动桌面端 |
| `pnpm run dev` | 启动 Vite 热更新开发服并拉起 Electron |
| `pnpm run typecheck` | 执行 TypeScript 静态类型检查 |
| `pnpm run test:web` | 运行 Vitest 前端与打包脚本单测 |
| `pnpm run test:backend` | 运行内置后端全部 `pytest` 用例 |
| `pnpm run test` | 一键运行类型检查 + 前端单测 + 后端全量测试 |
| `pnpm run check` | 完整本地/CI 校验（`test` + `build`） |
| `pnpm run build:sidecar` | 使用 PyInstaller 构建剥离无用依赖后的独立后端并自动执行冒烟验证 |
| `pnpm run pack:dir` | 产出裁剪语言包后的绿色免安装目录 `release/win-unpacked/` |
| `pnpm run pack:win` | 一键构建精简 Windows NSIS 安装包 `release/Xingye-0.3.0-win-x64-Setup.exe` 与 `release/latest.yml`（约 `152 MB`，客户端安装名与快捷方式仍为中文「星页」） |
| `pnpm run release:verify` | 强校验 `release/latest.yml` 版本号、纯 ASCII 文件名与安装包 SHA-512 一致性 |
| `pnpm run release:prepare -- patch` | 一键升版 `package.json`、跑全套测试并生成 `vX.Y.Z` 发版标签（推送标签后 GitHub Actions 自动构建并发布 GitHub Release） |

> 详细打包策略（Electron 语言包裁剪、后端依赖剥离清单与验证流程）见 [docs/PACKAGING.md](docs/PACKAGING.md)。每次推送到 `main` 分支都会触发 GitHub Actions CI（[.github/workflows/ci.yml](.github/workflows/ci.yml)）。

### 常用快捷键

| 场景 | 快捷键 |
|---|---|
| 全局跨屏框选截屏识题 | `Ctrl + Shift + Q` |
| 全屏沉浸自习室 / 沉浸入室 | `Esc` 退出全屏 |
| 学习智脑 · 笔记编辑器 | `Ctrl + S` 快速保存当前笔记 |
| AI 解题室 · 分步演草纸 | `Ctrl + V` 任意位置直接粘贴题目截图触发 OCR |
| AI 学伴 · 对话输入框 | `Enter` 发送，`Shift + Enter` 换行 |

---

## 本机数据存放与安全说明（Windows）

所有个人数据保存在本机用户目录下（绝不进入 Git 仓库）：
- **默认入口目录**：`%APPDATA%\星页\`（若已在设置页迁移至自定义目录，如 `D:\XingyeData\`，则通过 `%APPDATA%\星页\storage-location.json` 自动重定向，开发态与打包版 `.exe` 自动共享同一份数据）；
- **SQLite 数据库**：`<数据目录>\data\karo.db`（WAL 模式 + 外键约束）；
- **上传资料与题图**：`<数据目录>\uploads\`；
- **自定义壁纸 / 音乐 / 学伴动态素材**：`<数据目录>\wallpapers\`、`\sounds\`、`\avatars\`、`\companions\`；
- **桌面端配置与加密密钥**：`<数据目录>\desktop-settings.json`（API Key 经 Electron `safeStorage` / Windows DPAPI 加密存储）；
- **JSON 导出归档**：`<数据目录>\exports\`。

可在 **「个人与引擎设置 → 存储位置」** 查看业务数据占用、直接打开文件夹或一键安全迁移到其他盘符。

---

## 常见问题排查

- **开发态提示「等待内置后端 `/healthz` 超时」**：检查 `backend/.venv` 是否已安装 `requirements.txt`，并确认本机安全软件未拦截本地回环进程。
- **打包态需要本机安装 Python 吗？**：不需要，打包产物已内置独立精简 `resources/backend/xingye-backend.exe`，在无 Python 环境的 Windows 电脑上可直接运行。
- **端口 15080 被占用**：内置 Sidecar 会自动退避申请空闲本地端口（`127.0.0.1:0`），无需手动干预。
