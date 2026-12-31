"""twin 路由层：全部 10 个端点已落地（含 V0.3 长期记忆检索/管理与情绪感知主动关怀）。"""

from flask import Blueprint, g, request

from app.common.auth import auth_required
from app.common.errors import get_json_object
from app.common.response import success
from app.common.streaming import stream_ndjson
from app.modules.twin import service
from app.modules.twin.schemas import (
    IntimacySchema,
    MemoryListQuerySchema,
    MemorySearchSchema,
    MessageClearQuerySchema,
    MessageListQuerySchema,
    MoodResetSchema,
    ProactiveQuerySchema,
    ProactiveReplySchema,
    StudySessionCreateSchema,
    StudySessionUpdateSchema,
    TwinConfigSchema,
    TwinMessageSchema,
)

bp = Blueprint("twin", __name__, url_prefix="/api/v1/twin")


@bp.post("/config")
@auth_required
def select_avatar():
    payload = TwinConfigSchema().load(get_json_object())
    return success(service.select_avatar(g.user_id, payload))


@bp.get("/profile")
@auth_required
def get_profile():
    return success(service.get_profile(g.user_id))


@bp.get("/messages")
@auth_required
def list_messages():
    params = MessageListQuerySchema().load(request.args)
    return success(service.list_messages(g.user_id, params))


@bp.post("/messages")
@auth_required
def send_message():
    payload = TwinMessageSchema().load(get_json_object())
    events = service.stream_message_events(g.user_id, payload, g.client_tz)
    return stream_ndjson(events)


@bp.delete("/messages")
@auth_required
def clear_messages():
    params = MessageClearQuerySchema().load(request.args)
    return success(service.clear_messages(g.user_id, params))


@bp.delete("/messages/<int:message_id>")
@auth_required
def delete_message(message_id):
    return success(service.delete_message(g.user_id, message_id))


@bp.post("/memory/search")
@auth_required
def search_memory():
    payload = MemorySearchSchema().load(get_json_object())
    return success(service.search_memory(g.user_id, payload))


@bp.get("/proactive")
@auth_required
def list_proactive():
    params = ProactiveQuerySchema().load(request.args)
    return success(
        service.list_proactive(
            g.user_id,
            client_tz=g.client_tz,
            avatar_id=params.get("avatar_id"),
            call_name=params.get("call_name"),
            companion_name=params.get("companion_name"),
            companion_style=params.get("companion_style"),
        )
    )


@bp.post("/proactive/<int:note_id>/reply")
@auth_required
def reply_proactive(note_id):
    payload = ProactiveReplySchema().load(get_json_object())
    return success(service.reply_proactive_note(g.user_id, note_id, payload, client_tz=g.client_tz))


@bp.post("/intimacy")
@auth_required
def add_intimacy():
    payload = IntimacySchema().load(get_json_object())
    return success(service.add_intimacy(g.user_id, payload, client_tz=g.client_tz))


@bp.get("/mood")
@auth_required
def get_mood():
    return success(service.get_mood(g.user_id, client_tz=g.client_tz))


@bp.post("/mood/reset")
@auth_required
def reset_mood():
    payload = MoodResetSchema().load(get_json_object(allow_empty=True))
    return success(service.reset_mood(g.user_id, payload))


@bp.get("/memories")
@auth_required
def list_memories():
    params = MemoryListQuerySchema().load(request.args)
    return success(service.list_memories(g.user_id, params))


@bp.delete("/memories/<int:memory_id>")
@auth_required
def delete_memory(memory_id):
    return success(service.delete_memory(g.user_id, memory_id))


@bp.get("/study-sessions")
@auth_required
def list_study_sessions():
    return success(service.list_study_sessions(g.user_id))


@bp.post("/study-sessions")
@auth_required
def create_study_session():
    payload = StudySessionCreateSchema().load(get_json_object())
    return success(service.create_study_session(g.user_id, payload), 201)


@bp.patch("/study-sessions/<int:session_id>")
@auth_required
def update_study_session(session_id):
    payload = StudySessionUpdateSchema().load(get_json_object())
    return success(service.update_study_session(g.user_id, session_id, payload))


@bp.delete("/study-sessions/<int:session_id>")
@auth_required
def delete_study_session(session_id):
    return success(service.delete_study_session(g.user_id, session_id))
