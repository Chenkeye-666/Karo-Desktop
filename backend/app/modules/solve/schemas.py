"""solve 请求 Schema 声明：JSON 端点走 get_json_object，multipart 端点走 request.form + request.files。
列表筛选项空白串归一为 None（不筛）。
"""

from marshmallow import EXCLUDE, Schema, ValidationError, fields, pre_load, validate, validates_schema

# 与 service.MAX_INT64 同值：避免 schemas 反向 import service 造成循环依赖
MAX_INT64 = (1 << 63) - 1


class BaseSchema(Schema):
    class Meta:
        unknown = EXCLUDE


class OcrSchema(BaseSchema):
    """POST /solve/ocr（SLV-01）：图片走 request.files["file"]，表单只校验可选科目。"""
    subject_tag = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=32))

class SolveCreateSchema(BaseSchema):
    """POST /solve/sessions（SLV-03）：提交题目求解。"""
    source = fields.String(required=True, validate=validate.OneOf(["photo", "manual"]))
    subject_tag = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=32))
    question_text = fields.String(required=True, validate=validate.Length(min=1, max=2000))
    image_url = fields.String(validate=validate.Length(max=255))

    @pre_load
    def _strip_question_text(self, data, **kwargs):
        if isinstance(data, dict) and isinstance(data.get("question_text"), str):
            data["question_text"] = data["question_text"].strip()
        return data

class SolveDetailQuerySchema(BaseSchema):
    """GET /solve/sessions/{id}（SLV-03）：无入参。"""

class SessionListSchema(BaseSchema):
    """GET /solve/sessions（SLV-06）：科目 + 分页。"""
    subject_tag = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=32))
    page = fields.Integer(load_default=1, validate=validate.Range(min=1, max=10_000))
    page_size = fields.Integer(load_default=20, validate=validate.Range(min=1, max=50))

    @pre_load
    def clean_empty(self, data, **kwargs):
        if hasattr(data, "to_dict"):
            data = data.to_dict()
        elif isinstance(data, dict):
            data = dict(data)
        else:
            return data
        val = data.get("subject_tag")
        if isinstance(val, str):
            val = val.strip()
            data["subject_tag"] = val or None
        return data

class WrongCreateSchema(BaseSchema):
    """POST /solve/wrongs（SLV-04）：session_id 必填，错因可选。"""
    session_id = fields.Integer(required=True, validate=validate.Range(min=1, max=MAX_INT64))
    wrong_reason = fields.String(validate=validate.Length(max=500))

class WrongListSchema(BaseSchema):
    """GET /solve/wrongs（SLV-05）：科目/复习状态筛选（空串不筛）。"""
    subject_tag = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=32))
    review_status = fields.String(load_default=None, allow_none=True, validate=validate.OneOf(["new", "reviewed", "mastered"]))

    @pre_load
    def clean_empty_filters(self, data, **kwargs):
        if hasattr(data, "to_dict"):
            data = data.to_dict()
        elif isinstance(data, dict):
            data = dict(data)
        else:
            return data
        for key in ("subject_tag", "review_status"):
            val = data.get(key)
            if isinstance(val, str):
                val = val.strip()
                data[key] = val if val else None
            elif val is None:
                data[key] = None
        return data

class WrongUpdateSchema(BaseSchema):
    """PATCH /solve/wrongs/{id}（SLV-05）：错因/复习状态可选。"""
    wrong_reason = fields.String(validate=validate.Length(max=500))
    review_status = fields.String(validate=validate.OneOf(["new", "reviewed", "mastered"]))

    @validates_schema
    def validate_not_empty(self, data, **kwargs):
        if data.get("wrong_reason") is None and data.get("review_status") is None:
            raise ValidationError("至少传入一项待更新字段", "wrong_reason")

class WrongDeleteQuerySchema(BaseSchema):
    """DELETE /solve/wrongs/{id}（SLV-05）：无入参（二次确认由前端做）。"""

class HintSchema(BaseSchema):
    """POST /solve/hints（SLV-07）：苏格拉底引导式分步提示（支持传 session_id 或直接传 question_text）。"""
    session_id = fields.Integer(load_default=None, allow_none=True, validate=validate.Range(min=1, max=MAX_INT64))
    question_text = fields.String(load_default=None, allow_none=True, validate=validate.Length(min=1, max=2000))
    subject_tag = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=32))
    step = fields.Integer(load_default=1, validate=validate.Range(min=1, max=3))
    stuck_point = fields.String(load_default="", allow_none=True, validate=validate.Length(max=300))
    companion_name = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=24))
    companion_style = fields.String(load_default=None, allow_none=True, validate=validate.Length(max=200))

    @pre_load
    def strip_inputs(self, data, **kwargs):
        if isinstance(data, dict):
            data = dict(data)
            for key in ("question_text", "stuck_point", "companion_name", "companion_style"):
                if isinstance(data.get(key), str):
                    val = data[key].strip()
                    data[key] = val if val else ("" if key == "stuck_point" else None)
        return data

    @validates_schema
    def require_session_or_question(self, data, **kwargs):
        if not data.get("session_id") and not data.get("question_text"):
            raise ValidationError("session_id 或 question_text 至少提供一项", "question_text")


class VariantSchema(BaseSchema):
    """POST /solve/variants（SLV-08）：基于错题生成同考点变式验收题。"""
    wrong_id = fields.Integer(required=True, validate=validate.Range(min=1, max=MAX_INT64))
    count = fields.Integer(load_default=2, validate=validate.Range(min=1, max=5))
