"""Build a lean, standalone PyInstaller sidecar for Xingye Desktop (xingye-backend).

- Strips desktop-unused packages (PyMySQL, pytest, cryptography/cffi, non-SQLite SQLAlchemy dialects,
  tkinter, unittest, pip/setuptools/wheel, etc.) ONLY from the packaged artifact without touching
  backend/.venv used for local development and pytest.
- Collects tzdata so Python zoneinfo.ZoneInfo works reliably on Windows.
- Runs an automated end-to-end smoke test against the built executable before succeeding.
"""

from __future__ import annotations

import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
BUILD_ROOT = ROOT / "build" / "sidecar"
WORK_DIR = BUILD_ROOT / "work"
DIST_DIR = BUILD_ROOT
EXE_NAME = "xingye-backend"

# Desktop Xingye exclusively uses local SQLite + HS256 JWT + stdlib urllib HTTPS + pypdf.
# Strip MySQL driver, test frameworks, cryptography/cffi, unused SQLAlchemy dialects, and stdlib bloat.
EXCLUDED_MODULES = [
    # Unused third-party packages installed in .venv for tests / server parity
    # (note: keep `packaging` because marshmallow==3.22.0 imports packaging.version at runtime)
    "pymysql",
    "PyMySQL",
    "pytest",
    "_pytest",
    "pluggy",
    "iniconfig",
    "colorama",
    "cryptography",
    "cffi",
    "_cffi_backend",
    "pycparser",
    # Unused SQLAlchemy dialects (keep sqlite + mysql because models.py uses mysql.BIGINT().with_variant(..., "sqlite"))
    "sqlalchemy.dialects.postgresql",
    "sqlalchemy.dialects.oracle",
    "sqlalchemy.dialects.mssql",
    "sqlalchemy.testing",
    "sqlalchemy.ext.mypy",
    "sqlalchemy.ext.asyncio",
    # Unused stdlib / GUI / tooling bloat
    "tkinter",
    "_tkinter",
    "turtle",
    "turtledemo",
    "idlelib",
    "unittest",
    "doctest",
    "pydoc",
    "pydoc_data",
    "test",
    "distutils",
    "setuptools",
    "pkg_resources",
    "pip",
    "wheel",
    "ensurepip",
    "venv",
    "xmlrpc",
    "pdb",
    "bdb",
    "curses",
    "lib2to3",
    "sqlite3.test",
    # Guard against accidental scientific/GUI pulls
    "numpy",
    "scipy",
    "pandas",
    "matplotlib",
    "PIL",
    "IPython",
    "jupyter",
    "pygments",
]

HIDDEN_IMPORTS = [
    "sqlite3",
    "sqlalchemy.dialects.sqlite",
    "sqlalchemy.dialects.sqlite.pysqlite",
    "sqlalchemy.dialects.mysql",
    "sqlalchemy.dialects.mysql.base",
    "zoneinfo",
    "tzdata",
    "pypdf",
    "marshmallow",
    "jwt",
    "flask_sqlalchemy",
    "app",
    "app.common.models",
    "app.modules.account.routes",
    "app.modules.brain.routes",
    "app.modules.los.routes",
    "app.modules.palace.routes",
    "app.modules.solve.routes",
    "app.modules.timer.routes",
    "app.modules.twin.routes",
]


def dir_size_bytes(path: Path) -> int:
    total = 0
    for item in path.rglob("*"):
        if item.is_file():
            total += item.stat().st_size
    return total


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def http_json(method: str, url: str, payload: dict | None = None, headers: dict | None = None) -> tuple[int, dict]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req_headers = {"Content-Type": "application/json", **(headers or {})}
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            return err.code, json.loads(raw)
        except Exception:
            return err.code, {"raw": raw}


def smoke_test_sidecar(exe_path: Path) -> None:
    print(f"[build-sidecar] smoke-testing {exe_path} ...")
    port = find_free_port()
    with tempfile.TemporaryDirectory(prefix="xingye-sidecar-smoke-") as tmp:
        tmp_path = Path(tmp)
        db_file = tmp_path / "karo.db"
        upload_dir = tmp_path / "uploads"
        upload_dir.mkdir(parents=True, exist_ok=True)

        env = os.environ.copy()
        env.update(
            {
                "APP_ENV": "development",
                "CREATE_ALL": "1",
                "HOST": "127.0.0.1",
                "PORT": str(port),
                "FLASK_DEBUG": "0",
                "PYTHONUNBUFFERED": "1",
                "PYTHONIOENCODING": "utf-8",
                "DATABASE_URL": f"sqlite:///{db_file.as_posix()}",
                "UPLOAD_DIR": str(upload_dir),
                "BRAIN_ASYNC_PARSE": "0",
                "LLM_API_KEY": "",
                "OCR_PROVIDER": "mock",
            }
        )

        proc = subprocess.Popen(
            [str(exe_path)],
            cwd=str(exe_path.parent),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        try:
            health_url = f"http://127.0.0.1:{port}/healthz"
            deadline = time.time() + 20.0
            healthy = False
            while time.time() < deadline:
                if proc.poll() is not None:
                    out, err = proc.communicate(timeout=3)
                    raise RuntimeError(f"Sidecar exited early ({proc.returncode}):\nSTDOUT:\n{out}\nSTDERR:\n{err}")
                try:
                    code, body = http_json("GET", health_url)
                    if code == 200 and body.get("data", {}).get("status") == "ok":
                        healthy = True
                        break
                except Exception:
                    pass
                time.sleep(0.25)

            if not healthy:
                raise RuntimeError("Sidecar /healthz did not become ready within 20s")

            # 1) Verify tzdata + ZoneInfo + OTP + JWT (HS256 without cryptography)
            tz_headers = {"X-Client-Timezone": "Asia/Shanghai"}
            code, otp_res = http_json(
                "POST",
                f"http://127.0.0.1:{port}/api/v1/account/otp/send",
                {"phone": "13800000099"},
                tz_headers,
            )
            dev_code = otp_res.get("data", {}).get("dev_code")
            if code != 200 or not dev_code:
                raise RuntimeError(f"OTP send failed ({code}): {otp_res}")

            code, login_res = http_json(
                "POST",
                f"http://127.0.0.1:{port}/api/v1/account/login",
                {"phone": "13800000099", "code": dev_code, "device_id": "smoke-test-win"},
                tz_headers,
            )
            token = login_res.get("data", {}).get("access_token")
            if code != 200 or not token:
                raise RuntimeError(f"Login / JWT failed ({code}): {login_res}")

            auth_headers = {**tz_headers, "Authorization": f"Bearer {token}"}

            # 2) Verify SQLite ORM + Palace + Timer + Twin + LOS endpoints
            for ep in (
                "/api/v1/timer/sessions/active",
                "/api/v1/palace/room",
                "/api/v1/twin/profile",
                "/api/v1/los/signals",
            ):
                code, body = http_json("GET", f"http://127.0.0.1:{port}{ep}", headers=auth_headers)
                if code != 200:
                    raise RuntimeError(f"GET {ep} failed ({code}): {body}")

            # 3) Verify pypdf works without cryptography by uploading & synchronously parsing a minimal PDF
            minimal_pdf = (
                b"%PDF-1.4\n"
                b"1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n"
                b"2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n"
                b"3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R "
                b"/Resources << /Font << /F1 5 0 R >> >> >>endobj\n"
                b"4 0 obj<< /Length 44 >>stream\nBT /F1 12 Tf 10 100 Td (Xingye PDF OK) Tj ET\nendstream endobj\n"
                b"5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n"
                b"xref\n0 6\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n"
                b"0000000115 00000 n \n0000000241 00000 n \n0000000335 00000 n \n"
                b"trailer<< /Size 6 /Root 1 0 R >>\nstartxref\n405\n%%EOF\n"
            )
            boundary = "----XingyeSmokeBoundary"
            multipart = io.BytesIO()
            multipart.write(f"--{boundary}\r\n".encode())
            multipart.write(b'Content-Disposition: form-data; name="file"; filename="smoke.pdf"\r\n')
            multipart.write(b"Content-Type: application/pdf\r\n\r\n")
            multipart.write(minimal_pdf)
            multipart.write(f"\r\n--{boundary}--\r\n".encode())
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/v1/brain/files",
                data=multipart.getvalue(),
                headers={
                    **auth_headers,
                    "Content-Type": f"multipart/form-data; boundary={boundary}",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                pdf_res = json.loads(resp.read().decode("utf-8"))
                file_obj = pdf_res.get("data", {})
                if resp.status not in (200, 201) or not file_obj.get("id"):
                    raise RuntimeError(f"PDF upload failed ({resp.status}): {pdf_res}")
                if file_obj.get("parse_status") != "ok" or "Xingye PDF OK" not in str(file_obj.get("summary") or ""):
                    raise RuntimeError(f"PDF sync parse failed: {file_obj}")

            # 4) Verify OpenSSL DLLs are bundled so HTTPS calls work at runtime
            internal_dir = exe_path.parent / "_internal"
            if sys.platform == "win32":
                has_ssl = any(internal_dir.glob("_ssl*.pyd")) and any(internal_dir.glob("libssl*.dll"))
                if not has_ssl:
                    raise RuntimeError("Bundled sidecar is missing _ssl / libssl DLLs needed for HTTPS LLM calls")

            print("[build-sidecar] smoke test PASSED (healthz, tzdata, JWT HS256, SQLite ORM, pypdf, OpenSSL HTTPS).")
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=4)
                except subprocess.TimeoutExpired:
                    proc.kill()


def main() -> int:
    python_exe = Path(sys.executable)
    out_dir = DIST_DIR / EXE_NAME
    exe_path = out_dir / (f"{EXE_NAME}.exe" if sys.platform == "win32" else EXE_NAME)
    if "--smoke-only" in sys.argv:
        smoke_test_sidecar(exe_path)
        return 0
    if out_dir.exists():
        shutil.rmtree(out_dir)
    if WORK_DIR.exists():
        shutil.rmtree(WORK_DIR)
    BUILD_ROOT.mkdir(parents=True, exist_ok=True)

    cmd = [
        str(python_exe),
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--console",
        "--name",
        EXE_NAME,
        "--distpath",
        str(DIST_DIR),
        "--workpath",
        str(WORK_DIR),
        "--specpath",
        str(WORK_DIR),
        "--paths",
        str(BACKEND_DIR),
        "--collect-data",
        "tzdata",
    ]
    for mod in HIDDEN_IMPORTS:
        cmd.extend(["--hidden-import", mod])
    for mod in EXCLUDED_MODULES:
        cmd.extend(["--exclude-module", mod])
    cmd.append(str(BACKEND_DIR / "run.py"))

    print("[build-sidecar] running PyInstaller with stripped desktop dependency set...")
    res = subprocess.run(cmd, cwd=str(BACKEND_DIR))
    if res.returncode != 0:
        return res.returncode

    exe_path = out_dir / (f"{EXE_NAME}.exe" if sys.platform == "win32" else EXE_NAME)
    if not exe_path.exists():
        print(f"[build-sidecar] ERROR: expected output not found: {exe_path}", file=sys.stderr)
        return 1

    # Verify excluded heavy libraries did not leak into _internal
    internal_dir = out_dir / "_internal"
    leaked = []
    for forbidden in ("cryptography", "pymysql", "pytest", "_pytest", "pycparser", "cffi"):
        if (internal_dir / forbidden).exists() or list(internal_dir.glob(f"{forbidden}*")):
            leaked.append(forbidden)
    if leaked:
        print(f"[build-sidecar] WARNING: unexpected modules present in _internal: {leaked}")

    total_mb = dir_size_bytes(out_dir) / (1024 * 1024)
    file_count = sum(1 for p in out_dir.rglob("*") if p.is_file())
    print(f"[build-sidecar] built {out_dir} ({file_count} files, {total_mb:.2f} MB unpacked)")

    smoke_test_sidecar(exe_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
