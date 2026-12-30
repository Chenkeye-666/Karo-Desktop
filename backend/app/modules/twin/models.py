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
        db.Index("idx_notif_user_avatar_id", "user_id", "avatar_id", "id"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    avatar_id = db.Column(db.String(32), nullable=False, default="a1")
    scene = db.Column(db.String(32), nullable=False)
    title = db.Column(db.String(64), nullable=False, default="")
    content = db.Column(db.String(500), nullable=False)
    local_date = db.Column(db.String(10), nullable=False)
    status = db.Column(db.String(16), nullable=False, default="delivered")
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)

    def to_dict(self, *, replies=None):
        raw_status = str(self.status or "delivered")
        is_ai = raw_status.startswith("ai:")
        owner_avatar = (self.avatar_id or "").strip() or (raw_status[3:] if is_ai else "a1")
        return {
            "id": self.id,
            "avatar_id": owner_avatar,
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


class TwinStudySession(db.Model):
    """持久化交互式带学复习计划：保存知识点清单、当前焦点与资料精读断点（跨天跨 20 轮不丢进度）。"""

    __tablename__ = "twin_study_session"
    __table_args__ = (
        db.Index("idx_study_sess_user_status_time", "user_id", "status", "updated_at"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    avatar_id = db.Column(db.String(32), nullable=False, default="a1")
    title = db.Column(db.String(120), nullable=False)
    subject_tag = db.Column(db.String(32), nullable=False, default="未分类")
    source_file_id = db.Column(BIGINT_ID, nullable=True)
    source_file_title = db.Column(db.String(160), nullable=False, default="")
    next_chunk_offset = db.Column(db.Integer, nullable=False, default=0)
    steps_json = db.Column(db.JSON, nullable=False, default=list)
    current_step_index = db.Column(db.Integer, nullable=False, default=0)
    status = db.Column(db.String(16), nullable=False, default="active")
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow_naive, onupdate=utcnow_naive)

    def to_dict(self):
        from app.modules.twin.tutor import compute_session_progress, normalize_study_steps

        steps = normalize_study_steps(self.steps_json if isinstance(self.steps_json, list) else [])
        prog = compute_session_progress(steps, int(self.current_step_index or 0))
        return {
            "id": self.id,
            "avatar_id": self.avatar_id,
            "title": self.title,
            "subject_tag": self.subject_tag,
            "source_file_id": self.source_file_id,
            "source_file_title": self.source_file_title or "",
            "next_chunk_offset": int(self.next_chunk_offset or 0),
            "steps": steps,
            "current_step_index": prog["current_step_index"],
            "current_step": prog["current_step"],
            "total_steps": prog["total_steps"],
            "done_steps": prog["done_steps"],
            "review_steps": prog["review_steps"],
            "progress_pct": prog["progress_pct"],
            "status": self.status,
            "created_at": iso_utc(self.created_at),
            "updated_at": iso_utc(self.updated_at),
        }
