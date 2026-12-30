"""twin 数据模型：严格对齐 server/schema.sql（MySQL 8 / SQLite 双兼容）。"""

from datetime import datetime, timezone

from sqlalchemy.dialects import mysql

from app.common.response import iso_utc
from app.extensions import db

BIGINT_ID = mysql.BIGINT(unsigned=True).with_variant(db.Integer, "sqlite")


def utcnow_naive():
    """返回 UTC naive datetime，对应 schema.sql 的 DATETIME(3) 约定。"""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class TwinProfile(db.Model):
    __tablename__ = "twin_profile"
    __table_args__ = (db.UniqueConstraint("user_id", name="uk_twin_user"),)

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    avatar_id = db.Column(db.String(32), nullable=False, default="a1")
    personality = db.Column(db.JSON, nullable=True)
    catchphrases = db.Column(db.JSON, nullable=True)
    weakness = db.Column(db.JSON, nullable=True)
    emotion = db.Column(db.String(16), nullable=False, default="calm")
    intimacy = db.Column(db.Integer, nullable=False, default=0)
    mood_today = db.Column(db.String(16), nullable=False, default="")
    last_daily_login_date = db.Column(db.String(10), nullable=False, default="")
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive, onupdate=utcnow_naive)


class TwinBond(db.Model):
    __tablename__ = "twin_bond"
    __table_args__ = (
        db.UniqueConstraint("user_id", "avatar_id", name="uk_twin_bond_user_avatar"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    avatar_id = db.Column(db.String(32), nullable=False, default="a1")
    intimacy = db.Column(db.Integer, nullable=False, default=0)
    last_daily_login_date = db.Column(db.String(10), nullable=False, default="")
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive, onupdate=utcnow_naive)


class TwinMessage(db.Model):
    __tablename__ = "twin_message"
    __table_args__ = (
        db.Index("idx_msg_user_time", "user_id", "created_at"),
        db.Index("idx_msg_user_id", "user_id", "id"),
        db.Index("idx_msg_user_avatar_id", "user_id", "avatar_id", "id"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    avatar_id = db.Column(db.String(32), nullable=False, default="a1")
    role = db.Column(db.String(16), nullable=False)
    content = db.Column(db.Text, nullable=False)
    emotion = db.Column(db.String(16), nullable=False, default="")
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)

    def to_dict(self):
        return {
            "id": self.id,
            "avatar_id": self.avatar_id,
            "role": self.role,
            "content": self.content,
            "created_at": iso_utc(self.created_at),
        }


class TwinMemory(db.Model):
    __tablename__ = "twin_memory"
    __table_args__ = (
        db.UniqueConstraint("user_id", "content_hash", name="uk_memory_user_hash"),
        db.Index("idx_memory_user_time", "user_id", "created_at"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    memory_type = db.Column(db.String(16), nullable=False, default="fact")
    content = db.Column(db.String(500), nullable=False)
    content_hash = db.Column(db.String(64), nullable=False)
    source_message_id = db.Column(BIGINT_ID, nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive, onupdate=utcnow_naive)

    def to_dict(self, *, score=None):
        data = {
            "id": self.id,
            "memory_type": self.memory_type,
            "content": self.content,
            "source_message_id": self.source_message_id,
            "created_at": iso_utc(self.created_at),
            "updated_at": iso_utc(self.updated_at),
        }
        if score is not None:
            data["score"] = round(float(score), 4)
        return data


class NotificationLog(db.Model):
    __tablename__ = "notification_log"
    __table_args__ = (
        db.Index("idx_notif_user_date", "user_id", "local_date"),
        db.Index("idx_notif_user_scene_time", "user_id", "scene", "created_at"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    scene = db.Column(db.String(32), nullable=False)
    title = db.Column(db.String(64), nullable=False, default="")
    content = db.Column(db.String(500), nullable=False)
    local_date = db.Column(db.String(10), nullable=False)
    status = db.Column(db.String(16), nullable=False, default="delivered")
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)

    def to_dict(self, *, replies=None):
        raw_status = str(self.status or "delivered")
        is_ai = raw_status.startswith("ai:")
        return {
            "id": self.id,
            "scene": self.scene,
            "title": self.title,
            "content": self.content,
            "status": "delivered" if is_ai else raw_status,
            "ai_generated": is_ai,
            "author_avatar_id": raw_status[3:] if is_ai else None,
            "created_at": iso_utc(self.created_at),
            "replies": list(replies) if replies is not None else [],
        }


class TwinProactiveReply(db.Model):
    __tablename__ = "twin_proactive_reply"
    __table_args__ = (
        db.Index("idx_proactive_reply_user_note", "user_id", "notification_id", "id"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    notification_id = db.Column(BIGINT_ID, db.ForeignKey("notification_log.id"), nullable=False)
    avatar_id = db.Column(db.String(32), nullable=False, default="a1")
    role = db.Column(db.String(16), nullable=False)
    content = db.Column(db.String(600), nullable=False)
    ai_generated = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)

    def to_dict(self):
        return {
            "id": self.id,
            "notification_id": self.notification_id,
            "avatar_id": self.avatar_id,
            "role": self.role,
            "content": self.content,
            "ai_generated": bool(self.ai_generated),
            "created_at": iso_utc(self.created_at),
        }
