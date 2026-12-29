"""los 服务层（V0.3）：提供 LOS-01 幂等事件接入/非阻断内部钩子、历史业务数据回填与 LOS-02 统一学情画像及 AI 心境点评。"""

from datetime import timezone
import logging
import re

from flask import current_app, has_app_context
from sqlalchemy.exc import IntegrityError

from app.common import ai_client
from app.common.errors import ApiError
from app.common.response import iso_utc
from app.extensions import db
from app.modules.account import service as account_service
from app.modules.los import projector, repository
from app.modules.los.models import utcnow_naive

logger = logging.getLogger(__name__)

EMOTION_LABELS: dict[str, str] = {
    "calm": "平静平稳",
    "happy": "状态积极",
    "anxious": "略感焦虑",
    "crushed": "有些疲惫",
}

_AI_MOOD_LABEL_RE = re.compile(r"【心境标签】\s*([^\n【]+)")
_AI_EMOTION_CODE_RE = re.compile(r"【情绪基调】\s*([^\n【]+)")
_AI_COMMENT_RE = re.compile(r"【状态点评】\s*(.+)", re.DOTALL)


def _normalize_utc_naive(dt):
    if dt is None:
        base = utcnow_naive()
    elif dt.tzinfo is not None:
        base = dt.astimezone(timezone.utc).replace(tzinfo=None)
    else:
        base = dt
    return base.replace(microsecond=(base.microsecond // 1000) * 1000)


def _empty_profile_dict() -> dict:
    return {
        "focus_summary": {"status": "unknown"},
        "weakness_summary": {"status": "unknown"},
        "emotion_summary": {"status": "unknown"},
        "review_summary": {"status": "unknown"},
        "last_event_id": None,
        "rebuilt_at": None,
        "updated_at": None,
    }


def _is_real_llm_configured() -> bool:
    if not has_app_context():
        return False
    return bool(str(current_app.config.get("LLM_API_KEY", "") or "").strip())


def ingest_event(user_id: int, payload: dict) -> tuple[dict, int]:
    """LOS-01 HTTP 端点服务：校验账号态并幂等写入学习事件，新事件返回 201、重复事件返回 200。"""
    account_service.ensure_active_user(user_id)
    occurred_naive = _normalize_utc_naive(payload.get("occurred_at"))
    event_name = payload["event_name"]
    event_id = payload["event_id"]

    try:
        with db.session.begin_nested():
            ev = repository.insert_event(
                user_id,
                event_name=event_name,
                event_id=event_id,
                source_module=payload["source_module"],
                schema_version=payload.get("schema_version") or "v1",
                payload=payload.get("payload") or {},
                occurred_at=occurred_naive,
            )
            ev_dict = ev.to_dict()
        db.session.commit()
        return {"recorded": True, "duplicate": False, "event": ev_dict}, 201
    except IntegrityError:
        existing = repository.get_event_by_dedup(user_id, event_name, event_id, for_update=True)
        if existing is None:
            db.session.rollback()
            raise
        ev_dict = existing.to_dict()
        db.session.commit()
        return {"recorded": False, "duplicate": True, "event": ev_dict}, 200
    except Exception:
        db.session.rollback()
        raise


def get_profile(user_id: int) -> dict:
    """LOS-02：只读查询本人统一学情画像投影（未建档返回全维度 unknown，绝不写库）。"""
    account_service.ensure_active_user(user_id)
    profile = repository.get_profile(user_id)
    return profile.to_dict() if profile is not None else _empty_profile_dict()


def rebuild_profile(user_id: int, *, include_ai: bool = False, companion_name: str = "") -> dict:
    """LOS-02：校验账号态，先幂等回填存量业务记录至 los_event，再重放重建画像（可选叠加 AI 心境与状态点评）。"""
    account_service.ensure_active_user(user_id)
    _backfill_user_business_events(user_id)
    return rebuild_profile_snapshot(
        user_id,
        commit=True,
        include_ai=include_ai,
        companion_name=companion_name,
    )


def record_event(
    user_id: int,
    *,
    event_name: str,
    event_id: str,
    source_module: str,
    payload: dict | None = None,
    schema_version: str = "v1",
    occurred_at=None,
    commit: bool = False,
) -> dict:
    """供内部模块或后续 LOS-01 路由安全写入幂等事件：SAVEPOINT 隔离，冲突或异常绝不反向阻断主业务。"""
    occurred_naive = _normalize_utc_naive(occurred_at)
    try:
        with db.session.begin_nested():
            ev = repository.insert_event(
                user_id,
                event_name=event_name,
                event_id=event_id,
                source_module=source_module,
                schema_version=schema_version,
                payload=payload,
                occurred_at=occurred_naive,
            )
            ev_id = ev.id
        if commit:
            db.session.commit()
        return {"recorded": True, "duplicate": False, "event_pk": ev_id}
    except IntegrityError:
        # MySQL REPEATABLE READ 下 SAVEPOINT 回滚不刷新读快照，必须用 FOR UPDATE 当前读找回已提交冲突行
        existing = repository.get_event_by_dedup(user_id, event_name, event_id, for_update=True)
        return {"recorded": False, "duplicate": True, "event_pk": existing.id if existing else None}
    except Exception:
        logger.warning("los record_event failed non-fatally: event_name=%s", event_name, exc_info=True)
        return {"recorded": False, "duplicate": False, "event_pk": None}


def _backfill_user_business_events(user_id: int) -> None:
    """将本人既有专注、错题、学伴聊天情绪、闪卡与记忆宫殿复习记录幂等补齐到 los_event（只读业务表，绝不改写业务表）。"""
    existing_events = repository.list_events(user_id, limit=5000)
    existing_keys = {(ev.event_name, ev.event_id) for ev in existing_events}
    reviewed_card_ids: set[int] = set()
    for ev in existing_events:
        if ev.event_name == "brain.flashcard_reviewed" and isinstance(ev.payload, dict):
            cid = ev.payload.get("card_id")
            if isinstance(cid, int):
                reviewed_card_ids.add(cid)

    inserted_any = False

    def _emit_if_missing(event_name: str, event_id: str, source_module: str, payload: dict, occurred_at):
        nonlocal inserted_any
        key = (event_name, event_id)
        if key in existing_keys:
            return
        res = record_event(
            user_id,
            event_name=event_name,
            event_id=event_id,
            source_module=source_module,
            payload=payload,
            occurred_at=occurred_at,
            commit=False,
        )
        existing_keys.add(key)
        if res.get("recorded"):
            inserted_any = True

    try:
        from app.modules.timer.models import TimerSession, TimerStatus

        sessions = (
            db.session.execute(
                db.select(TimerSession)
                .where(TimerSession.user_id == user_id, TimerSession.status == TimerStatus.COMPLETED)
                .order_by(TimerSession.id.asc())
                .limit(500)
            )
            .scalars()
            .all()
        )
        for s in sessions:
            _emit_if_missing(
                "timer.completed",
                f"session:{s.id}",
                "timer",
                {
                    "session_id": s.id,
                    "duration_sec": int(s.duration_sec or 0),
                    "subject_tag": s.subject_tag or "未分类",
                    "interrupted": bool(s.cutoff_by_max_duration or (s.interrupt_count or 0) > 0),
                },
                s.end_at or s.start_at,
            )
    except Exception:
        logger.debug("los backfill timer skipped", exc_info=True)

    try:
        from app.modules.solve.models import REVIEW_STATUS_MASTERED, WrongQuestion

        wrongs = (
            db.session.execute(
                db.select(WrongQuestion)
                .where(WrongQuestion.user_id == user_id)
                .order_by(WrongQuestion.id.asc())
                .limit(500)
            )
            .scalars()
            .all()
        )
        for w in wrongs:
            _emit_if_missing(
                "solve.wrong_added",
                f"wrong:{w.id}",
                "solve",
                {"wrong_id": w.id, "subject_tag": w.subject_tag or "未分类"},
                w.created_at,
            )
            if w.review_status == REVIEW_STATUS_MASTERED:
                _emit_if_missing(
                    "solve.wrong_mastered",
                    f"wrong_mastered:{w.id}",
                    "solve",
                    {"wrong_id": w.id, "subject_tag": w.subject_tag or "未分类"},
                    w.reviewed_at or w.created_at,
                )
    except Exception:
        logger.debug("los backfill solve skipped", exc_info=True)

    try:
        from app.modules.twin.models import TwinMessage, TwinProfile

        msgs = (
            db.session.execute(
                db.select(TwinMessage)
                .where(TwinMessage.user_id == user_id, TwinMessage.role == "user")
                .order_by(TwinMessage.id.desc())
                .limit(200)
            )
            .scalars()
            .all()
        )
        msgs.reverse()
        for m in msgs:
            emo = (m.emotion or "").strip().lower()
            if emo in projector.VALID_EMOTIONS:
                _emit_if_missing(
                    "twin.emotion_updated",
                    f"msg:{m.id}",
                    "twin",
                    {"emotion": emo, "message_id": m.id, "avatar_id": m.avatar_id},
                    m.created_at,
                )
        if not msgs:
            tprof = db.session.execute(
                db.select(TwinProfile).where(TwinProfile.user_id == user_id)
            ).scalar_one_or_none()
            if tprof is not None:
                emo = (tprof.emotion or "").strip().lower()
                if emo in projector.VALID_EMOTIONS and emo != "calm":
                    _emit_if_missing(
                        "twin.emotion_updated",
                        f"profile_mood:{tprof.id}",
                        "twin",
                        {"emotion": emo, "source": "profile"},
                        tprof.updated_at or tprof.created_at,
                    )
    except Exception:
        logger.debug("los backfill twin skipped", exc_info=True)

    try:
        from app.modules.brain.models import BrainFlashcard

        cards = (
            db.session.execute(
                db.select(BrainFlashcard)
                .where(
                    BrainFlashcard.user_id == user_id,
                    BrainFlashcard.deleted_at.is_(None),
                    BrainFlashcard.last_review_at.isnot(None),
                )
                .order_by(BrainFlashcard.id.asc())
                .limit(300)
            )
            .scalars()
            .all()
        )
        for c in cards:
            if c.id in reviewed_card_ids:
                continue
            approx_quality = 4 if int(c.repetitions or 0) >= 1 else 2
            _emit_if_missing(
                "brain.flashcard_reviewed",
                f"fc_backfill:{c.id}",
                "brain",
                {"card_id": c.id, "quality": approx_quality, "subject_tag": c.subject_tag or "未分类"},
                c.last_review_at or c.updated_at,
            )
    except Exception:
        logger.debug("los backfill brain flashcards skipped", exc_info=True)

    try:
        from app.modules.palace.models import PalaceItem

        items = (
            db.session.execute(
                db.select(PalaceItem)
                .where(PalaceItem.user_id == user_id, PalaceItem.review_count > 0)
                .order_by(PalaceItem.id.asc())
                .limit(200)
            )
            .scalars()
            .all()
        )
        for it in items:
            cnt = min(int(it.review_count or 0), 50)
            for step in range(1, cnt + 1):
                _emit_if_missing(
                    "palace.item_reviewed",
                    f"palace_item:{it.id}:r{step}",
                    "palace",
                    {"item_id": it.id, "review_count": step},
                    it.last_review_at or it.updated_at,
                )
    except Exception:
        logger.debug("los backfill palace skipped", exc_info=True)

    if inserted_any:
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()


def _has_any_learning_signal(snapshot: dict, recent_chats: list[str]) -> bool:
    if recent_chats:
        return True
    for key in ("focus_summary", "weakness_summary", "emotion_summary", "review_summary"):
        if (snapshot.get(key) or {}).get("status") == "ready":
            return True
    return False


def _collect_ai_mood_context(user_id: int) -> tuple[list[str], list[str]]:
    """只读采样本人最近 6 条学伴聊天与 3 条未掌握错题摘要，供 AI 心境总结使用。"""
    recent_chats: list[str] = []
    recent_wrongs: list[str] = []
    try:
        from app.modules.twin.models import TwinMessage

        rows = (
            db.session.execute(
                db.select(TwinMessage)
                .where(TwinMessage.user_id == user_id, TwinMessage.role == "user")
                .order_by(TwinMessage.id.desc())
                .limit(6)
            )
            .scalars()
            .all()
        )
        rows.reverse()
        for m in rows:
            text = " ".join((m.content or "").split())[:90]
            if text:
                emo_tag = f"[{m.emotion}]" if m.emotion else ""
                recent_chats.append(f"{emo_tag}{text}")
    except Exception:
        pass

    try:
        from app.modules.solve.models import REVIEW_STATUS_MASTERED, WrongQuestion

        w_rows = (
            db.session.execute(
                db.select(WrongQuestion)
                .where(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.review_status != REVIEW_STATUS_MASTERED,
                )
                .order_by(WrongQuestion.id.desc())
                .limit(3)
            )
            .scalars()
            .all()
        )
        for w in w_rows:
            snippet = " ".join((w.question_text or "").split())[:40]
            reason = f"（错因：{w.wrong_reason[:24]}）" if w.wrong_reason else ""
            recent_wrongs.append(f"[{w.subject_tag}]{snippet}{reason}")
    except Exception:
        pass

    return recent_chats, recent_wrongs


def _build_local_mood_insight(snapshot: dict, recent_chats: list[str]) -> dict:
    """无 API 密钥或上游不可用时的本地事实摘要兜底（不编造数据、语气自然有温度）。"""
    focus = snapshot.get("focus_summary") or {}
    weakness = snapshot.get("weakness_summary") or {}
    emotion = snapshot.get("emotion_summary") or {}
    review = snapshot.get("review_summary") or {}

    base_emo = str(emotion.get("latest_emotion") or "")
    if base_emo not in projector.VALID_EMOTIONS:
        base_emo = "calm"

    focus_sessions = int(focus.get("total_sessions") or 0) if focus.get("status") == "ready" else 0
    focus_mins = int(focus.get("total_duration_sec") or 0) // 60 if focus.get("status") == "ready" else 0
    by_subj = focus.get("by_subject") if isinstance(focus.get("by_subject"), dict) else {}
    top_focus_subjects = [k for k, _ in sorted(by_subj.items(), key=lambda kv: kv[1], reverse=True)[:2]]

    wrong_added = int(weakness.get("wrong_added") or 0) if weakness.get("status") == "ready" else 0
    wrong_mastered = int(weakness.get("wrong_mastered") or 0) if weakness.get("status") == "ready" else 0
    top_weak = weakness.get("top_subjects") if isinstance(weakness.get("top_subjects"), list) else []

    fc_rev = int(review.get("flashcards_reviewed") or 0) if review.get("status") == "ready" else 0
    pl_rev = int(review.get("palace_reviews") or 0) if review.get("status") == "ready" else 0

    if base_emo == "crushed":
        mood_label = "略显疲惫"
        advice = "节奏有点紧，先别给自己上高压，今天挑一个 15–25 分钟的小切口轻装热身就好。"
    elif base_emo == "anxious":
        mood_label = "略有压力"
        advice = "把最卡壳的点拆成 1 道小题或 1 个知识点逐个击破，心态很快会稳下来。"
    elif base_emo == "happy":
        mood_label = "干劲十足"
        advice = "状态正顺，趁热打铁再巩固一轮核心科目或复盘 1 道错题，收获会特别稳。"
    elif focus_mins >= 90:
        mood_label = "专注沉稳"
        advice = "投入度很扎实，记得穿插短暂休息和闪卡复盘，让记忆留存更久。"
    elif focus_sessions > 0:
        mood_label = "稳步推进"
        advice = "已经进入学习节奏，接下来可以结合错题或闪卡做一次短复盘。"
    else:
        mood_label = EMOTION_LABELS.get(base_emo, "平静平稳")
        advice = "随时开启一轮 25 分钟番茄钟，或和学伴聊聊当下最想推进的目标吧。"

    parts: list[str] = []
    if focus_sessions > 0:
        subj_txt = f"（主攻 {'、'.join(top_focus_subjects)}）" if top_focus_subjects else ""
        parts.append(f"已累计专注 {focus_sessions} 次共 {focus_mins} 分钟{subj_txt}")
    if wrong_added > 0:
        pending = max(wrong_added - wrong_mastered, 0)
        weak_txt = f"（集中在 {'、'.join(top_weak[:2])}）" if top_weak else ""
        parts.append(f"收录错题 {wrong_added} 道、已掌握 {wrong_mastered} 道" + (f"，待攻克 {pending} 道{weak_txt}" if pending else ""))
    if fc_rev + pl_rev > 0:
        parts.append(f"完成记忆复习 {fc_rev + pl_rev} 次")
    if recent_chats and emotion.get("status") == "ready":
        parts.append(f"近期对话流露出「{EMOTION_LABELS.get(base_emo, '平稳')}」状态")

    prefix = "，".join(parts) + "。" if parts else ""
    return {
        "latest_emotion": base_emo,
        "mood_label": mood_label,
        "ai_comment": f"{prefix}{advice}",
        "ai_powered": False,
    }


def _parse_ai_mood_reply(raw: str, fallback: dict) -> dict | None:
    """严格解析三段式 AI 输出；格式损坏或内容过短时返回 None 交由兜底接管，严禁落脏数据。"""
    text = (raw or "").strip()
    if not text:
        return None

    m_label = _AI_MOOD_LABEL_RE.search(text)
    m_code = _AI_EMOTION_CODE_RE.search(text)
    m_comment = _AI_COMMENT_RE.search(text)

    comment = (m_comment.group(1) if m_comment else "").strip()
    comment = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", comment).strip()
    comment = " ".join(comment.split())
    if len(comment) < 10:
        return None
    if len(comment) > 180:
        comment = comment[:179].rstrip("，、； ") + "。"

    raw_label = (m_label.group(1) if m_label else "").strip()
    raw_label = re.sub(r"^[「『\"'《<\[\s]+|[」』\"'》>\]\s。，！!]+$", "", raw_label)
    raw_label = " ".join(raw_label.split())

    raw_code = (m_code.group(1) if m_code else "").strip().lower()
    raw_code = re.sub(r"[^a-z]", "", raw_code)
    resolved_emotion = raw_code if raw_code in projector.VALID_EMOTIONS else fallback["latest_emotion"]

    if not (2 <= len(raw_label) <= 12):
        raw_label = EMOTION_LABELS.get(resolved_emotion, fallback["mood_label"])

    return {
        "latest_emotion": resolved_emotion,
        "mood_label": raw_label,
        "ai_comment": comment,
        "ai_powered": True,
    }


def _generate_mood_insight(user_id: int, snapshot: dict, recent_chats: list[str], recent_wrongs: list[str], companion_name: str) -> dict:
    """生成近期心境标签与一句话学习状态点评（有密钥走真 LLM，失败/超额/无密钥无缝退回本地准确统计）。"""
    fallback = _build_local_mood_insight(snapshot, recent_chats)
    if not _is_real_llm_configured():
        return fallback

    focus = snapshot.get("focus_summary") or {}
    weakness = snapshot.get("weakness_summary") or {}
    emotion = snapshot.get("emotion_summary") or {}
    review = snapshot.get("review_summary") or {}

    focus_mins = int(focus.get("total_duration_sec") or 0) // 60 if focus.get("status") == "ready" else 0
    focus_cnt = int(focus.get("total_sessions") or 0) if focus.get("status") == "ready" else 0
    by_subj = focus.get("by_subject") if isinstance(focus.get("by_subject"), dict) else {}
    subj_str = "、".join(f"{k}({int(v) // 60}分钟)" for k, v in sorted(by_subj.items(), key=lambda kv: kv[1], reverse=True)[:4]) or "暂无"

    wrong_str = (
        f"共收录 {weakness.get('wrong_added', 0)} 道，已掌握 {weakness.get('wrong_mastered', 0)} 道"
        + (f"，集中科目：{'、'.join(weakness.get('top_subjects') or [])}" if weakness.get("top_subjects") else "")
        if weakness.get("status") == "ready"
        else "暂无错题"
    )
    review_str = (
        f"闪卡复习 {review.get('flashcards_reviewed', 0)} 次，记忆宫殿复习 {review.get('palace_reviews', 0)} 次"
        + (f"，平均记忆评分 {review.get('avg_quality')}/5" if review.get("avg_quality") is not None else "")
        if review.get("status") == "ready"
        else "暂无复习记录"
    )
    emo_counts = emotion.get("counts") if isinstance(emotion.get("counts"), dict) else {}
    emo_str = (
        f"最近识别基调 {emotion.get('latest_emotion')}，分布 {emo_counts}"
        if emotion.get("status") == "ready"
        else "暂无对话情绪标记"
    )

    fact_lines = [
        f"专注积累：{focus_cnt} 次，共 {focus_mins} 分钟；科目分布：{subj_str}",
        f"错题攻克：{wrong_str}",
        f"记忆复习：{review_str}",
        f"历史情绪统计：{emo_str}",
        "近期与学伴聊天摘录：" + (" | ".join(recent_chats) if recent_chats else "暂无聊天记录"),
        "近期未掌握错题：" + ("；".join(recent_wrongs) if recent_wrongs else "暂无"),
    ]
    role_hint = f"（当前常伴学伴：{companion_name}）" if companion_name else ""
    sys_prompt = (
        f"你是星页桌面端的学习心境与状态洞察助手{role_hint}。"
        "请基于下方用户的真实学习数据与近期聊天摘录，提炼用户的真实近期心境与学习节奏，绝不编造不存在的数据。"
        "必须严格按以下三行标签格式输出，不要输出 JSON 或 Markdown 代码块：\n"
        "【心境标签】2-6个中文字（例如：专注沉稳 / 干劲十足 / 略有压力 / 略显疲惫 / 蓄势待发）\n"
        "【情绪基调】仅从 calm / happy / anxious / crushed 四个英文词中选一个\n"
        "【状态点评】50-95字中文，先用一句话点出真实学习节奏与心理状态，再给一句具体温和的下一步建议。"
    )

    try:
        raw = ai_client.complete_chat(
            [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": "\n".join(fact_lines)},
            ],
            user_id=user_id,
            max_tokens=220,
            temperature=0.55,
            mock_reply="",
        )
        parsed = _parse_ai_mood_reply(raw, fallback)
        if parsed is not None:
            return parsed
    except (ai_client.AIClientError, ApiError):
        logger.info("los ai mood insight fell back to local summary (quota/upstream)")
    except Exception:
        logger.warning("los ai mood insight unexpected failure, falling back", exc_info=True)
    return fallback


def rebuild_profile_snapshot(
    user_id: int,
    *,
    commit: bool = True,
    include_ai: bool = False,
    companion_name: str = "",
) -> dict:
    """基于本人 los_event 事件流重放重建统一学情画像投影（纯 dict 返回，绝不反向写其他业务表）。"""
    existing_profile = repository.get_profile(user_id, for_update=True)
    prev_emotion = dict(existing_profile.emotion_summary) if (existing_profile and isinstance(existing_profile.emotion_summary, dict)) else {}

    events = repository.list_events(user_id)
    snapshot = projector.project_events(events)

    ai_insight: dict | None = None
    if include_ai:
        recent_chats, recent_wrongs = _collect_ai_mood_context(user_id)
        if _has_any_learning_signal(snapshot, recent_chats):
            # 释放数据库会话锁后再执行网络 LLM 请求，避免 SQLite 并发阻塞
            if _is_real_llm_configured():
                db.session.remove()
            ai_insight = _generate_mood_insight(user_id, snapshot, recent_chats, recent_wrongs, companion_name)
    elif prev_emotion.get("ai_comment"):
        # 自动刷新统计数字时，保留已生成的 AI 心境点评，避免刚生成的点评被覆盖丢失
        emo_block = dict(snapshot["emotion_summary"])
        for k in ("mood_label", "ai_comment", "ai_powered", "ai_updated_at"):
            if k in prev_emotion:
                emo_block[k] = prev_emotion[k]
        if emo_block.get("status") != "ready" and prev_emotion.get("latest_emotion"):
            emo_block["status"] = "ready"
            emo_block["latest_emotion"] = prev_emotion["latest_emotion"]
        snapshot["emotion_summary"] = emo_block

    now = _normalize_utc_naive(None)
    if ai_insight is not None:
        emo_block = dict(snapshot["emotion_summary"])
        if emo_block.get("status") != "ready":
            emo_block["status"] = "ready"
            emo_block.setdefault("counts", {})
        emo_block["latest_emotion"] = ai_insight["latest_emotion"]
        emo_block["mood_label"] = ai_insight["mood_label"]
        emo_block["ai_comment"] = ai_insight["ai_comment"]
        emo_block["ai_powered"] = bool(ai_insight["ai_powered"])
        emo_block["ai_updated_at"] = iso_utc(now)
        snapshot["emotion_summary"] = emo_block

    try:
        with db.session.begin_nested():
            profile = repository.upsert_profile(user_id, snapshot, now=now)
    except IntegrityError:
        repository.get_profile(user_id, for_update=True)
        snapshot = projector.project_events(repository.list_events(user_id))
        if ai_insight is not None:
            emo_block = dict(snapshot["emotion_summary"])
            emo_block["status"] = "ready"
            emo_block.setdefault("counts", {})
            emo_block["latest_emotion"] = ai_insight["latest_emotion"]
            emo_block["mood_label"] = ai_insight["mood_label"]
            emo_block["ai_comment"] = ai_insight["ai_comment"]
            emo_block["ai_powered"] = bool(ai_insight["ai_powered"])
            emo_block["ai_updated_at"] = iso_utc(now)
            snapshot["emotion_summary"] = emo_block
        profile = repository.upsert_profile(user_id, snapshot, now=now)
    result = profile.to_dict()
    if commit:
        db.session.commit()
    return result
