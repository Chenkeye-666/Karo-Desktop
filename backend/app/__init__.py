import os
import re
import uuid
from zoneinfo import ZoneInfo

from flask import Flask, g, request
from sqlalchemy import event, text

from app.common.errors import ApiError, register_error_handlers
from app.common.response import failure, success
from app.config import Config, DEV_ENVS, DEV_SECRET_KEY
from app.extensions import db

# 微信小程序真机/旧基础库不支持 PATCH：白名单内允许 POST + X-HTTP-Method-Override: PATCH 转发
_WECHAT_PATCH_PATHS = re.compile(
    r"^/api/v1/(?:"
    r"account/me"
    r"|timer/sessions/[1-9][0-9]*"
    r"|solve/wrongs/[1-9][0-9]*"
    r"|palace/items/[1-9][0-9]*"
    r"|palace/room"
    r"|brain/notes/[1-9][0-9]*"
    r"|twin/study-sessions/[1-9][0-9]*"
    r")$"
)


def _with_wechat_patch_override(wsgi_app):
    """WSGI 中间件：将白名单路径的 POST + X-HTTP-Method-Override: PATCH 改写为 PATCH。"""

    def dispatch(environ, start_response):
        override = (environ.get("HTTP_X_HTTP_METHOD_OVERRIDE") or "").strip().upper()
        if (
            environ.get("REQUEST_METHOD") == "POST"
            and override == "PATCH"
            and _WECHAT_PATCH_PATHS.fullmatch(environ.get("PATH_INFO", ""))
        ):
            environ = dict(environ, REQUEST_METHOD="PATCH")
        return wsgi_app(environ, start_response)

    return dispatch


def _sync_runtime_env(app, config_object):
    """兼容运行期环境变量变化（如测试 monkeypatch 或容器注入），同时尊重显式 Config 子类覆盖。"""
    cls_dict = getattr(config_object, "__dict__", {})

    if config_object is Config or "SECRET_KEY" not in cls_dict:
        app.config["SECRET_KEY"] = (os.getenv("SECRET_KEY") or "").strip() or DEV_SECRET_KEY

    if config_object is Config or "CREATE_ALL" not in cls_dict:
        raw_create_all = os.getenv("CREATE_ALL")
        if raw_create_all is not None and raw_create_all.strip():
            app.config["CREATE_ALL"] = raw_create_all.strip().lower() not in ("0", "false", "no", "off")
        else:
            app.config["CREATE_ALL"] = str(app.config.get("ENV", "")).strip().lower() in DEV_ENVS

    if config_object is Config or "WX_APPID" not in cls_dict:
        app.config["WX_APPID"] = (os.getenv("WX_APPID") or "").strip()
    if config_object is Config or "WX_APPSECRET" not in cls_dict:
        app.config["WX_APPSECRET"] = (os.getenv("WX_APPSECRET") or "").strip()

    env_name = str(app.config.get("ENV", "")).strip().lower()
    if not app.config.get("TESTING", False) and env_name not in DEV_ENVS:
        app.config["ALLOW_DEV_OTP"] = False
        app.config["ALLOW_MOCK_WECHAT_LOGIN"] = False
        secret = str(app.config.get("SECRET_KEY") or "").strip()
        if not secret or secret == DEV_SECRET_KEY:
            raise RuntimeError("非开发环境必须通过环境变量提供非默认 SECRET_KEY，禁止使用开发默认值")
        if len(secret) < 32:
            app.logger.warning("SECRET_KEY 长度不足 32 字节，生产环境建议使用至少 32 字节随机密钥")


def _configure_database(app):
    """按方言配置连接池保活（MySQL）或并发 WAL/外键（本地文件 SQLite）。"""
    uri = str(app.config.get("SQLALCHEMY_DATABASE_URI") or "")
    if not uri.startswith("sqlite"):
        engine_opts = dict(app.config.get("SQLALCHEMY_ENGINE_OPTIONS") or {})
        engine_opts.setdefault("pool_pre_ping", True)
        engine_opts.setdefault("pool_recycle", 1800)
        app.config["SQLALCHEMY_ENGINE_OPTIONS"] = engine_opts

    db.init_app(app)

    if uri.startswith("sqlite:///") and ":memory:" not in uri:
        with app.app_context():
            @event.listens_for(db.engine, "connect")
            def _set_sqlite_pragmas(dbapi_conn, _conn_record):
                cursor = dbapi_conn.cursor()
                try:
                    cursor.execute("PRAGMA journal_mode=WAL")
                    cursor.execute("PRAGMA busy_timeout=5000")
                    cursor.execute("PRAGMA foreign_keys=ON")
                finally:
                    cursor.close()


def create_app(config_object=Config):
    app = Flask(__name__)
    app.config.from_object(config_object)
    _sync_runtime_env(app, config_object)
    _configure_database(app)

    # 公共基础设施模型显式导入（确保本地 SQLite / TestingConfig 下 db.create_all() 建齐全部表）
    from app.common import models as _common_models  # noqa: F401

    # 7 个业务模块显式注册（无自动发现）：6 个 V0.1/V0.2 模块 + V0.3 LOS 轻量骨架模块
    from app.modules.account.routes import bp as account_bp
    from app.modules.brain.routes import bp as brain_bp
    from app.modules.los.routes import bp as los_bp
    from app.modules.palace.routes import bp as palace_bp
    from app.modules.solve.routes import bp as solve_bp
    from app.modules.timer.routes import bp as timer_bp
    from app.modules.twin.routes import bp as twin_bp

    for module_bp in (account_bp, timer_bp, twin_bp, brain_bp, solve_bp, palace_bp, los_bp):
        app.register_blueprint(module_bp)
    register_error_handlers(app)

    @app.get("/healthz")
    def healthz():
        """轻量运维探针（不计入 58 业务契约端点，不校验时区与登录态）。"""
        try:
            db.session.execute(text("SELECT 1"))
        except Exception:
            app.logger.exception("healthz db check failed")
            return failure("INTERNAL_ERROR", "数据库探活失败", 503)
        return success({"status": "ok"})

    _LOCAL_CORS_ORIGIN = re.compile(r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$")

    @app.before_request
    def prepare_request_context():
        req_id = (request.headers.get("X-Request-Id") or "").strip()[:64]
        g.request_id = req_id or uuid.uuid4().hex

        # 本地桌面端浏览器/Electron CORS 预检直接放行，不校验时区与鉴权
        if request.method == "OPTIONS":
            return "", 204

        # 业务 API 强依赖客户端时区（自然日/统计口径）：仅对 /api/v1/ 生效，不拦截 /healthz
        if not request.path.startswith("/api/v1/"):
            return
        tz_name = request.headers.get("X-Client-Timezone", "").strip()
        if not tz_name:
            raise ApiError("TIMEZONE_REQUIRED", "缺少 X-Client-Timezone 请求头", 400)
        try:
            g.client_tz = ZoneInfo(tz_name)
        except Exception:
            raise ApiError("TIMEZONE_INVALID", "X-Client-Timezone 不是合法 IANA 时区", 400) from None
        g.client_tz_name = tz_name

    @app.after_request
    def attach_request_id_header(response):
        req_id = getattr(g, "request_id", None)
        if req_id:
            response.headers["X-Request-Id"] = req_id
        origin = (request.headers.get("Origin") or "").strip()
        if origin == "null" or _LOCAL_CORS_ORIGIN.fullmatch(origin):
            response.headers["Access-Control-Allow-Origin"] = "*" if origin == "null" else origin
            response.headers["Access-Control-Allow-Headers"] = (
                "Content-Type, Authorization, X-Client-Timezone, X-Request-Id, "
                "X-HTTP-Method-Override, Idempotency-Key"
            )
            response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
            response.headers["Access-Control-Expose-Headers"] = "X-Request-Id"
            response.headers["Vary"] = "Origin"
        return response

    # 建表：本地开发用 create_all；生产以 schema.sql / 迁移为准，可用 CREATE_ALL=1 显式覆盖
    if app.config.get("CREATE_ALL", True):
        with app.app_context():
            db.create_all()
            _ensure_sqlite_twin_upgrades()
            _ensure_sqlite_palace_upgrades()

    app.wsgi_app = _with_wechat_patch_override(app.wsgi_app)
    return app


def _ensure_sqlite_palace_upgrades():
    """本地 SQLite 幂等平滑升级：将旧版单房间 palace_room (UNIQUE user_id) 无损迁移为多房间 (UNIQUE user_id, theme)。"""
    if db.engine.dialect.name != "sqlite":
        return

    with db.engine.connect() as conn:
        row = conn.execute(
            text("SELECT sql FROM sqlite_master WHERE type='table' AND name='palace_room'")
        ).fetchone()
        if not row or not row[0]:
            return
        ddl = str(row[0])
        cols = {r[1] for r in conn.execute(text("PRAGMA table_info(palace_room)")).fetchall()}

    needs_rebuild = "uk_room_user_theme" not in ddl or "name" not in cols or "is_active" not in cols
    if not needs_rebuild:
        return

    has_name = "name" in cols
    has_active = "is_active" in cols
    name_expr = "COALESCE(name, '')" if has_name else "''"
    active_expr = "COALESCE(is_active, 1)" if has_active else "1"

    raw_conn = db.engine.raw_connection()
    try:
        cur = raw_conn.cursor()
        cur.execute("PRAGMA foreign_keys=OFF")
        cur.execute("BEGIN")
        cur.execute(
            """
            CREATE TABLE palace_room_v2 (
                id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                theme VARCHAR(32) NOT NULL DEFAULT 'library',
                name VARCHAR(64) NOT NULL DEFAULT '',
                is_active BOOLEAN NOT NULL DEFAULT 1,
                grid_w INTEGER NOT NULL DEFAULT 10,
                grid_h INTEGER NOT NULL DEFAULT 10,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL,
                CONSTRAINT uk_room_user_theme UNIQUE (user_id, theme),
                FOREIGN KEY(user_id) REFERENCES user_account (id)
            )
            """
        )
        cur.execute(
            f"""
            INSERT INTO palace_room_v2 (id, user_id, theme, name, is_active, grid_w, grid_h, created_at, updated_at)
            SELECT id, user_id, theme, {name_expr}, {active_expr}, grid_w, grid_h, created_at, updated_at
            FROM palace_room
            """
        )
        cur.execute("DROP TABLE palace_room")
        cur.execute("ALTER TABLE palace_room_v2 RENAME TO palace_room")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_room_user ON palace_room (user_id)")
        cur.execute("COMMIT")
        cur.execute("PRAGMA foreign_keys=ON")
        fk_errors = cur.execute("PRAGMA foreign_key_check").fetchall()
        if fk_errors:
            raise RuntimeError(f"palace_room 迁移后外键校验失败: {fk_errors}")
    except Exception:
        try:
            raw_conn.rollback()
        except Exception:
            pass
        raise
    finally:
        raw_conn.close()


def _ensure_sqlite_twin_upgrades():
    """本地 SQLite 幂等平滑升级：为旧版 twin_message 补 avatar_id 列，并将既有 twin_profile.intimacy 回填至 twin_bond。"""
    if db.engine.dialect.name != "sqlite":
        return
    from sqlalchemy import text

    with db.engine.begin() as conn:
        cols = {row[1] for row in conn.execute(text("PRAGMA table_info(twin_message)")).fetchall()}
        if cols and "avatar_id" not in cols:
            conn.execute(text("ALTER TABLE twin_message ADD COLUMN avatar_id VARCHAR(32) NOT NULL DEFAULT 'a1'"))
        if cols:
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS idx_msg_user_avatar_id "
                    "ON twin_message (user_id, avatar_id, id)"
                )
            )
        bond_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(twin_bond)")).fetchall()}
        prof_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(twin_profile)")).fetchall()}
        if bond_cols and prof_cols:
            conn.execute(
                text(
                    "INSERT OR IGNORE INTO twin_bond "
                    "(user_id, avatar_id, intimacy, last_daily_login_date, created_at, updated_at) "
                    "SELECT user_id, avatar_id, intimacy, last_daily_login_date, created_at, updated_at "
                    "FROM twin_profile "
                    "WHERE intimacy > 0 OR last_daily_login_date != ''"
                )
            )
        shelf_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(palace_shelf_book)")).fetchall()}
        item_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(palace_item)")).fetchall()}
        if shelf_cols and item_cols:
            conn.execute(
                text(
                    "INSERT OR IGNORE INTO palace_shelf_book "
                    "(user_id, item_id, link_type, link_id, slot_index, spine_color, title, created_at) "
                    "SELECT user_id, id, link_type, link_id, 0, '#2b6cb0', COALESCE(NULLIF(name, ''), '记忆藏书'), created_at "
                    "FROM palace_item "
                    "WHERE link_type IN ('file', 'note', 'wrong') AND link_id IS NOT NULL"
                )
            )
        # 为旧版 notification_log 无损补加 avatar_id 列并按「AI作者 -> 回信作者 -> 当前激活学伴 -> a1」智能归属，杜绝角色纸条串台
        notif_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(notification_log)")).fetchall()}
        if notif_cols and "avatar_id" not in notif_cols:
            conn.execute(text("ALTER TABLE notification_log ADD COLUMN avatar_id VARCHAR(32) NOT NULL DEFAULT ''"))
            conn.execute(
                text(
                    "UPDATE notification_log "
                    "SET avatar_id = substr(status, 4) "
                    "WHERE avatar_id = '' AND status LIKE 'ai:%' AND length(status) > 3"
                )
            )
            reply_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(twin_proactive_reply)")).fetchall()}
            if reply_cols:
                conn.execute(
                    text(
                        "UPDATE notification_log "
                        "SET avatar_id = COALESCE(("
                        "  SELECT r.avatar_id FROM twin_proactive_reply r "
                        "  WHERE r.notification_id = notification_log.id AND r.avatar_id != '' "
                        "  ORDER BY r.id ASC LIMIT 1"
                        "), '') "
                        "WHERE avatar_id = ''"
                    )
                )
            if prof_cols:
                conn.execute(
                    text(
                        "UPDATE notification_log "
                        "SET avatar_id = COALESCE(("
                        "  SELECT p.avatar_id FROM twin_profile p "
                        "  WHERE p.user_id = notification_log.user_id AND p.avatar_id != '' LIMIT 1"
                        "), 'a1') "
                        "WHERE avatar_id = ''"
                    )
                )
            conn.execute(text("UPDATE notification_log SET avatar_id = 'a1' WHERE avatar_id = ''"))
        if notif_cols:
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS idx_notif_user_avatar_id "
                    "ON notification_log (user_id, avatar_id, id)"
                )
            )
