# 更新日志（Changelog）

## [0.1.0] - 2026-12-22

### 新增
- 初始化独立个人桌面客户端仓库 `Karo-Desktop`（Electron 35 + React 19 + TypeScript + Vite 6），内置独立 Karo V0.3 Flask Sidecar（66 已实现端点 + 本地 SQLite WAL，零污染团队主仓 `Karo`）。
- 完整实现六大工作台页面：专注圣殿（含 V0.3 LOS 学情投影）、AI 学伴（流式对话 + 长期记忆 + 主动关怀）、学习智脑（Markdown + KaTeX 笔记工坊 / 资料上传切片 / 流式 RAG / SM-2 闪卡 / 日记）、AI 解题室与错题本、记忆宫殿、个人与桌面引擎设置（含 25 题问卷与 V0.3 数据导出/注销）。
- 定制生成 5 张高清艺术插画（深夜星窗书斋、三套学伴立绘、等距星夜藏书室）并落地「星夜书斋 · Celestial Atelier」双主题设计系统（深夜墨砚 / 宣纸日光）。

### 优化与修复
- **Electron 与安全加固**：Windows Sidecar 停止/重启升级为 `taskkill /T /F` 进程树清理；API Key 接入 Electron `safeStorage`（Windows DPAPI）加密存储；拦截 `will-navigate` 防止拖偏文件冲毁窗口；`MarkdownView` 增加安全 `Renderer` 白名单拦截 `javascript:` XSS 与随机 nonce 防占位符碰撞。
- **契约对齐与真 OCR**：修复智脑文件 `title` / 闪卡 `last_review_at` / 数据申请 `scheduled_at` / 错题本 `{"wrong": ...}` 拆包对齐；桌面端独立后端 `POST /solve/ocr` 接通 `OCR_PROVIDER=vision` 真实视觉大模型识题并补充回归单测（`411 passed`）。
- **高频学习体验**：全站 6 页改为 Keep-Alive 保活切换；智脑补齐三模式编辑切换、`Ctrl+S` 快捷保存、未保存提醒与搜索防抖；解题室支持窗口级 `Ctrl+V` 贴图预览；倒计时模式升级为绝对截止时刻选择与整点/模考预设（含跨午夜与 12h 边界防护）。
