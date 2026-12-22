# Karo Desktop — 个人备考 AI 学习工作台

独立于主仓库 `Karo` 的个人电脑客户端（**Electron + React 19 + TypeScript + Vite**），内置独立复制的 Karo V0.3 Flask Sidecar（66 个已实现端点 + 本地 SQLite WAL 数据库），**双击即用、数据完全保存在本机 `%APPDATA%\Karo-Desktop\`，零污染团队仓库**。

## 核心能力

- **专注时钟 & LOS 学情投影**：番茄钟 / 自由正向 / 倒计时，9 科标准字典，日/周/月统计、连签打卡、历史记录与 V0.3 Learning OS 学情重放。
- **AI 学伴**：3 套形象切换、实时情绪策略感知、主动关怀卡片、NDJSON 流式对话（支持随时中止保留输入）、V0.3 长期记忆自动提炼/BM25+ 检索/手动管理。
- **学习智脑**：
  - 拖拽上传 PDF / DOCX / TXT / 图片，后台解析切片自动轮询与切片预览；
  - 双栏 Markdown + KaTeX 数学公式笔记编辑器（支持版本乐观锁与自由标签）；
  - 带引用来源的 **流式知识库 RAG 问答**（零命中不瞎编、不扣配额）；
  - V0.3 **SM-2 间隔重复复习闪卡**；
  - 学习日记时间线。
- **AI 解题室 & 错题本**：拖拽或 `Ctrl+V` 粘贴截图 OCR 识题、NDJSON 流式分步求解与 KaTeX 渲染、一键收入错题本（公式安全指纹去重）、错因编辑与复习状态流转。
- **记忆宫殿**：10×10 交互式空间网格、6 类物品摆放/移动/重命名/删除、绑定资料/笔记/错题与空间复习抽屉。
- **个人中心与桌面引擎设置**：
  - 界面内直接配置你自己的 OpenAI 兼容 `LLM_API_KEY` / `BaseURL` / 模型 / 视觉模型（仅保存在本机 `AppData`，绝不进 Git），保存后自动热重启本地 Flask 后端；
  - 25 题注册画像问卷、隐私三开关、设备下线、V0.3 个人学习数据一键导出为本地 JSON。

## 快速启动

### 1. 首次准备 Python 后端虚拟环境
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
```

### 2. 安装前端依赖并启动桌面客户端
```powershell
pnpm install
pnpm run start      # 构建并启动 Electron 桌面应用（推荐）
# 或开发热重载模式：
pnpm run dev
```

### 3. 运行测试与类型检查
```powershell
pnpm run build      # 编译 Electron 主进程 + TypeScript 检查 + Vite 构建
pnpm run test:backend
```

## 数据存放位置（Windows）
- 本地 SQLite 数据库：`%APPDATA%\Karo-Desktop\data\karo.db`
- 上传的学习资料与题图：`%APPDATA%\Karo-Desktop\uploads\`
- 桌面端 AI 密钥与主题配置：`%APPDATA%\Karo-Desktop\desktop-settings.json`
- 导出的 JSON 备份：`%APPDATA%\Karo-Desktop\exports\`
