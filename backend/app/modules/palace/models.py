"""palace 模块 ORM 模型：palace_room、palace_item 与 palace_skin（DDL 以 schema.sql 为准）。"""

from datetime import datetime, timezone

from sqlalchemy import DateTime, TypeDecorator
from sqlalchemy.dialects import mysql

from app.common.response import iso_utc
from app.extensions import db


def _utcnow() -> datetime:
    """返回 UTC timezone-aware 当前时间。"""
    return datetime.now(timezone.utc)


class UTCDateTime(TypeDecorator):
    """UTC 感知 DateTime：SQLite 不存时区，读出时补 UTC 时区。"""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    def process_result_value(self, value, dialect):
        if value is not None and value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value


BIGINT_ID = mysql.BIGINT(unsigned=True).with_variant(db.Integer, "sqlite")

ITEM_TYPES = ("bookshelf", "desk", "box", "frame", "plant", "lamp")
LINK_TYPES = ("file", "note", "wrong")
ROOM_THEMES = ("library", "warm_study", "snow_cabin", "cuphead_parlor")
ROOM_DEFAULT_NAMES = {
    "library": "星夜藏书室",
    "warm_study": "午后宣纸书斋",
    "snow_cabin": "雪夜暖木屋",
    "cuphead_parlor": "茶杯绘本屋",
}
REWARD_SKINS = ("reward_seal", "reward_orrery", "reward_gramophone", "reward_trophy")
DEFAULT_THEME = "library"
DEFAULT_GRID = 10
MAX_ITEMS = 20
MAX_BOOKS_PER_ITEM = 12
MAX_INT64 = (1 << 63) - 1
DEFAULT_ITEMS = (("bookshelf", 0, 0, 0), ("desk", 1, 0, 1))  # (item_type, grid_x, grid_y, z_index)


class PalaceRoom(db.Model):
    """宫殿房间（每位用户每种主题对应一间独立房间，独立网格与家具）。"""

    __tablename__ = "palace_room"
    __table_args__ = (
        db.UniqueConstraint("user_id", "theme", name="uk_room_user_theme"),
        db.Index("idx_room_user", "user_id"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    theme = db.Column(db.String(32), nullable=False, default=DEFAULT_THEME)
    name = db.Column(db.String(64), nullable=False, default="")
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    grid_w = db.Column(db.Integer, nullable=False, default=DEFAULT_GRID)
    grid_h = db.Column(db.Integer, nullable=False, default=DEFAULT_GRID)
    created_at = db.Column(UTCDateTime(), nullable=False, default=_utcnow)
    updated_at = db.Column(UTCDateTime(), nullable=False, default=_utcnow, onupdate=_utcnow)

    @property
    def display_name(self) -> str:
        return (self.name or "").strip() or ROOM_DEFAULT_NAMES.get(self.theme, self.theme)

    def to_dict(self):
        return {
            "id": self.id,
            "theme": self.theme,
            "name": self.display_name,
            "custom_name": self.name or "",
            "default_name": ROOM_DEFAULT_NAMES.get(self.theme, self.theme),
            "is_active": bool(self.is_active),
            "grid_w": self.grid_w,
            "grid_h": self.grid_h,
        }


class PalaceItem(db.Model):
    """宫殿物品。"""

    __tablename__ = "palace_item"
    __table_args__ = (
        db.UniqueConstraint("room_id", "grid_x", "grid_y", name="uk_item_slot"),
        db.Index("idx_item_user", "user_id"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    room_id = db.Column(BIGINT_ID, db.ForeignKey("palace_room.id"), nullable=False)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    item_type = db.Column(db.String(32), nullable=False)
    skin_id = db.Column(db.String(32), nullable=False, default="")
    grid_x = db.Column(db.Integer, nullable=False, default=0)
    grid_y = db.Column(db.Integer, nullable=False, default=0)
    z_index = db.Column(db.Integer, nullable=False, default=0)
    link_type = db.Column(db.String(16), nullable=False, default="none")
    link_id = db.Column(BIGINT_ID, nullable=True)
    name = db.Column(db.String(64), nullable=False, default="")
    is_reward = db.Column(db.Boolean, nullable=False, default=False)
    review_count = db.Column(db.Integer, nullable=False, default=0)
    last_review_at = db.Column(UTCDateTime(), nullable=True)
    version = db.Column(db.Integer, nullable=False, default=1)
    created_at = db.Column(UTCDateTime(), nullable=False, default=_utcnow)
    updated_at = db.Column(UTCDateTime(), nullable=False, default=_utcnow, onupdate=_utcnow)

    def to_dict(self, *, books=None):
        data = {
            "id": self.id,
            "room_id": self.room_id,
            "item_type": self.item_type,
            "skin_id": self.skin_id,
            "grid_x": self.grid_x,
            "grid_y": self.grid_y,
            "z_index": self.z_index,
            "link_type": self.link_type,
            "link_id": self.link_id,
            "name": self.name,
            "is_reward": self.is_reward,
            "review_count": self.review_count,
            "last_review_at": iso_utc(self.last_review_at),
        }
        if books is not None:
            data["books"] = [b.to_dict() for b in books]
        return data


class PalaceShelfBook(db.Model):
    """柜内真实藏书条目（一个书架/箱子可收纳最多 12 本笔记/资料/错题）。"""

    __tablename__ = "palace_shelf_book"
    __table_args__ = (
        db.UniqueConstraint("item_id", "link_type", "link_id", name="uk_shelf_item_link"),
        db.Index("idx_shelf_user_item", "user_id", "item_id", "slot_index"),
    )

    id = db.Column(BIGINT_ID, primary_key=True, autoincrement=True)
    user_id = db.Column(BIGINT_ID, db.ForeignKey("user_account.id"), nullable=False)
    item_id = db.Column(BIGINT_ID, db.ForeignKey("palace_item.id", ondelete="CASCADE"), nullable=False)
    link_type = db.Column(db.String(16), nullable=False)
    link_id = db.Column(BIGINT_ID, nullable=False)
    slot_index = db.Column(db.Integer, nullable=False, default=0)
    spine_color = db.Column(db.String(16), nullable=False, default="")
    title = db.Column(db.String(128), nullable=False, default="")
    created_at = db.Column(UTCDateTime(), nullable=False, default=_utcnow)

    def to_dict(self):
        return {
            "id": self.id,
            "item_id": self.item_id,
            "link_type": self.link_type,
            "link_id": self.link_id,
            "slot_index": self.slot_index,
            "spine_color": self.spine_color,
            "title": self.title,
            "created_at": iso_utc(self.created_at),
        }


class PalaceSkin(db.Model):
    """物品皮肤字典（全局字典表，无 user_id；4 列闭环，DDL 以 schema.sql 为准）。

    主键为 skin_id（VARCHAR(32)），非自增整型，故不使用 BIGINT_ID。
    """

    __tablename__ = "palace_skin"

    skin_id = db.Column(db.String(32), primary_key=True)
    item_type = db.Column(db.String(32), nullable=False)
    image_url = db.Column(db.String(255), nullable=False, default="")
    unlock_condition = db.Column(db.String(128), nullable=False, default="")
