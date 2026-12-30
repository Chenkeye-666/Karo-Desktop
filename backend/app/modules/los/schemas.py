"""los 请求 Schema 声明：严格校验事件名、来源模块、幂等键、版本与 payload 大小上限。"""

from datetime import datetime, timedelta, timezone
import json
import re

from marshmallow import EXCLUDE, Schema, ValidationError, fields, pre_load, validate, validates_schema

from app.modules.los.engine import LOS_FEEDBACK_ACTIONS, LOS_SIGNAL_MODULES

LOS_SOURCE_MODULES = ("account", "timer", "twin", "brain", "solve", "palace")
EVENT_NAME_RE = re.compile(r"^[a-z][a-z0-9_]{1,20}\.[a-z][a-z0-9_]{1,40}$", re.ASCII)
EVENT_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,64}$", re.ASCII)
SCHEMA_VERSION_RE = re.compile(r"^v[1-9]\d{0,3}$", re.ASCII)
MAX_PAYLOAD_BYTES = 8192
MIN_EVENT_YEAR = 2020
MAX_FUTURE_SKEW_SECONDS = 300


class BaseSchema(Schema):
    class Meta:
        unknown = EXCLUDE


class LosEventCreateSchema(BaseSchema):
    """POST /los/events（LOS-01，V0.3 骨架）：幂等接入学习领域事件。"""

    event_name = fields.String(
        required=True,
        validate=[
            validate.Length(min=3, max=64),
            validate.Regexp(EVENT_NAME_RE, error="event_name 须为 <module>.<action> 小写点分格式"),
        ],
    )
    event_id = fields.String(
        required=True,
        validate=[
            validate.Length(min=1, max=64),
            validate.Regexp(EVENT_ID_RE, error="event_id 仅允许 1-64 位字母数字及 . _ : -"),
        ],
    )
    source_module = fields.String(required=True, validate=validate.OneOf(LOS_SOURCE_MODULES))
    schema_version = fields.String(
        load_default="v1",
        validate=validate.Regexp(SCHEMA_VERSION_RE, error="schema_version 须为 v1..v9999 格式"),
    )
    payload = fields.Dict(keys=fields.String(), values=fields.Raw(), load_default=dict)
    occurred_at = fields.DateTime(load_default=None, allow_none=True)

    @pre_load
    def normalize(self, data, **kwargs):
        if isinstance(data, dict):
            data = dict(data)
            for key in ("event_name", "event_id", "source_module", "schema_version"):
                if isinstance(data.get(key), str):
                    data[key] = data[key].strip()
            if data.get("payload") is None:
                data["payload"] = {}
            raw_occ = data.get("occurred_at")
            if isinstance(raw_occ, str) and not raw_occ.strip():
                data["occurred_at"] = None
        return data

    @validates_schema
    def validate_event_invariants(self, data, **kwargs):
        ev_name = data.get("event_name") or ""
        src = data.get("source_module") or ""
        if ev_name and src and ev_name.split(".", 1)[0] != src:
            raise ValidationError({"event_name": [f"event_name 前缀必须与 source_module ({src}) 一致"]})
        occ = data.get("occurred_at")
        if occ is not None:
            occ_utc = occ.astimezone(timezone.utc) if occ.tzinfo is not None else occ.replace(tzinfo=timezone.utc)
            now_utc = datetime.now(timezone.utc)
            if occ_utc.year < MIN_EVENT_YEAR or occ_utc > now_utc + timedelta(seconds=MAX_FUTURE_SKEW_SECONDS):
                raise ValidationError({"occurred_at": ["occurred_at 超出允许时间范围（不可早于 2020 年或明显超前当前时间）"]})
        payload = data.get("payload") or {}
        try:
            encoded = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
        except (TypeError, ValueError):
            raise ValidationError({"payload": ["payload 必须为不含 NaN/Infinity 的标准 JSON 对象"]}) from None
        if len(encoded) > MAX_PAYLOAD_BYTES:
            raise ValidationError({"payload": [f"payload 序列化体积不能超过 {MAX_PAYLOAD_BYTES} 字节"]})


class LosSignalListQuerySchema(BaseSchema):
    """GET /los/signals（LOS-05）：按目标模块与上限拉取当前有效学习建议。"""

    target_module = fields.String(
        load_default=None,
        allow_none=True,
        validate=validate.OneOf(LOS_SIGNAL_MODULES),
    )
    limit = fields.Integer(load_default=5, validate=validate.Range(min=1, max=20))

    @pre_load
    def normalize(self, data, **kwargs):
        if hasattr(data, "to_dict"):
            data = data.to_dict()
        elif isinstance(data, dict):
            data = dict(data)
        else:
            return data
        raw_mod = data.get("target_module")
        if isinstance(raw_mod, str):
            cleaned = raw_mod.strip().lower()
            data["target_module"] = cleaned or None
        raw_limit = data.get("limit")
        if isinstance(raw_limit, str) and not raw_limit.strip():
            data.pop("limit", None)
        return data


class LosSignalEvaluateSchema(BaseSchema):
    """POST /los/signals/evaluate（LOS-03/04/07）：运行规则引擎、AI 增强与护栏评估。"""

    use_ai = fields.Boolean(load_default=True)
    max_signals = fields.Integer(load_default=5, validate=validate.Range(min=1, max=8))
    companion_name = fields.String(load_default="", validate=validate.Length(max=24))
    companion_style = fields.String(load_default="", validate=validate.Length(max=160))

    @pre_load
    def normalize(self, data, **kwargs):
        if not isinstance(data, dict):
            return data
        data = dict(data)
        if "max_signals" in data and isinstance(data["max_signals"], bool):
            raise ValidationError({"max_signals": ["max_signals 必须为 1–8 的整数"]})
        if "use_ai" in data and not isinstance(data["use_ai"], bool):
            if data["use_ai"] is None:
                data["use_ai"] = True
            else:
                raise ValidationError({"use_ai": ["use_ai 必须为布尔值"]})
        for key in ("companion_name", "companion_style"):
            raw = data.get(key)
            if raw is None:
                data[key] = ""
            elif isinstance(raw, str):
                data[key] = raw.strip()
        return data


class LosSignalFeedbackSchema(BaseSchema):
    """POST /los/signals/{id}/feedback（LOS-06）：提交采纳/稍后/忽略反馈并驱动冷却与采纳率统计。"""

    action = fields.String(required=True, validate=validate.OneOf(LOS_FEEDBACK_ACTIONS))
    note = fields.String(load_default="", validate=validate.Length(max=200))
    snooze_minutes = fields.Integer(load_default=120, validate=validate.Range(min=15, max=720))

    @pre_load
    def normalize(self, data, **kwargs):
        if not isinstance(data, dict):
            return data
        data = dict(data)
        if isinstance(data.get("action"), str):
            data["action"] = data["action"].strip().lower()
        if data.get("note") is None:
            data["note"] = ""
        elif isinstance(data.get("note"), str):
            data["note"] = data["note"].strip()
        if "snooze_minutes" in data:
            if data["snooze_minutes"] is None:
                data["snooze_minutes"] = 120
            elif isinstance(data["snooze_minutes"], bool):
                raise ValidationError({"snooze_minutes": ["snooze_minutes 必须为 15–720 的整数"]})
        return data


class LosWeeklyReportQuerySchema(BaseSchema):
    """GET /los/weekly-report（LOS-08）：按客户端时区生成学习周报（专注趋势、薄弱科目、闪卡遗忘曲线与学伴鼓励）。"""

    week_offset = fields.Integer(load_default=0, validate=validate.Range(min=-12, max=0))
    include_ai = fields.Boolean(load_default=False)
    companion_name = fields.String(load_default="", validate=validate.Length(max=24))
    companion_style = fields.String(load_default="", validate=validate.Length(max=160))

    @pre_load
    def normalize(self, data, **kwargs):
        if hasattr(data, "to_dict"):
            data = data.to_dict()
        elif isinstance(data, dict):
            data = dict(data)
        else:
            return data
        raw_offset = data.get("week_offset")
        if isinstance(raw_offset, str):
            raw_offset = raw_offset.strip()
            if not raw_offset:
                data.pop("week_offset", None)
            else:
                data["week_offset"] = raw_offset
        raw_ai = data.get("include_ai")
        if isinstance(raw_ai, str):
            data["include_ai"] = raw_ai.strip().lower() in ("1", "true", "yes", "on")
        for key in ("companion_name", "companion_style"):
            raw = data.get(key)
            if raw is None:
                data[key] = ""
            elif isinstance(raw, str):
                data[key] = raw.strip()
        return data
