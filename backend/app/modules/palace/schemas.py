"""palace 请求 Schema 声明。"""

from marshmallow import EXCLUDE, Schema, ValidationError, fields, pre_load, validate, validates_schema

from app.modules.palace.models import ITEM_TYPES, LINK_TYPES, ROOM_THEMES

MAX_INT64 = (1 << 63) - 1


class BaseSchema(Schema):
    class Meta:
        unknown = EXCLUDE


class ItemCreateSchema(BaseSchema):
    """POST /palace/items（PLS-02）：摆放物品。"""

    item_type = fields.String(required=True, validate=validate.OneOf(ITEM_TYPES))
    skin_id = fields.String(load_default="", validate=validate.Length(max=32))
    grid_x = fields.Integer(required=True, validate=validate.Range(min=0, max=999))
    grid_y = fields.Integer(required=True, validate=validate.Range(min=0, max=999))
    z_index = fields.Integer(load_default=0, validate=validate.Range(min=0, max=999))
    name = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=64))

    @pre_load
    def strip_name(self, data, **kwargs):
        if hasattr(data, "to_dict"):
            data = data.to_dict()
        elif isinstance(data, dict):
            data = dict(data)
        else:
            return data
        name = data.get("name")
        if isinstance(name, str):
            name = name.strip()
            data["name"] = name if name else None
        return data


class ItemUpdateSchema(BaseSchema):
    """PATCH /palace/items/{id}（PLS-05）：移动 / 重命名 / 切换皮肤状态（如台灯开关 lit/off）。"""

    name = fields.String(load_default=None, allow_none=True, validate=validate.Length(min=1, max=64))
    grid_x = fields.Integer(load_default=None, allow_none=True, validate=validate.Range(min=0, max=999))
    grid_y = fields.Integer(load_default=None, allow_none=True, validate=validate.Range(min=0, max=999))
    skin_id = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=32))

    @pre_load
    def strip_name(self, data, **kwargs):
        if hasattr(data, "to_dict"):
            data = data.to_dict()
        elif isinstance(data, dict):
            data = dict(data)
        else:
            return data
        if isinstance(data.get("name"), str):
            data["name"] = data["name"].strip()
        if isinstance(data.get("skin_id"), str):
            data["skin_id"] = data["skin_id"].strip()
        return data

    @validates_schema
    def validate_update(self, data, **kwargs):
        has_x = data.get("grid_x") is not None
        has_y = data.get("grid_y") is not None
        has_name = data.get("name") is not None
        has_skin = data.get("skin_id") is not None
        if has_x != has_y:
            raise ValidationError("grid_x 与 grid_y 必须成对传入", "grid_x")
        if not has_name and not has_skin and not (has_x and has_y):
            raise ValidationError("至少传入 name、skin_id 或成对的 grid_x/grid_y", "name")
        if has_name and not data["name"].strip():
            raise ValidationError("name 不能为空", "name")


class ItemLinkSchema(BaseSchema):
    """POST /palace/items/{id}/link（PLS-03）：链接文件/笔记/错题。"""

    link_type = fields.String(required=True, validate=validate.OneOf(LINK_TYPES))
    link_id = fields.Integer(required=True, validate=validate.Range(min=1, max=MAX_INT64))


class ShelfBookCreateSchema(BaseSchema):
    """POST /palace/items/{id}/books（PLS-08）：向书架/家具放进一本真实知识书。"""

    link_type = fields.String(required=True, validate=validate.OneOf(LINK_TYPES))
    link_id = fields.Integer(required=True, validate=validate.Range(min=1, max=MAX_INT64))
    spine_color = fields.String(load_default="", allow_none=True, validate=validate.Length(max=16))


class RoomThemeUpdateSchema(BaseSchema):
    """PATCH /palace/room（PLS-07）：切换记忆宫殿 2.5D 房间主题。"""

    theme = fields.String(required=True, validate=validate.OneOf(ROOM_THEMES))
