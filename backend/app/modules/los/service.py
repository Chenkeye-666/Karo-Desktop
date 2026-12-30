"""los 服务层（V0.3）：提供 LOS-01 事件幂等接入、LOS-02 学情画像与 AI 心境点评，以及 LOS-03~07 规则引擎、AI 决策增强、护栏与反馈闭环。"""

from collections import Counter
from datetime import datetime, timedelta, timezone
import json
import logging
import re

from flask import current_app, has_app_context
from sqlalchemy.exc import IntegrityError

from app.common import ai_client
from app.common.errors import ApiError
from app.common.response import iso_utc
from app.extensions import db
from app.modules.account import service as account_service
from app.modules.los import engine, projector, repository
from app.modules.los.models import LosEvent, utcnow_naive

logger = logging.getLogger(__name__)
MAX_INT64 = (1 << 63) - 1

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


# ==================== LOS-03 ~ LOS-07：规则引擎 / AI 决策增强 / 护栏 / 反馈闭环 ====================


def _to_utc_naive(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _local_date_str(now_utc: datetime, client_tz=None) -> str:
    tz = client_tz or timezone.utc
    return now_utc.replace(tzinfo=timezone.utc).astimezone(tz).date().isoformat()


def _privacy_flag(portrait: dict, key: str, default: bool = True) -> bool:
    prof = (portrait or {}).get("profile") or {}
    privacy = prof.get("privacy") or {}
    val = privacy.get(key)
    return default if val is None else bool(val)


def _detect_live_emotion_and_companion(
    user_id: int,
    now_utc: datetime,
    *,
    companion_name_override: str = "",
    companion_style_override: str = "",
) -> dict:
    """只读读取本人最新情绪（综合 twin_profile 与 los_event，取较新者）及当前学伴人设。"""
    avatar_id = "a1"
    profile_emotion = ""
    profile_ts: datetime | None = None
    latest_chat_at: datetime | None = None

    try:
        from app.modules.twin.models import TwinMessage, TwinProfile

        tprof = db.session.execute(
            db.select(TwinProfile).where(TwinProfile.user_id == user_id)
        ).scalar_one_or_none()
        if tprof is not None:
            avatar_id = str(tprof.avatar_id or "a1").strip() or "a1"
            raw_emo = str(tprof.emotion or "").strip().lower()
            if raw_emo in projector.VALID_EMOTIONS:
                profile_emotion = raw_emo
                profile_ts = _to_utc_naive(tprof.updated_at or tprof.created_at)

        latest_msg_at = db.session.execute(
            db.select(TwinMessage.created_at)
            .where(TwinMessage.user_id == user_id, TwinMessage.role == "user")
            .order_by(TwinMessage.id.desc())
            .limit(1)
        ).scalar_one_or_none()
        latest_chat_at = _to_utc_naive(latest_msg_at)
    except Exception:
        logger.debug("los read twin state skipped", exc_info=True)

    event_emotion = ""
    event_ts: datetime | None = None
    try:
        latest_emo_ev = db.session.execute(
            db.select(LosEvent)
            .where(LosEvent.user_id == user_id, LosEvent.event_name == "twin.emotion_updated")
            .order_by(LosEvent.occurred_at.desc(), LosEvent.id.desc())
            .limit(1)
        ).scalar_one_or_none()
        if latest_emo_ev is not None and isinstance(latest_emo_ev.payload, dict):
            raw_ev_emo = str(latest_emo_ev.payload.get("emotion") or "").strip().lower()
            if raw_ev_emo in projector.VALID_EMOTIONS:
                event_emotion = raw_ev_emo
                event_ts = _to_utc_naive(latest_emo_ev.occurred_at or latest_emo_ev.created_at)
    except Exception:
        logger.debug("los read emotion event skipped", exc_info=True)

    current_emotion = "calm"
    chosen_ts: datetime | None = None
    if profile_emotion and event_emotion:
        if event_ts is not None and (profile_ts is None or event_ts > profile_ts):
            current_emotion, chosen_ts = event_emotion, event_ts
        else:
            current_emotion, chosen_ts = profile_emotion, profile_ts
    elif profile_emotion:
        current_emotion, chosen_ts = profile_emotion, profile_ts
    elif event_emotion:
        current_emotion, chosen_ts = event_emotion, event_ts

    # 疲惫情绪超过 48h 未再出现则自动缓和为 calm，避免陈旧情绪长期锁死所有学习建议
    if (
        current_emotion == "crushed"
        and chosen_ts is not None
        and (now_utc - chosen_ts) > timedelta(hours=engine.CRUSHED_STALENESS_HOURS)
    ):
        current_emotion = "calm"

    companion_name = companion_name_override.strip()[:24]
    companion_style = companion_style_override.strip()[:160]
    if not companion_name or not companion_style:
        try:
            from app.modules.twin import service as twin_service

            preset = twin_service._get_preset(avatar_id)
            if not companion_name:
                companion_name = str(preset.get("label") or "柳木诗梦")
            if not companion_style:
                companion_style = f"{preset.get('role_title', '')}；{preset.get('speech_rules', '')}"[:160]
        except Exception:
            companion_name = companion_name or "学伴"
            companion_style = companion_style or "温和清晰、真诚陪伴"

    hours_since_chat = None
    if latest_chat_at is not None:
        hours_since_chat = max(0.0, (now_utc - latest_chat_at).total_seconds() / 3600.0)

    return {
        "avatar_id": avatar_id,
        "current_emotion": current_emotion,
        "companion_name": companion_name,
        "companion_style": companion_style,
        "hours_since_last_chat": hours_since_chat,
    }


def _collect_cross_module_facts(
    user_id: int,
    now_utc: datetime,
    client_tz=None,
    *,
    companion_name_override: str = "",
    companion_style_override: str = "",
) -> dict:
    """只读汇聚 5 大空间实时事实快照（严禁写回任何业务表）。"""
    del client_tz
    twin_info = _detect_live_emotion_and_companion(
        user_id,
        now_utc,
        companion_name_override=companion_name_override,
        companion_style_override=companion_style_override,
    )
    has_study_activity = False

    # 1. Brain 到期闪卡
    due_flashcards = 0
    due_top_subject = ""
    due_top_count = 0
    try:
        from app.modules.brain.models import BrainFlashcard

        due_rows = (
            db.session.execute(
                db.select(BrainFlashcard.subject_tag).where(
                    BrainFlashcard.user_id == user_id,
                    BrainFlashcard.deleted_at.is_(None),
                    BrainFlashcard.due_at <= now_utc,
                )
            )
            .scalars()
            .all()
        )
        due_flashcards = len(due_rows)
        if due_flashcards > 0:
            has_study_activity = True
            subj_counts = Counter((s or "未分类").strip() or "未分类" for s in due_rows)
            due_top_subject, due_top_count = sorted(
                subj_counts.items(),
                key=lambda kv: (-kv[1], kv[0]),
            )[0]
    except Exception:
        logger.debug("los collect brain flashcards skipped", exc_info=True)

    # 2. Solve 未掌握错题积压
    total_unmastered_wrongs = 0
    top_wrong_subject = ""
    top_wrong_count = 0
    top_wrong_new_count = 0
    try:
        from app.modules.solve.models import REVIEW_STATUS_MASTERED, REVIEW_STATUS_NEW, WrongQuestion

        wrong_rows = db.session.execute(
            db.select(WrongQuestion.subject_tag, WrongQuestion.review_status).where(
                WrongQuestion.user_id == user_id,
                WrongQuestion.review_status != REVIEW_STATUS_MASTERED,
            )
        ).all()
        total_unmastered_wrongs = len(wrong_rows)
        if total_unmastered_wrongs > 0:
            has_study_activity = True
            by_subj_total: Counter[str] = Counter()
            by_subj_new: Counter[str] = Counter()
            for subj, status in wrong_rows:
                clean_s = (subj or "未分类").strip() or "未分类"
                by_subj_total[clean_s] += 1
                if status == REVIEW_STATUS_NEW:
                    by_subj_new[clean_s] += 1
            ranked = sorted(
                by_subj_total.items(),
                key=lambda kv: (-kv[1], -by_subj_new[kv[0]], kv[0]),
            )
            top_wrong_subject, top_wrong_count = ranked[0]
            top_wrong_new_count = by_subj_new[top_wrong_subject]
    except Exception:
        logger.debug("los collect solve wrongs skipped", exc_info=True)

    # 3. Timer 近期专注中断/放弃偏高
    recent_focus_count = 0
    disrupted_focus_count = 0
    total_recent_interrupts = 0
    latest_session_interrupts = 0
    avg_planned_min = 25
    recent_focus_subject = ""
    try:
        from app.modules.timer.models import TimerSession, TimerStatus

        recent_sessions = (
            db.session.execute(
                db.select(TimerSession)
                .where(
                    TimerSession.user_id == user_id,
                    TimerSession.status.in_([TimerStatus.COMPLETED, TimerStatus.ABORTED]),
                )
                .order_by(TimerSession.id.desc())
                .limit(5)
            )
            .scalars()
            .all()
        )
        if recent_sessions:
            has_study_activity = True
            recent_focus_subject = (recent_sessions[0].subject_tag or "").strip()
        cutoff = now_utc - timedelta(days=7)
        window_sessions = []
        for s in recent_sessions:
            ref_dt = _to_utc_naive(s.end_at or s.start_at or s.created_at)
            if ref_dt is not None and ref_dt >= cutoff:
                window_sessions.append(s)
        recent_focus_count = len(window_sessions)
        planned_mins: list[int] = []
        for idx, s in enumerate(window_sessions):
            ic = max(int(s.interrupt_count or 0), 0)
            total_recent_interrupts += ic
            if idx == 0:
                latest_session_interrupts = ic
            if (
                s.status == TimerStatus.ABORTED
                or bool(s.interrupted)
                or bool(s.cutoff_by_max_duration)
                or ic >= 2
            ):
                disrupted_focus_count += 1
            if s.planned_sec and int(s.planned_sec) > 0:
                planned_mins.append(max(5, int(s.planned_sec) // 60))
        if planned_mins:
            avg_planned_min = max(5, sum(planned_mins) // len(planned_mins))
    except Exception:
        logger.debug("los collect timer sessions skipped", exc_info=True)

    # 4. Palace 藏书久未翻阅
    stale_palace_count = 0
    stale_palace_days = 0
    stale_room_theme = "library"
    stale_room_name = ""
    stale_item_id: int | None = None
    stale_item_name = ""
    try:
        from app.modules.palace.models import PalaceItem, PalaceRoom, PalaceShelfBook

        rooms = (
            db.session.execute(db.select(PalaceRoom).where(PalaceRoom.user_id == user_id))
            .scalars()
            .all()
        )
        room_map = {r.id: r for r in rooms}
        items = (
            db.session.execute(db.select(PalaceItem).where(PalaceItem.user_id == user_id))
            .scalars()
            .all()
        )
        book_item_ids = set(
            db.session.execute(
                db.select(PalaceShelfBook.item_id).where(PalaceShelfBook.user_id == user_id).distinct()
            )
            .scalars()
            .all()
        )
        oldest_age_days = -1.0
        for it in items:
            has_content = (it.id in book_item_ids) or ((it.link_type or "none") != "none")
            if not has_content:
                continue
            has_study_activity = True
            ref_dt = _to_utc_naive(it.last_review_at) or _to_utc_naive(it.created_at)
            if ref_dt is None:
                continue
            age_days = (now_utc - ref_dt).total_seconds() / 86400.0
            if age_days >= engine.STALE_PALACE_DAYS:
                stale_palace_count += 1
                if age_days > oldest_age_days:
                    oldest_age_days = age_days
                    stale_palace_days = int(age_days)
                    room = room_map.get(it.room_id)
                    stale_room_theme = room.theme if room is not None else "library"
                    stale_room_name = room.display_name if room is not None else "记忆宫殿"
                    stale_item_id = it.id
                    stale_item_name = (it.name or "").strip() or "藏书柜"
    except Exception:
        logger.debug("los collect palace items skipped", exc_info=True)

    return {
        **twin_info,
        "due_flashcards": due_flashcards,
        "due_flashcards_top_subject": due_top_subject,
        "due_flashcards_top_count": due_top_count,
        "total_unmastered_wrongs": total_unmastered_wrongs,
        "top_wrong_subject": top_wrong_subject,
        "top_wrong_count": top_wrong_count,
        "top_wrong_new_count": top_wrong_new_count,
        "recent_focus_count": recent_focus_count,
        "disrupted_focus_count": disrupted_focus_count,
        "total_recent_interrupts": total_recent_interrupts,
        "latest_session_interrupts": latest_session_interrupts,
        "avg_planned_min": avg_planned_min,
        "recent_focus_subject": recent_focus_subject,
        "stale_palace_count": stale_palace_count,
        "stale_palace_days": stale_palace_days,
        "stale_palace_room_theme": stale_room_theme,
        "stale_palace_room_name": stale_room_name,
        "stale_palace_item_id": stale_item_id,
        "stale_palace_item_name": stale_item_name,
        "has_study_activity": has_study_activity,
    }


def _build_adoption_stats(user_id: int, now_utc: datetime) -> dict:
    since_utc = now_utc - timedelta(days=engine.ADOPTION_WINDOW_DAYS)
    counts = repository.get_feedback_counts_since(user_id, since_utc)
    total = counts["accepted"] + counts["snoozed"] + counts["dismissed"]
    return {
        "total_feedback": total,
        "accepted": counts["accepted"],
        "snoozed": counts["snoozed"],
        "dismissed": counts["dismissed"],
        "acceptance_rate": round(counts["accepted"] / total, 4) if total > 0 else 0.0,
        "window_days": engine.ADOPTION_WINDOW_DAYS,
    }


def _build_preference_profile(user_id: int, now_utc: datetime, *, personalized_rec: bool) -> dict:
    """只读采集近 30 天按规则反馈与番茄专注习惯，计算自学习偏好权重画像。"""
    if not personalized_rec:
        return engine.compute_preference_profile({}, [], enabled=False)

    since_utc = now_utc - timedelta(days=engine.ADOPTION_WINDOW_DAYS)
    feedback_by_rule = repository.get_feedback_counts_by_rule_since(user_id, since_utc)

    focus_sessions_30d: list[dict] = []
    try:
        from app.modules.timer.models import TimerSession, TimerStatus

        rows = (
            db.session.execute(
                db.select(TimerSession)
                .where(
                    TimerSession.user_id == user_id,
                    TimerSession.status.in_([TimerStatus.COMPLETED, TimerStatus.ABORTED]),
                )
                .order_by(TimerSession.id.desc())
                .limit(60)
            )
            .scalars()
            .all()
        )
        for s in rows:
            ref_dt = _to_utc_naive(s.end_at or s.start_at or s.created_at)
            if ref_dt is None or ref_dt < since_utc:
                continue
            planned_min = max(0, int(s.planned_sec or 0) // 60)
            if planned_min <= 0 and s.duration_sec:
                planned_min = max(0, int(s.duration_sec or 0) // 60)
            focus_sessions_30d.append(
                {
                    "planned_min": planned_min,
                    "status": "completed" if s.status == TimerStatus.COMPLETED else "aborted",
                    "interrupted": bool(
                        s.interrupted or s.cutoff_by_max_duration or int(s.interrupt_count or 0) >= 2
                    ),
                }
            )
    except Exception:
        logger.debug("los preference focus history skipped", exc_info=True)

    return engine.compute_preference_profile(
        feedback_by_rule,
        focus_sessions_30d,
        enabled=True,
    )


def _build_guardrail_state(
    *,
    push_enabled: bool,
    personalized_rec: bool,
    emotion_guard_active: bool,
    current_emotion: str,
    daily_generated: int,
    cooldown_rules: set[str],
    suppressed_reason: str | None,
    suppressed_count: int = 0,
) -> dict:
    return {
        "push_enabled": bool(push_enabled),
        "personalized_rec": bool(personalized_rec),
        "emotion_guard_active": bool(emotion_guard_active),
        "current_emotion": current_emotion,
        "quiet_hours_enabled": engine.QUIET_HOURS_ENABLED,
        "quiet_hours_active": False,
        "daily_limit": engine.DAILY_SIGNAL_LIMIT,
        "daily_generated": int(daily_generated),
        "daily_remaining": max(0, engine.DAILY_SIGNAL_LIMIT - int(daily_generated)),
        "dismiss_cooldown_hours": engine.DISMISS_COOLDOWN_HOURS,
        "snooze_cooldown_hours": engine.SNOOZE_COOLDOWN_HOURS,
        "active_cooldown_rules": sorted(cooldown_rules),
        "suppressed_reason": suppressed_reason,
        "suppressed_count": int(suppressed_count),
    }


def _enhance_candidates_with_ai(
    user_id: int,
    candidates: list[dict],
    facts: dict,
    *,
    emotion_guard_active: bool,
    preferences: dict | None = None,
) -> tuple[list[dict], bool]:
    """LOS-04：有 API 密钥时自动调用 LLM 增强排序与学伴口吻文案，任何异常/配额不足/解析失败无缝降级规则。"""
    if not candidates or not _is_real_llm_configured():
        return candidates, False

    companion_name = str(facts.get("companion_name") or "学伴")
    companion_style = str(facts.get("companion_style") or "温和清晰、真诚陪伴")
    current_emotion = str(facts.get("current_emotion") or "calm")

    compact_candidates = [
        {
            "rule_code": c["rule_code"],
            "target_module": c["target_module"],
            "priority": c["priority"],
            "title": c["title"],
            "reason": c["reason"],
            "metrics": c.get("action_payload") or {},
        }
        for c in candidates
    ]

    pref_summary = str((preferences or {}).get("summary") or "").strip()
    pref_clause = f"【已学习的用户偏好】{pref_summary}，排序时请尊重用户偏好的模块与时长。\n" if pref_summary else ""
    guard_clause = (
        "【最高优先级疲惫保护】用户当前处于疲惫/崩溃状态，严禁出现「刷题/刷错题/打卡/抓紧/赶紧/必须/拖延/偷懒/快学/冲刺」等任何催促词，只能极温柔地安抚和给低门槛轻热身。"
        if emotion_guard_active
        else "语气需贴合当前学伴性格、具体且有行动感，不夸张说教。"
    )
    sys_prompt = (
        f"你是星页桌面端的 Learning OS 总智能体决策文案助手，当前联动学伴为「{companion_name}」（风格：{companion_style}）。"
        f"用户当前情绪基调为 {current_emotion}。{guard_clause}\n{pref_clause}"
        "请只基于下方提供的真实候选建议列表，给出更合理的先后排序，并用学伴的口吻润色每条建议的 title（6-22字）与 reason（20-75字），"
        "绝不编造不存在的 rule_code 或虚构数字。\n"
        "严格输出如下 JSON 对象，不要包含额外解释或 Markdown：\n"
        '{"ranked_codes":["..."],"items":[{"rule_code":"...","title":"...","reason":"..."}]}'
    )
    user_content = json.dumps({"candidates": compact_candidates}, ensure_ascii=False)

    try:
        raw = ai_client.complete_chat(
            [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": user_content},
            ],
            user_id=user_id,
            max_tokens=420,
            temperature=0.45,
            mock_reply="",
        )
        enhanced = engine.parse_ai_signal_enhancement(
            raw,
            candidates,
            emotion_guard_active=emotion_guard_active,
        )
        if enhanced is not None:
            return enhanced, True
    except (ai_client.AIClientError, ApiError):
        logger.info("los ai signal enhancement fell back to rules (quota/upstream)")
    except Exception:
        logger.warning("los ai signal enhancement unexpected failure, falling back", exc_info=True)
    return candidates, False


def list_signals(user_id: int, query: dict, client_tz=None, *, now_utc: datetime | None = None) -> dict:
    """LOS-05：只读拉取本人当前有效学习建议、30 日采纳统计与护栏状态（绝不写库）。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    now = _normalize_utc_naive(now_utc)
    local_date = _local_date_str(now, client_tz)

    push_enabled = _privacy_flag(portrait, "push_enabled", default=True)
    personalized_rec = _privacy_flag(portrait, "personalized_rec", default=True)
    twin_info = _detect_live_emotion_and_companion(user_id, now)
    current_emotion = twin_info["current_emotion"]
    emotion_guard_active = current_emotion == "crushed"

    cooldown_rules = repository.list_cooldown_rule_codes(user_id, now_utc=now)
    daily_generated = repository.count_signals_for_local_date(user_id, local_date)
    adoption_stats = _build_adoption_stats(user_id, now)
    preference_profile = _build_preference_profile(user_id, now, personalized_rec=personalized_rec)

    if not push_enabled:
        return {
            "items": [],
            "adoption_stats": adoption_stats,
            "preference_profile": preference_profile,
            "guardrail_state": _build_guardrail_state(
                push_enabled=False,
                personalized_rec=personalized_rec,
                emotion_guard_active=emotion_guard_active,
                current_emotion=current_emotion,
                daily_generated=daily_generated,
                cooldown_rules=cooldown_rules,
                suppressed_reason="push_disabled",
                suppressed_count=0,
            ),
        }

    limit = int(query.get("limit") or 5)
    target_module = query.get("target_module") or None
    rows = repository.list_active_signals(
        user_id,
        now_utc=now,
        target_module=target_module,
        limit=20,
    )

    suppressed_count = 0
    visible_items: list[dict] = []
    for row in rows:
        if emotion_guard_active and row.rule_code in engine.HIGH_PRESSURE_RULES:
            suppressed_count += 1
            continue
        visible_items.append(row.to_dict())
        if len(visible_items) >= limit:
            break

    suppressed_reason = None
    if emotion_guard_active and suppressed_count > 0:
        suppressed_reason = "emotion_crushed"
    elif not visible_items and daily_generated >= engine.DAILY_SIGNAL_LIMIT:
        suppressed_reason = "daily_limit"
    elif not visible_items and cooldown_rules:
        suppressed_reason = "cooldown"

    return {
        "items": visible_items,
        "adoption_stats": adoption_stats,
        "preference_profile": preference_profile,
        "guardrail_state": _build_guardrail_state(
            push_enabled=True,
            personalized_rec=personalized_rec,
            emotion_guard_active=emotion_guard_active,
            current_emotion=current_emotion,
            daily_generated=daily_generated,
            cooldown_rules=cooldown_rules,
            suppressed_reason=suppressed_reason,
            suppressed_count=suppressed_count,
        ),
    }


def evaluate_signals(user_id: int, payload: dict, client_tz=None, *, now_utc: datetime | None = None) -> dict:
    """LOS-03/04/07：运行 5 大跨模块规则引擎 + 可选 AI 决策增强 + 疲惫/冷却/日上限护栏，刷新当前有效学习建议。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    now = _normalize_utc_naive(now_utc)
    local_date = _local_date_str(now, client_tz)

    push_enabled = _privacy_flag(portrait, "push_enabled", default=True)
    personalized_rec = _privacy_flag(portrait, "personalized_rec", default=True)
    use_ai = bool(payload.get("use_ai", True))
    max_signals = max(1, min(8, int(payload.get("max_signals") or 5)))
    companion_name_override = str(payload.get("companion_name") or "").strip()[:24]
    companion_style_override = str(payload.get("companion_style") or "").strip()[:160]

    cooldown_rules = repository.list_cooldown_rule_codes(user_id, now_utc=now)
    daily_generated = repository.count_signals_for_local_date(user_id, local_date)
    adoption_stats = _build_adoption_stats(user_id, now)
    preference_profile = _build_preference_profile(user_id, now, personalized_rec=personalized_rec)

    if not push_enabled:
        twin_info = _detect_live_emotion_and_companion(user_id, now)
        return {
            "items": [],
            "ai_powered": False,
            "created_count": 0,
            "updated_count": 0,
            "adoption_stats": adoption_stats,
            "preference_profile": preference_profile,
            "guardrail_state": _build_guardrail_state(
                push_enabled=False,
                personalized_rec=personalized_rec,
                emotion_guard_active=(twin_info["current_emotion"] == "crushed"),
                current_emotion=twin_info["current_emotion"],
                daily_generated=daily_generated,
                cooldown_rules=cooldown_rules,
                suppressed_reason="push_disabled",
                suppressed_count=0,
            ),
            "evaluated_at": iso_utc(now),
        }

    facts = _collect_cross_module_facts(
        user_id,
        now,
        client_tz,
        companion_name_override=companion_name_override,
        companion_style_override=companion_style_override,
    )
    candidates, rule_guard = engine.evaluate_rules(facts, preferences=preference_profile)
    emotion_guard_active = bool(rule_guard["emotion_guard_active"])
    emotion_suppressed_count = int(rule_guard["suppressed_count"])
    all_candidate_codes = {c["rule_code"] for c in candidates}

    existing_pending = repository.list_pending_signals(user_id)
    active_pending_by_code = {}
    for sig in existing_pending:
        exp = _to_utc_naive(sig.expires_at)
        if exp is None or exp > now:
            if sig.rule_code not in active_pending_by_code:
                active_pending_by_code[sig.rule_code] = sig

    # 护栏过滤：12h 忽略冷却 / 2h 稍后与采纳冷却 + 日上限 5 条（更新既有 pending 不占新名额）
    daily_remaining = max(0, engine.DAILY_SIGNAL_LIMIT - daily_generated)
    new_slots_used = 0
    blocked_by_cooldown = 0
    blocked_by_daily_limit = 0
    selected_candidates: list[dict] = []

    for cand in candidates:
        code = cand["rule_code"]
        if code in cooldown_rules:
            blocked_by_cooldown += 1
            continue
        if len(selected_candidates) >= max_signals:
            break
        if code in active_pending_by_code:
            selected_candidates.append(cand)
        elif new_slots_used < daily_remaining:
            selected_candidates.append(cand)
            new_slots_used += 1
        else:
            blocked_by_daily_limit += 1

    # LOS-04：有 API Key 且未关闭个性化时自动走 AI 增强排序与文案，调用外部 LLM 前先释放 DB 会话锁
    ai_powered = False
    final_candidates = selected_candidates
    if selected_candidates and use_ai and personalized_rec and _is_real_llm_configured():
        db.session.remove()
        final_candidates, ai_powered = _enhance_candidates_with_ai(
            user_id,
            selected_candidates,
            facts,
            emotion_guard_active=emotion_guard_active,
            preferences=preference_profile,
        )

    expires_at = now + timedelta(hours=engine.SIGNAL_TTL_HOURS)
    created_count = 0
    updated_count = 0

    try:
        pending_rows = repository.list_pending_signals(user_id, for_update=True)
        locked_pending_by_code = {}
        for sig in pending_rows:
            exp = _to_utc_naive(sig.expires_at)
            if exp is not None and exp <= now:
                sig.status = "expired"
                sig.updated_at = now
                continue
            if emotion_guard_active and sig.rule_code in engine.HIGH_PRESSURE_RULES:
                sig.status = "suppressed"
                sig.updated_at = now
                continue
            if sig.rule_code not in all_candidate_codes:
                sig.status = "expired"
                sig.updated_at = now
                continue
            if sig.rule_code in locked_pending_by_code:
                # 防异常重复 pending 行：仅保留最高优一条
                sig.status = "expired"
                sig.updated_at = now
            else:
                locked_pending_by_code[sig.rule_code] = sig

        current_daily_count = repository.count_signals_for_local_date(user_id, local_date)
        persisted_signals = []
        for cand in final_candidates:
            code = cand["rule_code"]
            existing = locked_pending_by_code.get(code)
            if existing is not None:
                existing.target_module = cand["target_module"]
                existing.priority = int(cand["priority"])
                existing.title = cand["title"][:64]
                existing.reason = cand["reason"][:255]
                existing.action_label = cand["action_label"][:32]
                existing.action_payload = dict(cand.get("action_payload") or {})
                existing.ai_enhanced = bool(cand.get("ai_enhanced", False))
                existing.expires_at = expires_at
                existing.updated_at = now
                persisted_signals.append(existing)
                updated_count += 1
            elif current_daily_count < engine.DAILY_SIGNAL_LIMIT:
                created = repository.insert_signal(
                    user_id,
                    rule_code=code,
                    target_module=cand["target_module"],
                    priority=int(cand["priority"]),
                    title=cand["title"][:64],
                    reason=cand["reason"][:255],
                    action_label=cand["action_label"][:32],
                    action_payload=dict(cand.get("action_payload") or {}),
                    ai_enhanced=bool(cand.get("ai_enhanced", False)),
                    local_date=local_date,
                    expires_at=expires_at,
                    now=now,
                )
                persisted_signals.append(created)
                created_count += 1
                current_daily_count += 1
            else:
                blocked_by_daily_limit += 1

        persisted_signals.sort(key=lambda s: (-int(s.priority or 0), -int(s.id or 0)))
        items_out = [s.to_dict() for s in persisted_signals[:max_signals]]
        final_daily_generated = repository.count_signals_for_local_date(user_id, local_date)
        final_cooldown_rules = repository.list_cooldown_rule_codes(user_id, now_utc=now)
        final_adoption = _build_adoption_stats(user_id, now)
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise

    suppressed_reason = None
    if blocked_by_daily_limit > 0 and not items_out:
        suppressed_reason = "daily_limit"
    elif emotion_guard_active and emotion_suppressed_count > 0:
        suppressed_reason = "emotion_crushed"
    elif blocked_by_daily_limit > 0:
        suppressed_reason = "daily_limit"
    elif blocked_by_cooldown > 0 and not items_out:
        suppressed_reason = "cooldown"

    return {
        "items": items_out,
        "ai_powered": ai_powered,
        "created_count": created_count,
        "updated_count": updated_count,
        "adoption_stats": final_adoption,
        "preference_profile": preference_profile,
        "guardrail_state": _build_guardrail_state(
            push_enabled=True,
            personalized_rec=personalized_rec,
            emotion_guard_active=emotion_guard_active,
            current_emotion=facts["current_emotion"],
            daily_generated=final_daily_generated,
            cooldown_rules=final_cooldown_rules,
            suppressed_reason=suppressed_reason,
            suppressed_count=emotion_suppressed_count + blocked_by_cooldown + blocked_by_daily_limit,
        ),
        "evaluated_at": iso_utc(now),
    }


def submit_signal_feedback(
    user_id: int,
    signal_id: int,
    payload: dict,
    client_tz=None,
    *,
    now_utc: datetime | None = None,
) -> dict:
    """LOS-06：提交建议反馈（采纳/稍后/忽略），驱动 12h 忽略冷却、2h 稍后/采纳冷却与采纳率统计。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    if signal_id <= 0 or signal_id > MAX_INT64:
        raise ApiError("NOT_FOUND", "学习建议不存在", 404)

    now = _normalize_utc_naive(now_utc)
    local_date = _local_date_str(now, client_tz)
    action = payload["action"]
    note = str(payload.get("note") or "")[:200]
    snooze_minutes = int(payload.get("snooze_minutes") or (engine.SNOOZE_COOLDOWN_HOURS * 60))

    try:
        signal = repository.get_signal_by_id(user_id, signal_id, for_update=True)
        if signal is None:
            db.session.rollback()
            raise ApiError("NOT_FOUND", "学习建议不存在", 404)

        duplicate = False
        if signal.status == action:
            existing_fb = repository.get_latest_feedback_for_signal(user_id, signal.id, action=action)
            if existing_fb is not None:
                duplicate = True
                fb_dict = existing_fb.to_dict()
                sig_dict = signal.to_dict()
            else:
                fb = repository.insert_signal_feedback(
                    user_id,
                    signal_id=signal.id,
                    rule_code=signal.rule_code,
                    action=action,
                    note=note,
                    local_date=local_date,
                    now=now,
                )
                fb_dict = fb.to_dict()
                sig_dict = signal.to_dict()
        else:
            if action == "dismissed":
                cooldown_until = now + timedelta(hours=engine.DISMISS_COOLDOWN_HOURS)
            elif action == "snoozed":
                cooldown_until = now + timedelta(minutes=snooze_minutes)
            else:
                cooldown_until = now + timedelta(hours=engine.ACCEPT_COOLDOWN_HOURS)

            signal.status = action
            signal.cooldown_until = cooldown_until
            signal.updated_at = now
            fb = repository.insert_signal_feedback(
                user_id,
                signal_id=signal.id,
                rule_code=signal.rule_code,
                action=action,
                note=note,
                local_date=local_date,
                now=now,
            )
            sig_dict = signal.to_dict()
            fb_dict = fb.to_dict()

        adoption_stats = _build_adoption_stats(user_id, now)
        daily_generated = repository.count_signals_for_local_date(user_id, local_date)
        cooldown_rules = repository.list_cooldown_rule_codes(user_id, now_utc=now)
        twin_info = _detect_live_emotion_and_companion(user_id, now)
        db.session.commit()
    except ApiError:
        raise
    except Exception:
        db.session.rollback()
        raise

    push_enabled = _privacy_flag(portrait, "push_enabled", default=True)
    personalized_rec = _privacy_flag(portrait, "personalized_rec", default=True)
    preference_profile = _build_preference_profile(user_id, now, personalized_rec=personalized_rec)
    return {
        "signal": sig_dict,
        "feedback": fb_dict,
        "duplicate": duplicate,
        "adoption_stats": adoption_stats,
        "preference_profile": preference_profile,
        "guardrail_state": _build_guardrail_state(
            push_enabled=push_enabled,
            personalized_rec=personalized_rec,
            emotion_guard_active=(twin_info["current_emotion"] == "crushed"),
            current_emotion=twin_info["current_emotion"],
            daily_generated=daily_generated,
            cooldown_rules=cooldown_rules,
            suppressed_reason=None if push_enabled else "push_disabled",
            suppressed_count=0,
        ),
    }


_WEEKDAY_LABELS = ("周一", "周二", "周三", "周四", "周五", "周六", "周日")


def _to_local_dt(dt_val, tz) -> datetime | None:
    if dt_val is None:
        return None
    aware = dt_val.replace(tzinfo=timezone.utc) if dt_val.tzinfo is None else dt_val.astimezone(timezone.utc)
    return aware.astimezone(tz)


def _generate_weekly_companion_letter(
    *,
    user_id: int,
    companion_name: str,
    companion_style: str,
    period_label: str,
    total_min: int,
    delta_pct: int | None,
    active_days: int,
    weak_subjects: list[dict],
    due_now: int,
    reviewed_this_week: int,
    retention_rate: int,
    wrongs_mastered: int,
    include_ai: bool,
    personalized_rec: bool,
) -> dict:
    """生成学伴本周学习鼓励信与下周小建议（配置 Key 时由 AI 现写，未配置或异常时稳定兜底）。"""
    name = engine._short_companion_name(companion_name) or "学伴"
    weak_names = [w["subject"] for w in weak_subjects[:2]]
    tips: list[str] = []
    if weak_names:
        tips.append(f"下周优先给「{weak_names[0]}」安排 2 轮 25 分钟错题攻坚，把卡壳点拆透。")
    if due_now > 0:
        tips.append(f"目前有 {due_now} 张闪卡临近遗忘窗口，每天花 5 分钟过一轮就能守住记忆保持率。")
    else:
        tips.append("闪卡节奏保持得很好，下周继续把新错题和核心概念随手沉淀成卡片。")
    if active_days < 4:
        tips.append("每天先用 15 分钟热身启动专注，比偶尔猛学一天更容易稳住节奏。")
    else:
        tips.append(f"本周保持了 {active_days} 天活跃打卡，继续守住这份稳定的学习惯性！")

    if total_min >= 300:
        headline = f"这周稳稳拿下了 {total_min} 分钟专注，节奏太赞啦！"
    elif total_min > 0:
        headline = f"这周累计专注 {total_min} 分钟，每一步都算数。"
    else:
        headline = "新的一周随时可以从一轮 15 分钟轻专注重新出发。"

    delta_desc = ""
    if delta_pct is not None:
        if delta_pct > 0:
            delta_desc = f"比上周提升了 {delta_pct}%，"
        elif delta_pct < 0:
            delta_desc = f"比上周轻缓了 {abs(delta_pct)}%，"

    weak_desc = (
        f"薄弱项集中在「{'、'.join(weak_names)}」，下周我陪你把这些错题逐个击破。"
        if weak_names
        else "各科错题控制得很稳，继续保持复盘习惯就好。"
    )
    fallback_body = (
        f"辛苦啦！{period_label}你一共专注了 {total_min} 分钟（活跃 {active_days} 天），{delta_desc}"
        f"复习了 {reviewed_this_week} 张闪卡、攻克 {wrongs_mastered} 道错题，当前记忆保持率约 {retention_rate}%。"
        f"{weak_desc}不用追求完美，按自己的步调慢慢往前走，我会一直在书房里陪着你。"
    )

    if include_ai and personalized_rec and _is_real_llm_configured():
        prompt = (
            f"你是用户的二次元学习陪伴伙伴「{name}」"
            + (f"（性格特点：{companion_style}）" if companion_style else "")
            + "。请根据下面这份真实周学习数据，写一段 80~140 字的中文周报鼓励信（直接输出正文，不要加标题、引号或列表），"
            "语气温暖真诚、不焦虑不说教，必须引用至少 2 个真实数据点，并给出温柔具体的下周行动祝福：\n"
            f"- 周期：{period_label}\n"
            f"- 本周专注：{total_min} 分钟（活跃 {active_days} 天，较上周变化 {delta_pct if delta_pct is not None else '无上周基准'}%）\n"
            f"- 闪卡：本周复习 {reviewed_this_week} 次，当前待复习 {due_now} 张，估计记忆保持率 {retention_rate}%\n"
            f"- 错题：本周攻克 {wrongs_mastered} 道，薄弱科目：{', '.join(weak_names) if weak_names else '暂无明显积压'}"
        )
        try:
            ai_text = ai_client.complete_chat(
                [
                    {"role": "system", "content": "你是星页学习空间的温暖二次元学伴，只输出自然流畅的中文鼓励段落。"},
                    {"role": "user", "content": prompt},
                ],
                user_id=user_id,
                temperature=0.75,
                max_tokens=260,
                mock_reply="",
            )
            cleaned = re.sub(r"\s+", " ", (ai_text or "").strip()).strip("「」\"'")
            if 24 <= len(cleaned) <= 320:
                return {
                    "companion_name": name,
                    "headline": headline,
                    "body": cleaned,
                    "ai_generated": True,
                    "tips": tips[:3],
                }
        except Exception:
            logger.warning("LOS weekly report AI letter failed, falling back to template", exc_info=True)

    return {
        "companion_name": name,
        "headline": headline,
        "body": fallback_body,
        "ai_generated": False,
        "tips": tips[:3],
    }


def get_weekly_report(
    user_id: int,
    *,
    week_offset: int = 0,
    include_ai: bool = False,
    companion_name: str = "",
    companion_style: str = "",
    client_tz=None,
    now_utc: datetime | None = None,
) -> dict:
    """LOS-08：按客户端时区聚合自然周（周一至周日）学习周报：专注趋势、薄弱科目、SM-2 遗忘曲线与学伴鼓励。"""
    import math
    from app.modules.brain.models import BrainFile, BrainFlashcard, BrainNote
    from app.modules.palace.models import PalaceItem
    from app.modules.solve.models import WrongQuestion
    from app.modules.timer.models import TimerSession, TimerStatus

    portrait = account_service.get_portrait_snapshot(user_id)
    personalized_rec = _privacy_flag(portrait, "personalized_rec", default=True)

    tz = client_tz or timezone.utc
    now_naive = _normalize_utc_naive(now_utc)
    now_aware = now_naive.replace(tzinfo=timezone.utc)
    local_now = now_aware.astimezone(tz)
    local_today = local_now.date()

    # 计算目标自然周（周一 00:00 ~ 下周一 00:00）
    this_monday = local_today - timedelta(days=local_today.weekday())
    week_start_date = this_monday + timedelta(days=week_offset * 7)
    week_end_date = week_start_date + timedelta(days=6)
    prev_start_date = week_start_date - timedelta(days=7)

    week_start_utc = datetime(
        week_start_date.year, week_start_date.month, week_start_date.day, tzinfo=tz
    ).astimezone(timezone.utc)
    week_end_excl_utc = datetime(
        (week_end_date + timedelta(days=1)).year,
        (week_end_date + timedelta(days=1)).month,
        (week_end_date + timedelta(days=1)).day,
        tzinfo=tz,
    ).astimezone(timezone.utc)
    prev_start_utc = datetime(
        prev_start_date.year, prev_start_date.month, prev_start_date.day, tzinfo=tz
    ).astimezone(timezone.utc)

    week_start_naive = week_start_utc.replace(tzinfo=None)
    week_end_excl_naive = week_end_excl_utc.replace(tzinfo=None)
    prev_start_naive = prev_start_utc.replace(tzinfo=None)

    # 1. 专注会话趋势（含上周对比）
    sessions = (
        db.session.execute(
            db.select(TimerSession).where(
                TimerSession.user_id == user_id,
                TimerSession.status == TimerStatus.COMPLETED,
                TimerSession.start_at >= prev_start_utc,
                TimerSession.start_at < week_end_excl_utc,
            )
        )
        .scalars()
        .all()
    )

    daily_sec: dict[str, int] = {}
    daily_cnt: dict[str, int] = {}
    for d_idx in range(7):
        d_str = (week_start_date + timedelta(days=d_idx)).isoformat()
        daily_sec[d_str] = 0
        daily_cnt[d_str] = 0

    subject_focus_sec: Counter[str] = Counter()
    total_sec = 0
    prev_week_sec = 0
    sessions_count = 0

    for s in sessions:
        dur = max(0, int(s.duration_sec or 0))
        ref_dt = _to_local_dt(s.end_at or s.start_at, tz)
        if ref_dt is None:
            continue
        d_key = ref_dt.date().isoformat()
        if week_start_date <= ref_dt.date() <= week_end_date:
            daily_sec[d_key] = daily_sec.get(d_key, 0) + dur
            daily_cnt[d_key] = daily_cnt.get(d_key, 0) + 1
            subject_focus_sec[(s.subject_tag or "未分类").strip() or "未分类"] += dur
            total_sec += dur
            sessions_count += 1
        elif prev_start_date <= ref_dt.date() < week_start_date:
            prev_week_sec += dur

    total_min = int(round(total_sec / 60))
    prev_week_min = int(round(prev_week_sec / 60))
    delta_pct = (
        int(round(((total_min - prev_week_min) / prev_week_min) * 100))
        if prev_week_min > 0
        else None
    )

    daily_trend = []
    best_day = None
    active_days = 0
    for d_idx in range(7):
        d_obj = week_start_date + timedelta(days=d_idx)
        d_str = d_obj.isoformat()
        mins = int(round(daily_sec[d_str] / 60))
        cnt = daily_cnt[d_str]
        if mins > 0 or cnt > 0:
            active_days += 1
        item = {
            "date": d_str,
            "weekday_label": _WEEKDAY_LABELS[d_idx],
            "minutes": mins,
            "sessions": cnt,
        }
        daily_trend.append(item)
        if mins > 0 and (best_day is None or mins > best_day["minutes"]):
            best_day = {"date": d_str, "weekday_label": _WEEKDAY_LABELS[d_idx], "minutes": mins}

    # 2. 错题本与薄弱科目诊断
    wrongs = (
        db.session.execute(db.select(WrongQuestion).where(WrongQuestion.user_id == user_id))
        .scalars()
        .all()
    )
    wrong_pending_by_subj: Counter[str] = Counter()
    wrong_mastered_by_subj: Counter[str] = Counter()
    wrongs_added_week = 0
    wrongs_mastered_week = 0

    for w in wrongs:
        subj = (w.subject_tag or "未分类").strip() or "未分类"
        if w.review_status == "mastered":
            wrong_mastered_by_subj[subj] += 1
            rev_local = _to_local_dt(w.reviewed_at or w.updated_at, tz)
            if rev_local and week_start_date <= rev_local.date() <= week_end_date:
                wrongs_mastered_week += 1
        else:
            wrong_pending_by_subj[subj] += 1
        cr_local = _to_local_dt(w.created_at, tz)
        if cr_local and week_start_date <= cr_local.date() <= week_end_date:
            wrongs_added_week += 1

    all_subjects = set(subject_focus_sec.keys()) | set(wrong_pending_by_subj.keys()) | set(wrong_mastered_by_subj.keys())
    distribution = []
    for subj in all_subjects:
        f_min = int(round(subject_focus_sec.get(subj, 0) / 60))
        pending = int(wrong_pending_by_subj.get(subj, 0))
        mastered = int(wrong_mastered_by_subj.get(subj, 0))
        share = int(round((f_min / total_min) * 100)) if total_min > 0 else 0
        distribution.append(
            {
                "subject": subj,
                "focus_min": f_min,
                "wrong_pending": pending,
                "wrong_mastered": mastered,
                "share_pct": share,
            }
        )
    distribution.sort(key=lambda x: (-x["focus_min"], -x["wrong_pending"], x["subject"]))

    weak_subjects = []
    for subj, pending in wrong_pending_by_subj.most_common(3):
        f_min = int(round(subject_focus_sec.get(subj, 0) / 60))
        if f_min < 30:
            reason = f"待攻错题 {pending} 道，本周投入 {f_min} 分钟偏少"
        else:
            reason = f"待攻错题 {pending} 道，建议结合错因专题复盘"
        weak_subjects.append(
            {
                "subject": subj,
                "pending_wrongs": int(pending),
                "focus_min": f_min,
                "reason": reason,
            }
        )

    # 3. SM-2 闪卡遗忘曲线与未来 7 天到期负荷
    cards = (
        db.session.execute(
            db.select(BrainFlashcard).where(
                BrainFlashcard.user_id == user_id,
                BrainFlashcard.deleted_at.is_(None),
            )
        )
        .scalars()
        .all()
    )
    total_cards = len(cards)
    reviewed_this_week = 0
    due_now = 0
    overdue_count = 0
    ease_vals: list[float] = []
    interval_vals: list[float] = []
    future_due_buckets = [0] * 7

    for c in cards:
        ease = max(1.3, min(3.0, int(c.ease_factor or 250) / 100.0))
        ease_vals.append(ease)
        interval_vals.append(max(1.0, float(c.interval_days or 1)))
        if c.last_review_at is not None and week_start_naive <= c.last_review_at < week_end_excl_naive:
            reviewed_this_week += 1
        if c.due_at is not None:
            if c.due_at <= now_naive:
                due_now += 1
                future_due_buckets[0] += 1
                if (now_naive - c.due_at).total_seconds() >= 24 * 3600:
                    overdue_count += 1
            else:
                diff_days = int((c.due_at - now_naive).total_seconds() // 86400) + 1
                if 1 <= diff_days < 7:
                    future_due_buckets[diff_days] += 1

    avg_ease = round(sum(ease_vals) / len(ease_vals), 2) if ease_vals else 2.5
    avg_stability = max(3.8, (sum(interval_vals) / len(interval_vals)) * (avg_ease / 2.0)) if interval_vals else 5.5
    if total_cards > 0:
        on_time_ratio = max(0.0, (total_cards - overdue_count) / total_cards)
        ease_factor_score = min(1.0, avg_ease / 2.6)
        retention_rate = int(round(max(25, min(99, (0.65 * on_time_ratio + 0.35 * ease_factor_score) * 100))))
    else:
        retention_rate = 100

    forgetting_curve = []
    # 平滑渐近遗忘曲线：R(t) = floor + (R0 - floor) * exp(-t / S)，避免低稳定度时后半段硬截断成死水平线
    curve_floor = 24.0
    for day_offset in range(7):
        d_obj = local_today + timedelta(days=day_offset)
        lbl = "今天" if day_offset == 0 else ("明天" if day_offset == 1 else f"{d_obj.month}/{d_obj.day}")
        decayed = curve_floor + max(0.0, retention_rate - curve_floor) * math.exp(-day_offset / avg_stability)
        est_ret = int(round(max(24, min(99, decayed))))
        forgetting_curve.append(
            {
                "day_offset": day_offset,
                "label": lbl,
                "due_count": future_due_buckets[day_offset],
                "estimated_retention_pct": est_ret,
            }
        )

    # 4. 智脑与记忆宫殿周活跃度
    notes_created = (
        db.session.execute(
            db.select(db.func.count(BrainNote.id)).where(
                BrainNote.user_id == user_id,
                BrainNote.deleted_at.is_(None),
                BrainNote.created_at >= week_start_naive,
                BrainNote.created_at < week_end_excl_naive,
            )
        ).scalar()
        or 0
    )
    files_uploaded = (
        db.session.execute(
            db.select(db.func.count(BrainFile.id)).where(
                BrainFile.user_id == user_id,
                BrainFile.deleted_at.is_(None),
                BrainFile.created_at >= week_start_naive,
                BrainFile.created_at < week_end_excl_naive,
            )
        ).scalar()
        or 0
    )
    palace_reviews = (
        db.session.execute(
            db.select(db.func.count(PalaceItem.id)).where(
                PalaceItem.user_id == user_id,
                PalaceItem.last_review_at.isnot(None),
                PalaceItem.last_review_at >= week_start_utc,
                PalaceItem.last_review_at < week_end_excl_utc,
            )
        ).scalar()
        or 0
    )

    period_label = f"{week_start_date.strftime('%m/%d')} – {week_end_date.strftime('%m/%d')}"
    letter = _generate_weekly_companion_letter(
        user_id=user_id,
        companion_name=companion_name,
        companion_style=companion_style,
        period_label=period_label,
        total_min=total_min,
        delta_pct=delta_pct,
        active_days=active_days,
        weak_subjects=weak_subjects,
        due_now=due_now,
        reviewed_this_week=reviewed_this_week,
        retention_rate=retention_rate,
        wrongs_mastered=wrongs_mastered_week,
        include_ai=include_ai,
        personalized_rec=personalized_rec,
    )

    return {
        "period": {
            "week_offset": week_offset,
            "start_date": week_start_date.isoformat(),
            "end_date": week_end_date.isoformat(),
            "label": period_label,
            "is_sunday_reminder": local_now.weekday() == 6 and week_offset == 0,
        },
        "focus": {
            "total_min": total_min,
            "prev_week_min": prev_week_min,
            "delta_pct": delta_pct,
            "sessions_count": sessions_count,
            "active_days": active_days,
            "avg_daily_min": int(round(total_min / 7)),
            "best_day": best_day,
            "daily_trend": daily_trend,
        },
        "subjects": {
            "distribution": distribution[:8],
            "weak_subjects": weak_subjects,
        },
        "flashcards": {
            "total_cards": total_cards,
            "reviewed_this_week": reviewed_this_week,
            "due_now": due_now,
            "overdue_count": overdue_count,
            "avg_ease": avg_ease,
            "retention_rate": retention_rate,
            "forgetting_curve": forgetting_curve,
        },
        "activity": {
            "notes_created": int(notes_created),
            "files_uploaded": int(files_uploaded),
            "wrongs_added": int(wrongs_added_week),
            "wrongs_mastered": int(wrongs_mastered_week),
            "palace_reviews": int(palace_reviews),
        },
        "companion_letter": letter,
        "generated_at": iso_utc(now_naive),
    }
