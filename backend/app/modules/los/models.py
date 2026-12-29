"""los 数据模型：严格对齐 server/schema.sql（MySQL 8 / SQLite 双兼容）。"""

from datetime import datetime, timezone

from sqlalchemy.dialects import mysql

from app.common.response import iso_utc
from app.extensions import db

BIGINT_ID = mysql.BIGINT(unsigned=True).with_variant(db.Integer, "sqlite")


def utcnow_naive():
    """返回 UTC naive datetime，对应 schema.sql 的 DATETIME(3) 约定。"""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class LosEvent(db.Model):
    """LOS-01：轻量同库学习事件日志，按 (user_id, event_name, event_id) 唯一幂等去重。"""

    __tablename__ = "los_event"
    __table_args__ = (
        db.UniqueConstraint("user_id", "event_name", "event_id", name="uk_los_event_dedup"),
        db.Index("idx_los_event_user_time", "user_id", "occurred_at"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    event_name = db.Column(db.String(64), nullable=False)
    event_id = db.Column(db.String(64), nullable=False)
    source_module = db.Column(db.String(16), nullable=False)
    schema_version = db.Column(db.String(16), nullable=False, default="v1")
    payload = db.Column(db.JSON, nullable=True)
    occurred_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)

    def to_dict(self):
        return {
            "id": self.id,
            "event_name": self.event_name,
            "event_id": self.event_id,
            "source_module": self.source_module,
            "schema_version": self.schema_version,
            "payload": dict(self.payload or {}) if isinstance(self.payload, dict) else {},
            "occurred_at": iso_utc(self.occurred_at),
            "created_at": iso_utc(self.created_at),
        }


class LosProfile(db.Model):
    """LOS-02：统一学情画像投影（只读聚合各维度，支持基于 los_event 全量重放重建，严禁反向写业务表）。"""

    __tablename__ = "los_profile"
    __table_args__ = (db.UniqueConstraint("user_id", name="uk_los_profile_user"),)

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    focus_summary = db.Column(db.JSON, nullable=True)
    weakness_summary = db.Column(db.JSON, nullable=True)
    emotion_summary = db.Column(db.JSON, nullable=True)
    review_summary = db.Column(db.JSON, nullable=True)
    last_event_id = db.Column(BIGINT_ID, nullable=True)
    rebuilt_at = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive, onupdate=utcnow_naive)

    def to_dict(self):
        return {
            "focus_summary": dict(self.focus_summary) if isinstance(self.focus_summary, dict) else {"status": "unknown"},
            "weakness_summary": dict(self.weakness_summary) if isinstance(self.weakness_summary, dict) else {"status": "unknown"},
            "emotion_summary": dict(self.emotion_summary) if isinstance(self.emotion_summary, dict) else {"status": "unknown"},
            "review_summary": dict(self.review_summary) if isinstance(self.review_summary, dict) else {"status": "unknown"},
            "last_event_id": self.last_event_id,
            "rebuilt_at": iso_utc(self.rebuilt_at),
            "updated_at": iso_utc(self.updated_at),
        }


class LosSignal(db.Model):
    """LOS-03/04/05/07：总智能体学习建议与跨模块调度信号（含冷却与护栏状态）。"""

    __tablename__ = "los_signal"
    __table_args__ = (
        db.Index("idx_los_signal_user_status", "user_id", "status", "priority"),
        db.Index("idx_los_signal_user_rule", "user_id", "rule_code", "created_at"),
        db.Index("idx_los_signal_user_date", "user_id", "local_date"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    rule_code = db.Column(db.String(48), nullable=False)
    target_module = db.Column(db.String(16), nullable=False)
    priority = db.Column(db.Integer, nullable=False, default=50)
    title = db.Column(db.String(64), nullable=False)
    reason = db.Column(db.String(255), nullable=False, default="")
    action_label = db.Column(db.String(32), nullable=False, default="")
    action_payload = db.Column(db.JSON, nullable=True)
    status = db.Column(db.String(16), nullable=False, default="pending")
    ai_enhanced = db.Column(db.Boolean, nullable=False, default=False)
    local_date = db.Column(db.String(10), nullable=False, default="")
    cooldown_until = db.Column(db.DateTime, nullable=True)
    expires_at = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive, onupdate=utcnow_naive)

    def to_dict(self):
        return {
            "id": self.id,
            "rule_code": self.rule_code,
            "target_module": self.target_module,
            "priority": int(self.priority or 0),
            "title": self.title,
            "reason": self.reason or "",
            "action_label": self.action_label or "",
            "action_payload": dict(self.action_payload or {}) if isinstance(self.action_payload, dict) else {},
            "status": self.status,
            "ai_enhanced": bool(self.ai_enhanced),
            "local_date": self.local_date or "",
            "cooldown_until": iso_utc(self.cooldown_until),
            "expires_at": iso_utc(self.expires_at),
            "created_at": iso_utc(self.created_at),
            "updated_at": iso_utc(self.updated_at),
        }


class LosSignalFeedback(db.Model):
    """LOS-06：用户对学习建议的反馈与采纳率统计日志。"""

    __tablename__ = "los_signal_feedback"
    __table_args__ = (
        db.Index("idx_los_fb_user_time", "user_id", "created_at"),
        db.Index("idx_los_fb_signal", "signal_id"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    signal_id = db.Column(BIGINT_ID, db.ForeignKey("los_signal.id", ondelete="CASCADE"), nullable=False)
    rule_code = db.Column(db.String(48), nullable=False)
    action = db.Column(db.String(16), nullable=False)
    note = db.Column(db.String(200), nullable=False, default="")
    local_date = db.Column(db.String(10), nullable=False, default="")
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)

    def to_dict(self):
        return {
            "id": self.id,
            "signal_id": self.signal_id,
            "rule_code": self.rule_code,
            "action": self.action,
            "note": self.note or "",
            "local_date": self.local_date or "",
            "created_at": iso_utc(self.created_at),
        }
