"""twin 请求 Schema 声明（团队实现端点时在 routes 中 Schema().load() 使用）。"""

from marshmallow import EXCLUDE, Schema, fields, pre_load, validate

MAX_INT64 = (1 << 63) - 1
AVATAR_ID_REGEX = r"^(a1|a2|a3|a4|custom|oc_[a-z0-9]{1,20})$"


class BaseSchema(Schema):
    class Meta:
        unknown = EXCLUDE


class TwinConfigSchema(BaseSchema):
    """POST /twin/config（TWN-02）：avatar_id 必填，支持内置 a1-a4、custom 及多自定义角色 oc_<id>。"""

    avatar_id = fields.String(
        required=True,
        validate=validate.Regexp(AVATAR_ID_REGEX),
    )


class TwinProfileQuerySchema(BaseSchema):
    """GET /twin/profile（TWN-07）：无入参。"""


class MessageListQuerySchema(BaseSchema):
    """GET /twin/messages（TWN-08）：before_id/limit/avatar_id 可选。"""

    before_id = fields.Integer(validate=validate.Range(min=1, max=MAX_INT64))
    limit = fields.Integer(load_default=20, validate=validate.Range(min=1, max=50))
    avatar_id = fields.String(load_default=None, allow_none=True, validate=validate.Regexp(AVATAR_ID_REGEX))


class MessageClearQuerySchema(BaseSchema):
    """DELETE /twin/messages（TWN-08）：清空指定学伴（默认当前选中角色）的对话记录。"""

    avatar_id = fields.String(load_default=None, allow_none=True, validate=validate.Regexp(AVATAR_ID_REGEX))


class CustomPersonaSchema(BaseSchema):
    """自定义二次元 OC 人设（仅当 avatar_id='custom' 时使用）。"""

    name = fields.String(load_default="星野 绘里", validate=validate.Length(min=1, max=24))
    title = fields.String(load_default="专属伴学伙伴", validate=validate.Length(max=32))
    style = fields.String(load_default="温柔敏锐、陪你专注学习", validate=validate.Length(max=300))
    catchphrase = fields.String(load_default="今天也一起加油吧。", validate=validate.Length(max=120))


class TwinMessageSchema(BaseSchema):
    """POST /twin/messages（TWN-03）：content 去除首尾空白后必填 1-500 字。"""

    content = fields.String(required=True, validate=validate.Length(min=1, max=500))
    avatar_id = fields.String(load_default=None, allow_none=True, validate=validate.Regexp(AVATAR_ID_REGEX))
    user_call_name = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=24))
    quick_scene = fields.String(
        load_default=None,
        allow_none=True,
        validate=validate.OneOf(["scold", "comfort", "plan", "quiz", "chat", "tutor"]),
    )
    study_session_id = fields.Integer(
        load_default=None,
        allow_none=True,
        validate=validate.Range(min=1, max=MAX_INT64),
    )
    custom_persona = fields.Nested(CustomPersonaSchema, load_default=None, allow_none=True)

    @pre_load
    def strip_content(self, data, **kwargs):
        if isinstance(data, dict):
            data = dict(data)
            if isinstance(data.get("content"), str):
                data["content"] = data["content"].strip()
            if isinstance(data.get("user_call_name"), str):
                val = data["user_call_name"].strip()
                data["user_call_name"] = val or None
        return data


class MemorySearchSchema(BaseSchema):
    """POST /twin/memory/search（TWN-04）：query 去首尾空白必填 1-100 字，top_k 1-10 默认 5。"""

    query = fields.String(required=True, validate=validate.Length(min=1, max=100))
    top_k = fields.Integer(load_default=5, strict=True, validate=validate.Range(min=1, max=10))

    @pre_load
    def strip_query(self, data, **kwargs):
        if isinstance(data, dict) and isinstance(data.get("query"), str):
            data = dict(data)
            data["query"] = data["query"].strip()
        return data


class ProactiveQuerySchema(BaseSchema):
    """GET /twin/proactive（TWN-06）：按角色隔离查询小纸条，可选传入称呼与自定义人设。"""

    avatar_id = fields.String(load_default=None, allow_none=True, validate=validate.Regexp(AVATAR_ID_REGEX))
    call_name = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=24))
    companion_name = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=24))
    companion_style = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=240))

    @pre_load
    def strip_optional_hints(self, data, **kwargs):
        if hasattr(data, "to_dict"):
            data = data.to_dict()
        elif isinstance(data, dict):
            data = dict(data)
        else:
            return data
        for key in ("avatar_id", "call_name", "companion_name", "companion_style"):
            raw = data.get(key)
            if isinstance(raw, str):
                val = raw.strip()
                data[key] = val or None
        return data


class ProactiveReplySchema(BaseSchema):
    """POST /twin/proactive/{id}/reply（TWN-09）：在小纸条背面写回信并获取学伴回笺。"""

    content = fields.String(required=True, validate=validate.Length(min=1, max=300))
    avatar_id = fields.String(load_default=None, allow_none=True, validate=validate.Regexp(AVATAR_ID_REGEX))
    call_name = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=24))
    companion_name = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=24))
    companion_style = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=240))
    sync_to_chat = fields.Boolean(load_default=True)

    @pre_load
    def strip_fields(self, data, **kwargs):
        if isinstance(data, dict):
            data = dict(data)
            if isinstance(data.get("content"), str):
                data["content"] = data["content"].strip()
            for key in ("call_name", "companion_name", "companion_style"):
                raw = data.get(key)
                if isinstance(raw, str):
                    val = raw.strip()
                    data[key] = val or None
        return data


class IntimacySchema(BaseSchema):
    """POST /twin/intimacy（TWN-07）：event_type 必填，avatar_id 可选（默认当前选中角色）。"""

    event_type = fields.String(
        required=True,
        validate=validate.OneOf(["chat", "proactive_click", "daily_login", "focus_complete"]),
    )
    avatar_id = fields.String(load_default=None, allow_none=True, validate=validate.Regexp(AVATAR_ID_REGEX))


class MoodQuerySchema(BaseSchema):
    """GET /twin/mood（TWN-05）：无入参。"""


class MoodResetSchema(BaseSchema):
    """POST /twin/mood/reset（TWN-05）：重置当前心境，默认恢复 calm（平稳）。"""

    emotion = fields.String(
        load_default="calm",
        validate=validate.OneOf(["calm", "happy", "anxious", "crushed"]),
    )


class MemoryListQuerySchema(BaseSchema):
    """GET /twin/memories（TWN-04，V0.3 骨架）：本人长期记忆管理列表分页与类型筛选。"""

    memory_type = fields.String(
        load_default=None,
        allow_none=True,
        validate=validate.OneOf(["weakness", "goal", "habit", "emotion", "fact"]),
    )
    page = fields.Integer(load_default=1, validate=validate.Range(min=1, max=10_000))
    page_size = fields.Integer(load_default=20, validate=validate.Range(min=1, max=50))

    @pre_load
    def clean_filters(self, data, **kwargs):
        if hasattr(data, "to_dict"):
            data = data.to_dict()
        elif isinstance(data, dict):
            data = dict(data)
        else:
            return data
        raw = data.get("memory_type")
        if isinstance(raw, str):
            val = raw.strip().lower()
            data["memory_type"] = val or None
        return data


class StudySessionStepSchema(BaseSchema):
    """单个带学复习节点。"""

    id = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=24))
    title = fields.String(required=True, validate=validate.Length(min=1, max=80))
    status = fields.String(
        load_default="pending",
        validate=validate.OneOf(["pending", "in_progress", "done", "review"]),
    )
    chunk_start = fields.Integer(load_default=None, allow_none=True, validate=validate.Range(min=0, max=100_000))
    chunk_end = fields.Integer(load_default=None, allow_none=True, validate=validate.Range(min=0, max=100_000))
    note = fields.String(load_default="", allow_none=True, validate=validate.Length(max=160))


class StudySessionCreateSchema(BaseSchema):
    """POST /twin/study-sessions：创建或按资料一键拆章启动交互式带学计划。"""

    title = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=120))
    subject_tag = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=32))
    avatar_id = fields.String(load_default=None, allow_none=True, validate=validate.Regexp(AVATAR_ID_REGEX))
    source_file_id = fields.Integer(
        load_default=None,
        allow_none=True,
        validate=validate.Range(min=1, max=MAX_INT64),
    )
    steps = fields.List(fields.Raw(), load_default=None, allow_none=True, validate=validate.Length(max=20))

    @pre_load
    def strip_fields(self, data, **kwargs):
        if isinstance(data, dict):
            data = dict(data)
            for key in ("title", "subject_tag"):
                if isinstance(data.get(key), str):
                    val = data[key].strip()
                    data[key] = val or None
        return data


class StudySessionUpdateSchema(BaseSchema):
    """PATCH /twin/study-sessions/{id}：更新知识点进度、断点或归档/重启计划。"""

    title = fields.String(load_default=None, allow_none=True, validate=validate.Length(min=1, max=120))
    subject_tag = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=32))
    steps = fields.List(fields.Raw(), load_default=None, allow_none=True, validate=validate.Length(max=20))
    current_step_index = fields.Integer(load_default=None, allow_none=True, validate=validate.Range(min=0, max=20))
    next_chunk_offset = fields.Integer(load_default=None, allow_none=True, validate=validate.Range(min=0, max=100_000))
    status = fields.String(
        load_default=None,
        allow_none=True,
        validate=validate.OneOf(["active", "completed", "archived"]),
    )
    step_index = fields.Integer(load_default=None, allow_none=True, validate=validate.Range(min=0, max=20))
    step_status = fields.String(
        load_default=None,
        allow_none=True,
        validate=validate.OneOf(["pending", "in_progress", "done", "review"]),
    )
    step_note = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=160))
