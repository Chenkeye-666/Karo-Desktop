# 星页 Windows 精简打包与发布指南

本文档说明如何构建「星页」独立 Windows 安装包（无需目标电脑安装 Python 或 Node.js），以及语言包裁剪与后端无用依赖剥离的实现依据和排障方法。

---

## 1. 一键打包命令

确保已在项目根目录完成 `pnpm install`，且 `backend/.venv` 已安装 `requirements.txt` 与 `pyinstaller`：

```powershell
# 首次打包前，若 .venv 尚未安装 PyInstaller（仅作打包工具，不会打进最终产物）：
backend\.venv\Scripts\python.exe -m pip install pyinstaller

# 1) 仅构建并冒烟测试独立后端（产出 build/sidecar/xingye-backend/）
pnpm run build:sidecar

# 2) 构建免安装绿色目录（产出 release/win-unpacked/星页.exe）
pnpm run pack:dir

# 3) 构建完整 Windows NSIS 安装包（产出 release/星页-<version>-win-x64-Setup.exe）
pnpm run pack:win
```

> 产物目录 `build/` 与 `release/` 均已在 `.gitignore` 中排除，不会进入 Git 仓库。

---

## 2. 体积优化策略与实测基线（v0.3.0）

| 优化项 | 实现位置 | 实际效果 |
|---|---|---|
| **Electron 多国语言包裁剪** | [scripts/afterPack.cjs](../scripts/afterPack.cjs) | 删除 53 个非中/英文 `.pak`，仅保留 `zh-CN.pak` 与 `en-US.pak`，解包立省 **`40.61 MB`** |
| **排除多余 `node_modules`** | [electron-builder.yml](../electron-builder.yml) (`!node_modules/**/*`) | `dist-electron/*.cjs` 已由 esbuild 打包仅依赖 `electron` 与 `node:*`，`app.asar` 压至 **`13.42 MB`** |
| **剥离后端桌面无用依赖** | [scripts/build-sidecar.py](../scripts/build-sidecar.py) | 独立 `xingye-backend` 仅 **`30.95 MB`** 解包（压缩后约 `10 MB`），零影响本地 `.venv` 开发 |
| **NSIS 最高压缩 + 可选安装路径** | [electron-builder.yml](../electron-builder.yml) | 最终安装包 **`154.20 MB`**（含 58.63 MB 4K 壁纸/无损轻音乐/白噪音/角色动效），允许用户安装到 D 盘 |

---

## 3. 后端依赖剥离清单与安全依据

[scripts/build-sidecar.py](../scripts/build-sidecar.py) 仅通过 PyInstaller `--exclude-module` 裁剪打包产物，**不修改 `backend/.venv` 或 `backend/requirements.txt`**，保证本地开发与 `pytest`（446 条用例）100% 不受影响：

### 安全剥离项
- **`PyMySQL`**：桌面端固定使用本地 SQLite（`sqlite:///.../karo.db`），不连接 MySQL。
- **`cryptography` / `cffi` / `pycparser`**：
  - `backend/app/common/auth.py` 仅使用 `HS256` JWT（纯标准库 `hmac`/`hashlib`）；
  - `pypdf` 解析普通中文/多页 PDF 仅需标准库 `zlib`；遇到 AES 加密 PDF 时，`backend/app/modules/brain/service.py` 已捕获异常并返回可读提示 `"PDF 已加密，无法解析"`，不会崩溃；
  - 大模型 HTTPS 调用走 Python 标准库 `urllib.request` + OpenSSL（`_ssl.pyd` / `libssl-3-x64.dll` / `libcrypto-3-x64.dll`）并直接读取 Windows 系统根证书，不依赖第三方 `cryptography`。
- **`pytest` / `pluggy` / `iniconfig` / `colorama`**：仅测试期使用。
- **非 SQLite 数据库方言与标准库冗余**：`sqlalchemy.dialects.postgresql/oracle/mssql`、`tkinter`、`unittest`、`pydoc`、`doctest`、`pip`、`setuptools`、`wheel`、`idlelib`、`turtle` 等。

### 必须保留项（防止踩坑）
- **`tzdata`（`--collect-data tzdata`）**：Windows 无 `/usr/share/zoneinfo`，缺少 `tzdata` 会导致所有 `/api/v1/*` 请求因 `ZoneInfo("Asia/Shanghai")` 失败而返回 `400 TIMEZONE_INVALID`。
- **`packaging`**：`marshmallow==3.22.0` 运行期直接导入 `packaging.version`。
- **`sqlalchemy.dialects.mysql`**：7 个模块 `models.py` 通过 `mysql.BIGINT(unsigned=True).with_variant(db.Integer, "sqlite")` 声明列类型（纯 Python 模块，不依赖 `PyMySQL`）。
- **`pypdf`** 与 **OpenSSL DLL**（`_ssl.pyd`、`libssl-3-x64.dll`、`libcrypto-3-x64.dll`）。

---

## 4. 自动化冒烟验证与发版前检查清单

`pnpm run build:sidecar` 构建完成后会自动对 `xingye-backend.exe` 执行 6 项端到端实测（也可单独运行 `backend\.venv\Scripts\python.exe scripts/build-sidecar.py --smoke-only`）：
1. 独立进程在临时空库启动并响应 `GET /healthz == 200`；
2. 携带 `X-Client-Timezone: Asia/Shanghai` 调通 `POST /api/v1/account/otp/send` 与 `POST /api/v1/account/login`（验证 `tzdata` 与无 `cryptography` 下的 `HS256` JWT）；
3. 调通 `timer`、`palace`、`twin`、`los` 核心读端点（验证 SQLite ORM 建表与升级）；
4. 同步上传并解析一份真实 PDF（验证无 `cryptography` 下的 `pypdf` 文本提取返回 `parse_status == "ok"`）；
5. 校验 `_internal/` 内含 `_ssl*.pyd` 与 `libssl*.dll`（确保 HTTPS LLM 请求可用）；
6. 校验被剥离重包未泄漏进 `_internal/`。

### 发版前建议检查
- [ ] `pnpm run check` 全绿（TypeScript 0 错 + Vitest 全绿 + Pytest 全绿 + 生产构建成功）
- [ ] `pnpm run pack:win` 成功产出 `release/星页-<version>-win-x64-Setup.exe` 与 `release/latest.yml`
- [ ] 如需触发 CI 自动构建并发布 GitHub Release（同时激活客户端 `electron-updater` 自动更新），更新 `package.json` 版本号并推送版本标签：
  ```powershell
  git tag v0.3.1
  git push origin v0.3.1
  ```
  `.github/workflows/release.yml` 会自动在 `windows-latest` 上跑通全量测试、打包安装包并附带 `latest.yml` 发布到 GitHub Releases。
- [ ] 直接启动 `release/win-unpacked/星页.exe`，确认进程列表中拉起的是内置 `resources/backend/xingye-backend.exe`、页面可正常读取既有数据目录（如 `D:\XingyeData`）、内置壁纸/音频与记忆宫殿贴图正常渲染
- [ ] 检查 `d:\kora\Karo` 工作区干净未改动
