"""los 路由层（V0.3）：LOS-01~07 全闭环端点（事件汇聚、学情画像、规则+AI 决策建议与采纳反馈）。"""

from flask import Blueprint, g, request

from app.common.auth import auth_required
from app.common.errors import get_json_object
from app.common.response import success
from app.modules.los import service
from app.modules.los.schemas import (
    LosEventCreateSchema,
    LosSignalEvaluateSchema,
    LosSignalFeedbackSchema,
    LosSignalListQuerySchema,
    LosWeeklyReportQuerySchema,
)

bp = Blueprint("los", __name__, url_prefix="/api/v1/los")


@bp.post("/events")
@auth_required
def ingest_event():
    payload = LosEventCreateSchema().load(get_json_object())
    data, status = service.ingest_event(g.user_id, payload)
    return success(data, status=status)


@bp.get("/profile")
@auth_required
def get_profile():
    return success(service.get_profile(g.user_id))


@bp.post("/profile/rebuild")
@auth_required
def rebuild_profile():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        body = {}
    include_ai = bool(body.get("include_ai", False))
    companion_name = str(body.get("companion_name") or "").strip()[:24]
    return success(service.rebuild_profile(g.user_id, include_ai=include_ai, companion_name=companion_name))


@bp.get("/signals")
@auth_required
def list_signals():
    query = LosSignalListQuerySchema().load(request.args)
    return success(service.list_signals(g.user_id, query, client_tz=getattr(g, "client_tz", None)))


@bp.post("/signals/evaluate")
@auth_required
def evaluate_signals():
    payload = LosSignalEvaluateSchema().load(get_json_object(allow_empty=True))
    return success(service.evaluate_signals(g.user_id, payload, client_tz=getattr(g, "client_tz", None)))


@bp.post("/signals/<int:signal_id>/feedback")
@auth_required
def submit_signal_feedback(signal_id: int):
    payload = LosSignalFeedbackSchema().load(get_json_object())
    return success(
        service.submit_signal_feedback(
            g.user_id,
            signal_id,
            payload,
            client_tz=getattr(g, "client_tz", None),
        )
    )


@bp.get("/weekly-report")
@auth_required
def get_weekly_report():
    query = LosWeeklyReportQuerySchema().load(request.args)
    return success(
        service.get_weekly_report(
            g.user_id,
            week_offset=query["week_offset"],
            include_ai=query["include_ai"],
            companion_name=query["companion_name"],
            companion_style=query["companion_style"],
            client_tz=getattr(g, "client_tz", None),
        )
    )
