"""los 仓储层：所有查询强绑定 user_id，严禁跨模块查表/JOIN，不在 repo 层 commit。"""

from sqlalchemy import func, or_

from app.extensions import db
from app.modules.los.models import LosEvent, LosProfile, LosSignal, LosSignalFeedback, utcnow_naive


def insert_event(
    user_id: int,
    *,
    event_name: str,
    event_id: str,
    source_module: str,
    schema_version: str = "v1",
    payload: dict | None = None,
    occurred_at=None,
) -> LosEvent:
    now = utcnow_naive()
    ev = LosEvent(
        user_id=user_id,
        event_name=event_name,
        event_id=event_id,
        source_module=source_module,
        schema_version=schema_version,
        payload=dict(payload or {}),
        occurred_at=occurred_at or now,
        created_at=now,
    )
    db.session.add(ev)
    db.session.flush()
    return ev


def get_event_by_dedup(user_id: int, event_name: str, event_id: str, *, for_update: bool = False) -> LosEvent | None:
    stmt = db.select(LosEvent).where(
        LosEvent.user_id == user_id,
        LosEvent.event_name == event_name,
        LosEvent.event_id == event_id,
    )
    if for_update:
        stmt = stmt.with_for_update()
    return db.session.execute(stmt).scalar_one_or_none()


def list_events(user_id: int, *, limit: int = 5000) -> list[LosEvent]:
    """按最新优先取最近 limit 条再反转为正序，避免活跃用户超过上限后静默丢弃最新事件。"""
    rows = (
        db.session.execute(
            db.select(LosEvent)
            .where(LosEvent.user_id == user_id)
            .order_by(LosEvent.occurred_at.desc(), LosEvent.id.desc())
            .limit(limit)
        )
        .scalars()
        .all()
    )
    rows.reverse()
    return rows


def get_profile(user_id: int, *, for_update: bool = False) -> LosProfile | None:
    stmt = db.select(LosProfile).where(LosProfile.user_id == user_id)
    if for_update:
        stmt = stmt.with_for_update()
    return db.session.execute(stmt).scalar_one_or_none()


def upsert_profile(user_id: int, snapshot: dict, *, now=None) -> LosProfile:
    now = now or utcnow_naive()
    profile = get_profile(user_id, for_update=True)
    if profile is None:
        profile = LosProfile(
            user_id=user_id,
            focus_summary=snapshot["focus_summary"],
            weakness_summary=snapshot["weakness_summary"],
            emotion_summary=snapshot["emotion_summary"],
            review_summary=snapshot["review_summary"],
            last_event_id=snapshot.get("last_event_id"),
            rebuilt_at=now,
            created_at=now,
            updated_at=now,
        )
        db.session.add(profile)
        db.session.flush()
        return profile

    profile.focus_summary = snapshot["focus_summary"]
    profile.weakness_summary = snapshot["weakness_summary"]
    profile.emotion_summary = snapshot["emotion_summary"]
    profile.review_summary = snapshot["review_summary"]
    profile.last_event_id = snapshot.get("last_event_id")
    profile.rebuilt_at = now
    profile.updated_at = now
    db.session.flush()
    return profile


def list_active_signals(
    user_id: int,
    *,
    now_utc,
    target_module: str | None = None,
    limit: int = 20,
) -> list[LosSignal]:
    stmt = db.select(LosSignal).where(
        LosSignal.user_id == user_id,
        LosSignal.status == "pending",
        or_(LosSignal.expires_at.is_(None), LosSignal.expires_at > now_utc),
    )
    if target_module:
        stmt = stmt.where(LosSignal.target_module == target_module)
    stmt = stmt.order_by(LosSignal.priority.desc(), LosSignal.updated_at.desc(), LosSignal.id.desc()).limit(limit)
    return list(db.session.execute(stmt).scalars().all())


def list_pending_signals(user_id: int, *, for_update: bool = False) -> list[LosSignal]:
    stmt = (
        db.select(LosSignal)
        .where(LosSignal.user_id == user_id, LosSignal.status == "pending")
        .order_by(LosSignal.priority.desc(), LosSignal.id.desc())
    )
    if for_update:
        stmt = stmt.with_for_update()
    return list(db.session.execute(stmt).scalars().all())


def list_cooldown_rule_codes(user_id: int, *, now_utc) -> set[str]:
    rows = (
        db.session.execute(
            db.select(LosSignal.rule_code)
            .where(
                LosSignal.user_id == user_id,
                LosSignal.cooldown_until.isnot(None),
                LosSignal.cooldown_until > now_utc,
            )
            .distinct()
        )
        .scalars()
        .all()
    )
    return {str(code) for code in rows if code}


def count_signals_for_local_date(user_id: int, local_date: str) -> int:
    val = db.session.execute(
        db.select(func.count(LosSignal.id)).where(
            LosSignal.user_id == user_id,
            LosSignal.local_date == local_date,
        )
    ).scalar()
    return int(val or 0)


def get_signal_by_id(user_id: int, signal_id: int, *, for_update: bool = False) -> LosSignal | None:
    stmt = db.select(LosSignal).where(LosSignal.user_id == user_id, LosSignal.id == signal_id)
    if for_update:
        stmt = stmt.with_for_update()
    return db.session.execute(stmt).scalar_one_or_none()


def insert_signal(
    user_id: int,
    *,
    rule_code: str,
    target_module: str,
    priority: int,
    title: str,
    reason: str,
    action_label: str,
    action_payload: dict | None,
    ai_enhanced: bool,
    local_date: str,
    expires_at,
    now=None,
) -> LosSignal:
    now = now or utcnow_naive()
    sig = LosSignal(
        user_id=user_id,
        rule_code=rule_code,
        target_module=target_module,
        priority=int(priority),
        title=title,
        reason=reason,
        action_label=action_label,
        action_payload=dict(action_payload or {}),
        status="pending",
        ai_enhanced=bool(ai_enhanced),
        local_date=local_date,
        cooldown_until=None,
        expires_at=expires_at,
        created_at=now,
        updated_at=now,
    )
    db.session.add(sig)
    db.session.flush()
    return sig


def insert_signal_feedback(
    user_id: int,
    *,
    signal_id: int,
    rule_code: str,
    action: str,
    note: str,
    local_date: str,
    now=None,
) -> LosSignalFeedback:
    now = now or utcnow_naive()
    fb = LosSignalFeedback(
        user_id=user_id,
        signal_id=signal_id,
        rule_code=rule_code,
        action=action,
        note=note,
        local_date=local_date,
        created_at=now,
    )
    db.session.add(fb)
    db.session.flush()
    return fb


def get_latest_feedback_for_signal(
    user_id: int,
    signal_id: int,
    *,
    action: str | None = None,
) -> LosSignalFeedback | None:
    stmt = db.select(LosSignalFeedback).where(
        LosSignalFeedback.user_id == user_id,
        LosSignalFeedback.signal_id == signal_id,
    )
    if action:
        stmt = stmt.where(LosSignalFeedback.action == action)
    stmt = stmt.order_by(LosSignalFeedback.id.desc()).limit(1)
    return db.session.execute(stmt).scalar_one_or_none()


def get_feedback_counts_since(user_id: int, since_utc) -> dict[str, int]:
    rows = db.session.execute(
        db.select(LosSignalFeedback.action, func.count(LosSignalFeedback.id))
        .where(
            LosSignalFeedback.user_id == user_id,
            LosSignalFeedback.created_at >= since_utc,
        )
        .group_by(LosSignalFeedback.action)
    ).all()
    counts = {"accepted": 0, "snoozed": 0, "dismissed": 0}
    for action, cnt in rows:
        if action in counts:
            counts[action] = int(cnt or 0)
    return counts


def get_feedback_counts_by_rule_since(user_id: int, since_utc) -> dict[str, dict[str, int]]:
    """按 rule_code 聚合近 N 天三态反馈计数，供偏好权重自学习使用。"""
    rows = db.session.execute(
        db.select(
            LosSignalFeedback.rule_code,
            LosSignalFeedback.action,
            func.count(LosSignalFeedback.id),
        )
        .where(
            LosSignalFeedback.user_id == user_id,
            LosSignalFeedback.created_at >= since_utc,
        )
        .group_by(LosSignalFeedback.rule_code, LosSignalFeedback.action)
    ).all()
    by_rule: dict[str, dict[str, int]] = {}
    for rule_code, action, cnt in rows:
        code = str(rule_code or "").strip()
        if not code or action not in ("accepted", "snoozed", "dismissed"):
            continue
        bucket = by_rule.setdefault(code, {"accepted": 0, "snoozed": 0, "dismissed": 0})
        bucket[action] = int(cnt or 0)
    return by_rule
