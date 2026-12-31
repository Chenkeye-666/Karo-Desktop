"""twin 数据访问层：所有查询必须带 user_id 过滤，禁止跨模块查表，不在本层 commit。"""

import logging

from sqlalchemy import case, func
from sqlalchemy.exc import IntegrityError

from app.extensions import db
from app.modules.twin.models import (
    NotificationLog,
    TwinBond,
    TwinMemory,
    TwinMessage,
    TwinProactiveReply,
    TwinProfile,
    TwinStudySession,
    utcnow_naive,
)

logger = logging.getLogger(__name__)


def get_twin_profile(user_id, *, for_update=False):
    """按 user_id 查 twin_profile。（TWN-02 / TWN-07）"""
    stmt = db.select(TwinProfile).where(TwinProfile.user_id == user_id)
    if for_update:
        stmt = stmt.with_for_update()
    return db.session.execute(stmt).scalar_one_or_none()


def create_twin_profile(
    user_id,
    *,
    avatar_id="a1",
    personality=None,
    catchphrases=None,
    weakness=None,
    emotion="calm",
    intimacy=0,
    mood_today="",
    now=None,
):
    """创建 twin_profile 并 flush（不 commit）。"""
    ts = now or utcnow_naive()
    profile = TwinProfile(
        user_id=user_id,
        avatar_id=avatar_id,
        personality=list(personality or []),
        catchphrases=list(catchphrases or []),
        weakness=list(weakness or []),
        emotion=emotion,
        intimacy=intimacy,
        mood_today=mood_today,
        created_at=ts,
        updated_at=ts,
    )
    db.session.add(profile)
    db.session.flush()
    return profile


def increment_intimacy(user_id, delta, now=None):
    """原子累加亲密度（只增不减，避免并发丢失更新；不 commit）。（TWN-07）"""
    ts = now or utcnow_naive()
    base = case((TwinProfile.intimacy < 0, 0), else_=TwinProfile.intimacy)
    res = db.session.execute(
        db.update(TwinProfile)
        .where(TwinProfile.user_id == user_id)
        .values(intimacy=base + int(delta), updated_at=ts)
    )
    return res.rowcount


def claim_daily_login_intimacy(user_id, local_date, delta, now=None):
    """按客户端自然日单调递增原子抢占 daily_login 亲密度（防同日重刷与时区回退刷分；不 commit）。（TWN-07）"""
    ts = now or utcnow_naive()
    base = case((TwinProfile.intimacy < 0, 0), else_=TwinProfile.intimacy)
    res = db.session.execute(
        db.update(TwinProfile)
        .where(
            TwinProfile.user_id == user_id,
            TwinProfile.last_daily_login_date < local_date,
        )
        .values(
            intimacy=base + int(delta),
            last_daily_login_date=local_date,
            updated_at=ts,
        )
    )
    return res.rowcount == 1


def get_latest_user_message_emotion_between(user_id, start_utc, end_utc):
    """查询指定 UTC 区间内用户最新一条消息的情绪标签（对齐 idx_msg_user_time 索引）。（TWN-05）"""
    return db.session.execute(
        db.select(TwinMessage.emotion)
        .where(
            TwinMessage.user_id == user_id,
            TwinMessage.role == "user",
            TwinMessage.created_at >= start_utc,
            TwinMessage.created_at < end_utc,
        )
        .order_by(TwinMessage.created_at.desc(), TwinMessage.id.desc())
        .limit(1)
    ).scalar_one_or_none()


def get_twin_bond(user_id, avatar_id, *, for_update=False):
    """按 (user_id, avatar_id) 查指定学伴的独立羁绊记录。"""
    stmt = db.select(TwinBond).where(
        TwinBond.user_id == user_id,
        TwinBond.avatar_id == avatar_id,
    )
    if for_update:
        stmt = stmt.with_for_update()
    return db.session.execute(stmt).scalar_one_or_none()


def list_twin_bonds(user_id):
    """列出用户全部学伴的独立羁绊记录。"""
    return (
        db.session.execute(
            db.select(TwinBond)
            .where(TwinBond.user_id == user_id)
            .order_by(TwinBond.id.asc())
        )
        .scalars()
        .all()
    )


def create_twin_bond(user_id, avatar_id, *, intimacy=0, last_daily_login_date="", now=None):
    """创建单个学伴独立羁绊记录并 flush（不 commit）。"""
    ts = now or utcnow_naive()
    bond = TwinBond(
        user_id=user_id,
        avatar_id=avatar_id,
        intimacy=int(intimacy or 0),
        last_daily_login_date=last_daily_login_date or "",
        created_at=ts,
        updated_at=ts,
    )
    db.session.add(bond)
    db.session.flush()
    return bond


def increment_bond_intimacy(user_id, avatar_id, delta, now=None):
    """原子累加指定学伴的独立亲密度（只增不减，不 commit）。"""
    ts = now or utcnow_naive()
    base = case((TwinBond.intimacy < 0, 0), else_=TwinBond.intimacy)
    res = db.session.execute(
        db.update(TwinBond)
        .where(TwinBond.user_id == user_id, TwinBond.avatar_id == avatar_id)
        .values(intimacy=base + int(delta), updated_at=ts)
    )
    return res.rowcount


def claim_daily_login_bond_intimacy(user_id, avatar_id, local_date, delta, now=None):
    """按客户端自然日单调递增原子抢占指定学伴的 daily_login 亲密度（不 commit）。"""
    ts = now or utcnow_naive()
    base = case((TwinBond.intimacy < 0, 0), else_=TwinBond.intimacy)
    res = db.session.execute(
        db.update(TwinBond)
        .where(
            TwinBond.user_id == user_id,
            TwinBond.avatar_id == avatar_id,
            TwinBond.last_daily_login_date < local_date,
        )
        .values(
            intimacy=base + int(delta),
            last_daily_login_date=local_date,
            updated_at=ts,
        )
    )
    return res.rowcount == 1


def list_twin_messages(user_id, *, avatar_id=None, before_id=None, limit=20):
    """按 id 倒序游标分页查询 twin_message（按 avatar_id 隔离聊天室；avatar_id=None 时查全量导出）。（TWN-08）"""
    stmt = db.select(TwinMessage).where(TwinMessage.user_id == user_id)
    if avatar_id is not None:
        stmt = stmt.where(TwinMessage.avatar_id == avatar_id)
    if before_id is not None:
        stmt = stmt.where(TwinMessage.id < before_id)
    stmt = stmt.order_by(TwinMessage.id.desc()).limit(limit + 1)
    rows = db.session.execute(stmt).scalars().all()
    has_more = len(rows) > limit
    items = rows[:limit]
    next_before_id = items[-1].id if has_more and items else None
    return items, next_before_id


def get_recent_twin_messages(user_id, *, avatar_id=None, limit=20):
    """读取最近 N 条消息（默认近 10 轮 = 20 条，按 avatar_id 隔离避免跨角色串味），按 id 升序返回。（TWN-03）"""
    stmt = db.select(TwinMessage).where(TwinMessage.user_id == user_id)
    if avatar_id is not None:
        stmt = stmt.where(TwinMessage.avatar_id == avatar_id)
    stmt = stmt.order_by(TwinMessage.id.desc()).limit(limit)
    rows = db.session.execute(stmt).scalars().all()
    rows.reverse()
    return rows


def add_twin_message_pair(
    user_id,
    *,
    avatar_id="a1",
    user_content,
    assistant_content,
    emotion="",
    user_created_at=None,
    assistant_created_at=None,
):
    """在同一事务中按顺序插入 user 与 assistant 两条消息并 flush（不 commit）。（TWN-03）"""
    u_ts = user_created_at or utcnow_naive()
    a_ts = assistant_created_at or utcnow_naive()
    if a_ts < u_ts:
        a_ts = u_ts

    user_msg = TwinMessage(
        user_id=user_id,
        avatar_id=avatar_id,
        role="user",
        content=user_content,
        emotion=emotion,
        created_at=u_ts,
    )
    db.session.add(user_msg)
    db.session.flush()

    assistant_msg = TwinMessage(
        user_id=user_id,
        avatar_id=avatar_id,
        role="assistant",
        content=assistant_content,
        emotion=emotion,
        created_at=a_ts,
    )
    db.session.add(assistant_msg)
    db.session.flush()
    return user_msg, assistant_msg


def clear_twin_messages(user_id, *, avatar_id):
    """清空本人指定学伴的全部对话记录（不影响其他学伴、羁绊与长期学习记忆；不 commit）。"""
    res = db.session.execute(
        db.delete(TwinMessage).where(
            TwinMessage.user_id == user_id,
            TwinMessage.avatar_id == avatar_id,
        )
    )
    return int(res.rowcount or 0)


def delete_twin_message(user_id, message_id):
    """按 (user_id, id) 删除本人单条对话消息（越权或不存在返回 False；不 commit）。"""
    res = db.session.execute(
        db.delete(TwinMessage).where(
            TwinMessage.user_id == user_id,
            TwinMessage.id == message_id,
        )
    )
    return (res.rowcount or 0) > 0


def get_latest_message_time(user_id):
    """查询用户最近一条消息的 UTC 时间（对齐 idx_msg_user_time 索引，供 TWN-06 间隔评估）。"""
    return db.session.execute(
        db.select(TwinMessage.created_at)
        .where(TwinMessage.user_id == user_id)
        .order_by(TwinMessage.created_at.desc(), TwinMessage.id.desc())
        .limit(1)
    ).scalar_one_or_none()


def list_twin_memories(user_id, *, limit=200):
    """按 updated_at DESC, id DESC 查询本人全部长期记忆（最多 limit 条）。（TWN-04）"""
    return (
        db.session.execute(
            db.select(TwinMemory)
            .where(TwinMemory.user_id == user_id)
            .order_by(TwinMemory.updated_at.desc(), TwinMemory.id.desc())
            .limit(limit)
        )
        .scalars()
        .all()
    )


def upsert_twin_memory(
    user_id,
    *,
    memory_type,
    content,
    content_hash,
    source_message_id=None,
    max_items=200,
    now=None,
):
    """按 (user_id, content_hash) 幂等写入或刷新长期记忆，并维持单用户 <= max_items 上限（不 commit）。（TWN-04）"""
    ts = now or utcnow_naive()
    existing = db.session.execute(
        db.select(TwinMemory).where(
            TwinMemory.user_id == user_id,
            TwinMemory.content_hash == content_hash,
        )
    ).scalar_one_or_none()

    if existing is not None:
        existing.updated_at = ts
        if source_message_id is not None:
            existing.source_message_id = source_message_id
        db.session.flush()
        return existing

    mem = TwinMemory(
        user_id=user_id,
        memory_type=memory_type,
        content=content,
        content_hash=content_hash,
        source_message_id=source_message_id,
        created_at=ts,
        updated_at=ts,
    )
    try:
        with db.session.begin_nested():
            db.session.add(mem)
            db.session.flush()
    except IntegrityError:
        # MySQL REPEATABLE READ 下 SAVEPOINT 回滚不刷新读快照，必须走当前读（FOR UPDATE）穿透旧快照
        existing = db.session.execute(
            db.select(TwinMemory)
            .where(
                TwinMemory.user_id == user_id,
                TwinMemory.content_hash == content_hash,
            )
            .with_for_update()
        ).scalar_one_or_none()
        if existing is not None:
            existing.updated_at = ts
            if source_message_id is not None:
                existing.source_message_id = source_message_id
            db.session.flush()
            return existing
        # 极端并发下刚被淘汰或外部删行时仅记日志，绝不因辅助记忆写入冲突回滚主对话消息
        logger.warning("twin_memory concurrent upsert skipped after IntegrityError: user_id=%s", user_id)
        return None

    total = db.session.execute(
        db.select(func.count(TwinMemory.id)).where(TwinMemory.user_id == user_id)
    ).scalar() or 0
    if max_items > 0 and total > max_items:
        overflow = int(total - max_items)
        stale_ids = (
            db.session.execute(
                db.select(TwinMemory.id)
                .where(TwinMemory.user_id == user_id)
                .order_by(TwinMemory.updated_at.asc(), TwinMemory.id.asc())
                .limit(overflow)
            )
            .scalars()
            .all()
        )
        if stale_ids:
            db.session.execute(
                db.delete(TwinMemory).where(
                    TwinMemory.user_id == user_id,
                    TwinMemory.id.in_(stale_ids),
                )
            )
    return mem


def search_twin_memory(user_id, payload=None):
    """兼容旧签名入口：查本人全部长期记忆供 service 层 BM25+ 排序。（TWN-04）"""
    del payload
    return list_twin_memories(user_id)


def paginate_twin_memories(user_id, *, memory_type=None, page=1, page_size=20):
    """按 created_at DESC, id DESC 分页查询本人长期记忆，支持 memory_type 筛选，返回 (items, total)。（TWN-04）"""
    filters = [TwinMemory.user_id == user_id]
    if memory_type:
        filters.append(TwinMemory.memory_type == memory_type)

    total = db.session.execute(db.select(func.count(TwinMemory.id)).where(*filters)).scalar() or 0
    offset = (page - 1) * page_size
    items = (
        db.session.execute(
            db.select(TwinMemory)
            .where(*filters)
            .order_by(TwinMemory.created_at.desc(), TwinMemory.id.desc())
            .offset(offset)
            .limit(page_size)
        )
        .scalars()
        .all()
    )
    return items, int(total)


def delete_twin_memory(user_id, memory_id):
    """原子删除本人指定单条长期记忆（带 user_id 过滤，不 commit）。（TWN-04）"""
    res = db.session.execute(
        db.delete(TwinMemory).where(
            TwinMemory.user_id == user_id,
            TwinMemory.id == memory_id,
        )
    )
    return res.rowcount == 1


def update_twin_memory(
    user_id,
    memory_id,
    *,
    memory_type,
    content,
    content_hash,
    source_message_id=None,
    now=None,
):
    """碰撞安全地覆盖更新本人单条长期记忆（若目标指纹已存在于同用户另一条记录，则合并并删去旧冗余行；不 commit）。"""
    ts = now or utcnow_naive()
    target = db.session.execute(
        db.select(TwinMemory).where(
            TwinMemory.user_id == user_id,
            TwinMemory.id == memory_id,
        )
    ).scalar_one_or_none()
    if target is None:
        return None

    duplicate = db.session.execute(
        db.select(TwinMemory).where(
            TwinMemory.user_id == user_id,
            TwinMemory.content_hash == content_hash,
            TwinMemory.id != memory_id,
        )
    ).scalar_one_or_none()
    if duplicate is not None:
        duplicate.memory_type = memory_type
        duplicate.updated_at = ts
        if source_message_id is not None:
            duplicate.source_message_id = source_message_id
        db.session.delete(target)
        db.session.flush()
        return duplicate

    target.memory_type = memory_type
    target.content = content
    target.content_hash = content_hash
    target.updated_at = ts
    if source_message_id is not None:
        target.source_message_id = source_message_id
    db.session.flush()
    return target


def count_notifications_for_day(user_id, local_date, *, avatar_id=None):
    """统计用户在指定客户端自然日已发主动消息数（按角色隔离）。（TWN-06）"""
    stmt = db.select(func.count(NotificationLog.id)).where(
        NotificationLog.user_id == user_id,
        NotificationLog.local_date == local_date,
    )
    if avatar_id is not None:
        stmt = stmt.where(NotificationLog.avatar_id == avatar_id)
    return int(db.session.execute(stmt).scalar() or 0)


def count_notifications_since(user_id, since_utc, *, avatar_id=None):
    """统计用户在滚动时间窗口内已发主动消息数（防跨时区切换绕过日上限，按角色隔离）。（TWN-06）"""
    stmt = db.select(func.count(NotificationLog.id)).where(
        NotificationLog.user_id == user_id,
        NotificationLog.created_at >= since_utc,
    )
    if avatar_id is not None:
        stmt = stmt.where(NotificationLog.avatar_id == avatar_id)
    return int(db.session.execute(stmt).scalar() or 0)


def has_recent_notification_for_scene(user_id, scene, since_utc, *, avatar_id=None):
    """检查指定角色的同类主动消息是否仍在冷却期内。（TWN-06）"""
    stmt = db.select(NotificationLog.id).where(
        NotificationLog.user_id == user_id,
        NotificationLog.scene == scene,
        NotificationLog.created_at >= since_utc,
    )
    if avatar_id is not None:
        stmt = stmt.where(NotificationLog.avatar_id == avatar_id)
    row = db.session.execute(stmt.limit(1)).scalar_one_or_none()
    return row is not None


def create_notification_log(
    user_id,
    *,
    scene,
    title,
    content,
    local_date,
    avatar_id="a1",
    status="delivered",
    now=None,
):
    """写入主动消息发送日志并 flush（按 avatar_id 隔离，不 commit）。（TWN-06）"""
    ts = now or utcnow_naive()
    rec = NotificationLog(
        user_id=user_id,
        avatar_id=avatar_id or "a1",
        scene=scene,
        title=title,
        content=content,
        local_date=local_date,
        status=status,
        created_at=ts,
    )
    db.session.add(rec)
    db.session.flush()
    return rec


def list_proactive_messages(user_id, *, avatar_id=None, limit=20):
    """按 id 倒序查询本人（可选按 avatar_id 隔离）最近主动消息列表。（TWN-06）"""
    stmt = db.select(NotificationLog).where(NotificationLog.user_id == user_id)
    if avatar_id is not None:
        stmt = stmt.where(NotificationLog.avatar_id == avatar_id)
    return (
        db.session.execute(
            stmt.order_by(NotificationLog.id.desc()).limit(limit)
        )
        .scalars()
        .all()
    )


def get_notification_log_by_id(user_id, note_id):
    """按 (user_id, note_id) 查单张小纸条（防越权）。（TWN-09）"""
    return db.session.execute(
        db.select(NotificationLog).where(
            NotificationLog.user_id == user_id,
            NotificationLog.id == note_id,
        )
    ).scalar_one_or_none()


def list_proactive_replies(user_id, note_id):
    """按 id 正序查询单张小纸条背面的全部往来回信。（TWN-09）"""
    return (
        db.session.execute(
            db.select(TwinProactiveReply)
            .where(
                TwinProactiveReply.user_id == user_id,
                TwinProactiveReply.notification_id == note_id,
            )
            .order_by(TwinProactiveReply.id.asc())
        )
        .scalars()
        .all()
    )


def list_proactive_replies_for_notes(user_id, note_ids):
    """批量查询多张小纸条背面的往来回信，按 notification_id 分组（防 N+1）。（TWN-06 / TWN-09）"""
    if not note_ids:
        return {}
    rows = (
        db.session.execute(
            db.select(TwinProactiveReply)
            .where(
                TwinProactiveReply.user_id == user_id,
                TwinProactiveReply.notification_id.in_(list(note_ids)),
            )
            .order_by(TwinProactiveReply.id.asc())
        )
        .scalars()
        .all()
    )
    grouped = {}
    for row in rows:
        grouped.setdefault(row.notification_id, []).append(row)
    return grouped


def create_proactive_reply(user_id, *, notification_id, avatar_id, role, content, ai_generated=False, now=None):
    """写入单条小纸条背面往来回信并 flush（不 commit）。（TWN-09）"""
    ts = now or utcnow_naive()
    rec = TwinProactiveReply(
        user_id=user_id,
        notification_id=notification_id,
        avatar_id=avatar_id,
        role=role,
        content=content,
        ai_generated=bool(ai_generated),
        created_at=ts,
    )
    db.session.add(rec)
    db.session.flush()
    return rec


def get_twin_mood(user_id):
    """查 twin_profile.emotion/mood_today；必须带 user_id。（TWN-05）"""
    return get_twin_profile(user_id)


def get_active_study_session(user_id):
    """获取当前用户正在进行中的带学复习计划（最多 1 个活跃焦点）。"""
    return db.session.execute(
        db.select(TwinStudySession)
        .where(
            TwinStudySession.user_id == user_id,
            TwinStudySession.status == "active",
        )
        .order_by(TwinStudySession.updated_at.desc(), TwinStudySession.id.desc())
        .limit(1)
    ).scalar_one_or_none()


def get_study_session_by_id(user_id, session_id):
    """按 (user_id, session_id) 查单条带学计划（防越权）。"""
    return db.session.execute(
        db.select(TwinStudySession).where(
            TwinStudySession.user_id == user_id,
            TwinStudySession.id == session_id,
        )
    ).scalar_one_or_none()


def list_study_sessions(user_id, *, limit=12):
    """按活跃优先、最近更新倒序返回用户的带学计划列表。"""
    status_order = case((TwinStudySession.status == "active", 0), else_=1)
    return (
        db.session.execute(
            db.select(TwinStudySession)
            .where(TwinStudySession.user_id == user_id)
            .order_by(status_order.asc(), TwinStudySession.updated_at.desc(), TwinStudySession.id.desc())
            .limit(limit)
        )
        .scalars()
        .all()
    )


def archive_active_study_sessions(user_id, *, exclude_id=None, now=None):
    """将用户其他进行中的带学计划归档为 archived，确保单焦点清晰（不 commit）。"""
    ts = now or utcnow_naive()
    stmt = db.select(TwinStudySession).where(
        TwinStudySession.user_id == user_id,
        TwinStudySession.status == "active",
    )
    if exclude_id is not None:
        stmt = stmt.where(TwinStudySession.id != exclude_id)
    rows = db.session.execute(stmt).scalars().all()
    for row in rows:
        row.status = "archived"
        row.updated_at = ts
    if rows:
        db.session.flush()
    return len(rows)


def create_study_session(
    user_id,
    *,
    avatar_id,
    title,
    subject_tag,
    source_file_id=None,
    source_file_title="",
    next_chunk_offset=0,
    steps=None,
    current_step_index=0,
    now=None,
):
    """创建新的交互式带学计划并 flush（不 commit）。"""
    ts = now or utcnow_naive()
    rec = TwinStudySession(
        user_id=user_id,
        avatar_id=avatar_id,
        title=title,
        subject_tag=subject_tag,
        source_file_id=source_file_id,
        source_file_title=source_file_title or "",
        next_chunk_offset=max(0, int(next_chunk_offset or 0)),
        steps_json=list(steps or []),
        current_step_index=max(0, int(current_step_index or 0)),
        status="active",
        created_at=ts,
        updated_at=ts,
    )
    db.session.add(rec)
    db.session.flush()
    return rec


def delete_study_session(user_id, session_id):
    """按 (user_id, session_id) 删除带学计划（不 commit）。"""
    res = db.session.execute(
        db.delete(TwinStudySession).where(
            TwinStudySession.user_id == user_id,
            TwinStudySession.id == session_id,
        )
    )
    return int(res.rowcount or 0)
