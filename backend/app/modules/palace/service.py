"""palace 服务层：多房间记忆宫殿（每套主题对应一间独立房间）+ 家具/多书入柜/跨房搬家/全局成就摆件。"""

from datetime import timedelta, timezone

from sqlalchemy.exc import IntegrityError

from app.common.errors import ApiError
from app.common.response import iso_utc
from app.extensions import db
from app.modules.account import service as account_service
from app.modules.brain import service as brain_service
from app.modules.palace import repository
from app.modules.palace.models import (
    DEFAULT_ITEMS,
    DEFAULT_THEME,
    MAX_BOOKS_PER_ITEM,
    MAX_ITEMS,
    REWARD_SKINS,
    ROOM_DEFAULT_NAMES,
    ROOM_THEMES,
    _utcnow,
)
from app.modules.solve import service as solve_service


def _base_reward_skin(skin_id: str | None) -> str | None:
    """提取成就摆件基础皮肤名（兼容 reward_orrery 与 reward_orrery:cuphead 变体）。"""
    if not skin_id:
        return None
    base = skin_id.split(":", 1)[0]
    return base if base in REWARD_SKINS else None


def _ensure_initial_room(user_id):
    """确保用户至少有一间活跃房间：若尚无任何房间，则创建默认 library 房 + 2 件迎新物品。"""
    room = repository.get_room_by_user(user_id)
    if room is not None:
        return room
    try:
        room = repository.create_room(user_id, theme=DEFAULT_THEME, is_active=True)
        for item_type, grid_x, grid_y, z_index in DEFAULT_ITEMS:
            repository.add_item(room.id, user_id, item_type, grid_x, grid_y, "", z_index, "")
        db.session.commit()
        return room
    except IntegrityError:
        db.session.rollback()
        room = repository.get_room_by_user(user_id)
        if room is None:
            raise
        return room


def _ensure_room_for_theme(user_id, theme, *, activate=False):
    """按主题获取独立房间；若该主题房间尚不存在，则创建为完全空房间（0 件家具）。"""
    if theme not in ROOM_THEMES:
        raise ApiError("VALIDATION_ERROR", "不支持的房间主题", 422)

    room = repository.get_room_by_theme(user_id, theme)
    if room is None:
        try:
            room = repository.create_room(user_id, theme=theme, name="", is_active=activate)
            if activate:
                repository.set_active_room(user_id, room.id)
                room.is_active = True
            db.session.commit()
            return room
        except IntegrityError:
            db.session.rollback()
            room = repository.get_room_by_theme(user_id, theme)
            if room is None:
                raise

    if activate and not room.is_active:
        repository.set_active_room(user_id, room.id)
        room.is_active = True
        room.updated_at = _utcnow()
        db.session.commit()
    return room


def _pick_slot(room, occupied, target_x, target_y):
    """在未占用格中选曼哈顿距离最小者（同距优先 grid_y 小、再 grid_x 小）；无空位返回 None。"""
    candidates = [
        (x, y)
        for x in range(room.grid_w)
        for y in range(room.grid_h)
        if (x, y) not in occupied
    ]
    if not candidates:
        return None
    return min(candidates, key=lambda p: (abs(p[0] - target_x) + abs(p[1] - target_y), p[1], p[0]))


def _get_resource(user_id, link_type, link_id):
    """按 link_type 走 brain/solve 的 get_linkable_resource；非法/不存在/越权返回 None。"""
    if link_type in ("file", "note"):
        return brain_service.get_linkable_resource(user_id, link_type, link_id)
    return solve_service.get_linkable_resource(user_id, link_type, link_id)


_BOOK_SPINE_PALETTE = {
    "note": ("#2b6cb0", "#2f855a", "#6b46c1", "#2c7a7b", "#9b2c2c"),
    "file": ("#b7791f", "#2b6cb0", "#4a5568", "#285e61"),
    "wrong": ("#c05621", "#b83280", "#9b2c2c"),
}


def _pick_spine_color(link_type: str, link_id: int, requested: str = "") -> str:
    if requested and requested.startswith("#") and len(requested) in (4, 7):
        return requested
    palette = _BOOK_SPINE_PALETTE.get(link_type, _BOOK_SPINE_PALETTE["note"])
    return palette[int(link_id) % len(palette)]


def _serialize_item_with_books(item, books_map=None, room_map=None):
    if books_map is not None:
        books = books_map.get(item.id, [])
    else:
        books = repository.list_books_for_item(item.user_id, item.id)
    data = item.to_dict(books=books)
    if room_map is not None:
        rm = room_map.get(item.room_id)
        if rm is not None:
            data["room_theme"] = rm.theme
            data["room_name"] = rm.display_name
    return data


def _build_rooms_overview(user_id, active_theme, *, all_rooms=None, all_items=None, books_map=None):
    """构建全部 4 间宫殿房间的导览摘要列表（未踏入的房间以 0 件空房呈现）。"""
    rooms = all_rooms if all_rooms is not None else repository.list_rooms_by_user(user_id)
    items = all_items if all_items is not None else repository.list_items(user_id)
    bmap = books_map if books_map is not None else repository.list_books_for_user(user_id)

    by_theme = {r.theme: r for r in rooms}
    item_count_by_room: dict[int, int] = {}
    book_count_by_room: dict[int, int] = {}
    for it in items:
        item_count_by_room[it.room_id] = item_count_by_room.get(it.room_id, 0) + 1
        book_count_by_room[it.room_id] = book_count_by_room.get(it.room_id, 0) + len(bmap.get(it.id, []))

    overview = []
    for theme in ROOM_THEMES:
        rm = by_theme.get(theme)
        default_name = ROOM_DEFAULT_NAMES.get(theme, theme)
        overview.append(
            {
                "id": rm.id if rm is not None else None,
                "theme": theme,
                "name": rm.display_name if rm is not None else default_name,
                "custom_name": rm.name if rm is not None else "",
                "default_name": default_name,
                "is_active": theme == active_theme,
                "initialized": rm is not None,
                "item_count": item_count_by_room.get(rm.id, 0) if rm is not None else 0,
                "book_count": book_count_by_room.get(rm.id, 0) if rm is not None else 0,
            }
        )
    return overview


def _room_payload(user_id, room):
    all_rooms = repository.list_rooms_by_user(user_id)
    room_map = {r.id: r for r in all_rooms}
    all_items = repository.list_items(user_id)
    books_map = repository.list_books_for_user(user_id)
    room_items = [it for it in all_items if it.room_id == room.id]
    return {
        "room": room.to_dict(),
        "items": [_serialize_item_with_books(item, books_map, room_map) for item in room_items],
        "rooms": _build_rooms_overview(
            user_id,
            room.theme,
            all_rooms=all_rooms,
            all_items=all_items,
            books_map=books_map,
        ),
    }


def get_room(user_id, theme=None):
    """PLS-01：房间初始化 / 读取（不传 theme 返回当前活跃房；传 theme 则推门进入该独立房间）。"""
    account_service.ensure_active_user(user_id)
    if theme:
        room = _ensure_room_for_theme(user_id, theme, activate=True)
    else:
        room = _ensure_initial_room(user_id)
    return _room_payload(user_id, room)


def create_item(user_id, payload):
    """PLS-02：摆放物品（目标格被占则按曼哈顿距离就近避让；成就摆件全宫殿限摆一件）。"""
    account_service.ensure_active_user(user_id)
    requested_theme = payload.get("room_theme")
    if requested_theme:
        room = _ensure_room_for_theme(user_id, requested_theme, activate=False)
    else:
        room = _ensure_initial_room(user_id)

    target_room_id = room.id
    target_x = payload["grid_x"]
    target_y = payload["grid_y"]
    if not (0 <= target_x < room.grid_w) or not (0 <= target_y < room.grid_h):
        raise ApiError("VALIDATION_ERROR", "坐标超出房间边界", 422)

    item_type = payload["item_type"]
    skin_id = payload.get("skin_id") or ""
    z_index = payload.get("z_index", 0)
    name = payload.get("name") or ""

    # 结束 _ensure_room 可能开启的只读事务：让「房间行锁 + 计数 + 插入」落在一个新事务里。
    db.session.rollback()

    for _ in range(2):
        room = repository.get_room_by_id_for_update(user_id, target_room_id)
        if room is None:
            raise ApiError("NOT_FOUND", "房间不存在", 404)

        base_reward = _base_reward_skin(skin_id)
        if base_reward is not None:
            existing_reward = repository.find_item_by_skin(user_id, base_reward)
            if existing_reward is not None:
                existing_room = repository.get_room_by_id(user_id, existing_reward.room_id)
                room_label = existing_room.display_name if existing_room else "其他房间"
                db.session.rollback()
                raise ApiError(
                    "PALACE_REWARD_LOCKED",
                    f"该成就摆件已摆放在「{room_label}」中（全宫殿限摆一件），可在成就面板将其搬过来",
                    409,
                )

        if repository.count_items(user_id, room.id) >= MAX_ITEMS:
            db.session.rollback()
            raise ApiError("PALACE_SLOT_LIMIT", "当前房间物品数量已达上限（20 件），可切换到其他房间摆放", 409)

        occupied = repository.occupied_slots(user_id, room.id)
        if (target_x, target_y) in occupied:
            picked = _pick_slot(room, occupied, target_x, target_y)
            if picked is None:
                db.session.rollback()
                raise ApiError("PALACE_SLOT_LIMIT", "当前房间已无空位", 409)
            grid_x, grid_y = picked
        else:
            grid_x, grid_y = target_x, target_y
        try:
            item = repository.add_item(room.id, user_id, item_type, grid_x, grid_y, skin_id, z_index, name)
            db.session.commit()
            return _serialize_item_with_books(item, {item.id: []}, {room.id: room})
        except IntegrityError:
            db.session.rollback()
    raise ApiError("PALACE_SLOT_OCCUPIED", "目标网格已被占用", 409)


def update_item(user_id, item_id, payload):
    """PLS-05：同房移动 / 带书跨房搬家 / 重命名 / 切换皮肤状态。"""
    account_service.ensure_active_user(user_id)
    item = repository.get_item(user_id, item_id)
    if item is None:
        raise ApiError("NOT_FOUND", "物品不存在", 404)

    current_room = repository.get_room_by_id(user_id, item.room_id)
    if current_room is None:
        raise ApiError("NOT_FOUND", "房间不存在", 404)

    target_room_theme = payload.get("target_room_theme")
    has_x = payload.get("grid_x") is not None
    has_y = payload.get("grid_y") is not None

    # 跨房搬家：先确保目标房间已存在（懒创建为空房）
    moving_across_rooms = bool(target_room_theme and target_room_theme != current_room.theme)
    dest_room = current_room
    if moving_across_rooms:
        dest_room = _ensure_room_for_theme(user_id, target_room_theme, activate=False)
        # 重新获取当前会话里的 item（_ensure_room_for_theme 可能 commit 了新房间）
        item = repository.get_item(user_id, item_id)
        if item is None:
            raise ApiError("NOT_FOUND", "物品不存在", 404)
        dest_room = repository.get_room_by_id_for_update(user_id, dest_room.id)
        if dest_room is None:
            raise ApiError("NOT_FOUND", "目标房间不存在", 404)
        if repository.count_items(user_id, dest_room.id) >= MAX_ITEMS:
            db.session.rollback()
            raise ApiError("PALACE_SLOT_LIMIT", f"「{dest_room.display_name}」已摆满 20 件家具，无法继续搬入", 409)

        occupied = repository.occupied_slots(user_id, dest_room.id)
        if has_x and has_y:
            gx, gy = payload["grid_x"], payload["grid_y"]
            if not (0 <= gx < dest_room.grid_w) or not (0 <= gy < dest_room.grid_h):
                raise ApiError("VALIDATION_ERROR", "坐标超出目标房间边界", 422)
            if (gx, gy) in occupied:
                raise ApiError("PALACE_SLOT_OCCUPIED", "目标网格已被占用", 409)
        else:
            # 未显式指定目标坐标时，优先保留原坐标，被占用则自动就近避让空位
            pref_x = min(max(item.grid_x, 0), dest_room.grid_w - 1)
            pref_y = min(max(item.grid_y, 0), dest_room.grid_h - 1)
            if (pref_x, pref_y) not in occupied:
                gx, gy = pref_x, pref_y
            else:
                picked = _pick_slot(dest_room, occupied, pref_x, pref_y)
                if picked is None:
                    db.session.rollback()
                    raise ApiError("PALACE_SLOT_LIMIT", f"「{dest_room.display_name}」已无空位", 409)
                gx, gy = picked

        item.room_id = dest_room.id
        item.grid_x = gx
        item.grid_y = gy
    elif has_x and has_y:
        grid_x = payload["grid_x"]
        grid_y = payload["grid_y"]
        if not (0 <= grid_x < current_room.grid_w) or not (0 <= grid_y < current_room.grid_h):
            raise ApiError("VALIDATION_ERROR", "坐标超出房间边界", 422)
        if (grid_x, grid_y) != (item.grid_x, item.grid_y):
            occupied = repository.occupied_slots(user_id, item.room_id)
            if (grid_x, grid_y) in occupied:
                raise ApiError("PALACE_SLOT_OCCUPIED", "目标网格已被占用", 409)
        item.grid_x = grid_x
        item.grid_y = grid_y

    if payload.get("name") is not None:
        item.name = payload["name"]
    if payload.get("skin_id") is not None:
        next_skin = payload["skin_id"]
        old_reward = _base_reward_skin(item.skin_id)
        new_reward = _base_reward_skin(next_skin)
        if old_reward is not None and new_reward != old_reward:
            db.session.rollback()
            raise ApiError("PALACE_REWARD_LOCKED", "成就摆件仅支持切换同款外观皮肤，不可篡改摆件身份", 409)
        if old_reward is None and new_reward is not None:
            existing_reward = repository.find_item_by_skin(user_id, new_reward)
            if existing_reward is not None and existing_reward.id != item.id:
                db.session.rollback()
                raise ApiError("PALACE_REWARD_LOCKED", "该成就摆件已在宫殿中摆放（全宫殿限摆一件）", 409)
        item.skin_id = next_skin

    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        raise ApiError("PALACE_SLOT_OCCUPIED", "目标网格已被占用", 409)
    return _serialize_item_with_books(item, room_map={dest_room.id: dest_room})


def delete_item(user_id, item_id):
    """PLS-05：删除物品（不删关联源内容）。"""
    account_service.ensure_active_user(user_id)
    item = repository.get_item(user_id, item_id)
    if item is None:
        raise ApiError("NOT_FOUND", "物品不存在", 404)
    if item.is_reward:
        raise ApiError("PALACE_REWARD_LOCKED", "奖励物品不可删除", 409)
    repository.delete_item(item)
    db.session.commit()
    return {}


def _ensure_file_linkable(resource, fail_message):
    """文件类资源非 ok 状态：parsing 提示正在解析，其余（failed 等）用 fail_message。"""
    if resource.get("type") != "file":
        return
    status = resource.get("parse_status")
    if status == "ok":
        return
    if status == "parsing":
        raise ApiError("PALACE_LINK_UNAVAILABLE", "关联文件正在解析中，请稍后再试", 409)
    raise ApiError("PALACE_LINK_UNAVAILABLE", fail_message, 409)


def link_item(user_id, item_id, payload):
    """PLS-03：链接文件 / 笔记 / 错题（重复链接覆盖，不报错）。"""
    account_service.ensure_active_user(user_id)
    item = repository.get_item(user_id, item_id)
    if item is None:
        raise ApiError("NOT_FOUND", "物品不存在", 404)

    link_type = payload["link_type"]
    link_id = payload["link_id"]
    resource = _get_resource(user_id, link_type, link_id)
    if resource is None:
        raise ApiError("NOT_FOUND", "关联内容不存在或无权访问", 404)
    _ensure_file_linkable(resource, "关联文件解析失败，暂不可链接")

    item.link_type = link_type
    item.link_id = link_id
    title = (resource.get("title") or "").strip()
    if not item.name and title:
        item.name = title[:64]

    # 同步写入柜内藏书，让旧版单绑定与新版多书书架无缝互通
    existing_book = repository.find_shelf_book_by_link(user_id, item.id, link_type, link_id)
    if existing_book is None:
        current_books = repository.list_books_for_item(user_id, item.id)
        if len(current_books) < MAX_BOOKS_PER_ITEM:
            used_slots = {b.slot_index for b in current_books}
            next_slot = next((i for i in range(MAX_BOOKS_PER_ITEM) if i not in used_slots), len(current_books))
            repository.add_shelf_book(
                user_id,
                item.id,
                link_type,
                link_id,
                next_slot,
                _pick_spine_color(link_type, link_id),
                (title or "未命名知识")[:128],
            )

    db.session.commit()
    return _serialize_item_with_books(item)


def review_item(user_id, item_id):
    """PLS-04：点击复习并记录（原子累加 review_count）。"""
    account_service.ensure_active_user(user_id)
    now = _utcnow()
    item = repository.get_item(user_id, item_id)
    if item is None:
        raise ApiError("NOT_FOUND", "物品不存在", 404)
    if item.link_type == "none" or item.link_id is None:
        raise ApiError("PALACE_ITEM_UNLINKED", "物品尚未关联资料，无法复习", 409)

    resource = _get_resource(user_id, item.link_type, item.link_id)
    if resource is None:
        raise ApiError("NOT_FOUND", "关联内容不存在或无权访问", 404)
    _ensure_file_linkable(resource, "关联文件解析失败，暂不可复习")

    rowcount = repository.bump_review(item.id, user_id, now)
    if rowcount == 0:
        raise ApiError("NOT_FOUND", "物品不存在", 404)

    db.session.refresh(item)
    review_count = item.review_count
    last_review_at = item.last_review_at
    db.session.commit()
    try:
        from app.modules.los import service as los_service

        los_service.record_event(
            user_id,
            event_name="palace.item_reviewed",
            event_id=f"palace_item:{item_id}:r{review_count}",
            source_module="palace",
            payload={"item_id": item_id, "review_count": int(review_count or 1)},
            occurred_at=last_review_at or now,
            commit=True,
        )
    except Exception:
        pass

    return {
        "item_id": item_id,
        "title": (resource.get("title") or "")[:120],
        "content": (resource.get("content") or "")[:2000],
        "review_count": review_count,
        "last_review_at": iso_utc(last_review_at),
    }


def list_items(user_id, theme=None):
    """PLS-05：物品管理列表（可选按 theme 过滤；不传则返回全宫殿所有房间物品并附带 room_theme/room_name）。"""
    account_service.ensure_active_user(user_id)
    _ensure_initial_room(user_id)
    all_rooms = repository.list_rooms_by_user(user_id)
    room_map = {r.id: r for r in all_rooms}
    room_id_filter = None
    if theme:
        if theme not in ROOM_THEMES:
            raise ApiError("VALIDATION_ERROR", "不支持的房间主题", 422)
        target = next((r for r in all_rooms if r.theme == theme), None)
        if target is None:
            return {"items": []}
        room_id_filter = target.id

    items = repository.list_items(user_id, room_id=room_id_filter)
    books_map = repository.list_books_for_user(user_id)
    return {"items": [_serialize_item_with_books(item, books_map, room_map) for item in items]}


def add_shelf_book(user_id, item_id, payload):
    """PLS-08：往书架/记忆箱/书桌放入一本真实知识书（单件最多 12 本，重复返回 409）。"""
    account_service.ensure_active_user(user_id)
    item = repository.get_item(user_id, item_id)
    if item is None:
        raise ApiError("NOT_FOUND", "物品不存在", 404)

    link_type = payload["link_type"]
    link_id = payload["link_id"]
    resource = _get_resource(user_id, link_type, link_id)
    if resource is None:
        raise ApiError("NOT_FOUND", "关联内容不存在或无权访问", 404)
    _ensure_file_linkable(resource, "关联文件解析失败，暂不可入柜")

    if repository.find_shelf_book_by_link(user_id, item.id, link_type, link_id) is not None:
        raise ApiError("PALACE_BOOK_DUPLICATE", "这本书已经放在该书柜里了", 409)

    current_books = repository.list_books_for_item(user_id, item.id)
    if len(current_books) >= MAX_BOOKS_PER_ITEM:
        raise ApiError("PALACE_SHELF_FULL", f"该书柜最多收纳 {MAX_BOOKS_PER_ITEM} 本书", 409)

    used_slots = {b.slot_index for b in current_books}
    next_slot = next((i for i in range(MAX_BOOKS_PER_ITEM) if i not in used_slots), len(current_books))
    title = (resource.get("title") or "未命名知识").strip()[:128]
    spine_color = _pick_spine_color(link_type, link_id, payload.get("spine_color") or "")

    book = repository.add_shelf_book(user_id, item.id, link_type, link_id, next_slot, spine_color, title)
    if item.link_type == "none" or item.link_id is None:
        item.link_type = link_type
        item.link_id = link_id
        if not item.name and title:
            item.name = title[:64]

    db.session.commit()
    return {
        "book": book.to_dict(),
        "item": _serialize_item_with_books(item),
    }


def remove_shelf_book(user_id, item_id, book_id):
    """PLS-08：从书架/家具中取出指定一本书（不删原笔记/资料/错题）。"""
    account_service.ensure_active_user(user_id)
    item = repository.get_item(user_id, item_id)
    if item is None:
        raise ApiError("NOT_FOUND", "物品不存在", 404)
    book = repository.get_shelf_book(user_id, item.id, book_id)
    if book is None:
        raise ApiError("NOT_FOUND", "书本不存在", 404)

    was_primary = item.link_type == book.link_type and item.link_id == book.link_id
    repository.delete_shelf_book(book)
    db.session.flush()

    remaining = repository.list_books_for_item(user_id, item.id)
    if was_primary:
        if remaining:
            item.link_type = remaining[0].link_type
            item.link_id = remaining[0].link_id
        else:
            item.link_type = "none"
            item.link_id = None

    db.session.commit()
    return {"item": _serialize_item_with_books(item, {item.id: remaining})}


def review_shelf_book(user_id, item_id, book_id):
    """PLS-08：翻开柜内指定一本书阅读并计入该家具的空间复习次数。"""
    account_service.ensure_active_user(user_id)
    now = _utcnow()
    item = repository.get_item(user_id, item_id)
    if item is None:
        raise ApiError("NOT_FOUND", "物品不存在", 404)
    book = repository.get_shelf_book(user_id, item.id, book_id)
    if book is None:
        raise ApiError("NOT_FOUND", "书本不存在", 404)

    resource = _get_resource(user_id, book.link_type, book.link_id)
    if resource is None:
        raise ApiError("NOT_FOUND", "关联内容不存在或无权访问", 404)
    _ensure_file_linkable(resource, "关联文件解析失败，暂不可阅读")

    repository.bump_review(item.id, user_id, now)
    db.session.refresh(item)
    review_count = item.review_count
    last_review_at = item.last_review_at
    db.session.commit()
    try:
        from app.modules.los import service as los_service

        los_service.record_event(
            user_id,
            event_name="palace.item_reviewed",
            event_id=f"palace_item:{item.id}:r{review_count}",
            source_module="palace",
            payload={"item_id": item.id, "book_id": book.id, "review_count": int(review_count or 1)},
            occurred_at=last_review_at or now,
            commit=True,
        )
    except Exception:
        pass

    return {
        "item_id": item.id,
        "book_id": book.id,
        "link_type": book.link_type,
        "link_id": book.link_id,
        "title": (resource.get("title") or book.title or "")[:120],
        "content": (resource.get("content") or "")[:4000],
        "review_count": review_count,
        "last_review_at": iso_utc(last_review_at),
    }


def unlink_by_resource(user_id, resource_type, resource_id):
    """跨模块联动解绑（由 brain 删笔记/删文件时在同事务调用，不 commit）。"""
    repository.delete_books_by_resource(user_id, resource_type, resource_id)
    items = repository.list_items(user_id)
    for item in items:
        if item.link_type == resource_type and item.link_id == resource_id:
            rem = repository.list_books_for_item(user_id, item.id)
            if rem:
                item.link_type = rem[0].link_type
                item.link_id = rem[0].link_id
            else:
                item.link_type = "none"
                item.link_id = None


def rewards(user_id):
    """PLS-06：按本人真实专注时长、连续打卡、笔记与全宫殿空间复习次数计算解锁的纪念摆件（全宫殿唯一）。"""
    account_service.ensure_active_user(user_id)
    _ensure_initial_room(user_id)
    all_rooms = repository.list_rooms_by_user(user_id)
    room_map = {r.id: r for r in all_rooms}
    items = repository.list_items(user_id)

    placed_by_skin: dict[str, tuple[int, str, str]] = {}
    for it in items:
        base_reward = _base_reward_skin(it.skin_id)
        if base_reward and base_reward not in placed_by_skin:
            rm = room_map.get(it.room_id)
            placed_by_skin[base_reward] = (
                it.id,
                rm.theme if rm else DEFAULT_THEME,
                rm.display_name if rm else ROOM_DEFAULT_NAMES[DEFAULT_THEME],
            )
    total_reviews = sum(int(it.review_count or 0) for it in items)

    total_focus_min = 0
    streak = 0
    try:
        from app.modules.timer import service as timer_service

        tstats = timer_service.get_stats(
            user_id,
            {"range": "week"},
            timezone(timedelta(hours=8)),
        )
        total_focus_min = int((tstats.get("week_duration_sec") or tstats.get("today_duration_sec") or 0) // 60)
        streak = int(tstats.get("streak") or 0)
    except Exception:
        pass

    note_count = 0
    try:
        _, note_count = brain_service.repository.list_brain_notes(user_id, page=1, page_size=1)
    except Exception:
        pass

    def _entry(skin_id, name, item_type, description, unlocked, progress_text):
        placed_info = placed_by_skin.get(skin_id)
        return {
            "skin_id": skin_id,
            "name": name,
            "item_type": item_type,
            "description": description,
            "unlocked": unlocked,
            "progress_text": progress_text,
            "placed": placed_info is not None,
            "placed_item_id": placed_info[0] if placed_info else None,
            "placed_room_theme": placed_info[1] if placed_info else None,
            "placed_room_name": placed_info[2] if placed_info else None,
        }

    catalog = [
        _entry(
            "reward_seal",
            "小雪海豹摆件",
            "box",
            "柳木诗梦送你的书房迎新礼，全宫殿唯一珍藏，可随时搬去任意房间。",
            True,
            "已解锁 · 迎新纪念",
        ),
        _entry(
            "reward_orrery",
            "黄金星象仪",
            "lamp",
            "累计专注满 25 分钟或写下 1 篇笔记解锁，摆在地上会散发星光。",
            total_focus_min >= 25 or note_count >= 1,
            f"专注 {total_focus_min}/25 分钟 · 笔记 {note_count}/1 篇",
        ),
        _entry(
            "reward_gramophone",
            "复古黄铜留声机",
            "box",
            "连续打卡满 2 天或完成 3 次空间复习解锁。",
            streak >= 2 or total_reviews >= 3,
            f"连签 {streak}/2 天 · 复习 {total_reviews}/3 次",
        ),
        _entry(
            "reward_trophy",
            "星辰荣誉奖杯",
            "plant",
            "本周专注满 120 分钟或累计复习满 10 次解锁。",
            total_focus_min >= 120 or total_reviews >= 10,
            f"专注 {total_focus_min}/120 分钟 · 复习 {total_reviews}/10 次",
        ),
    ]
    return {"items": catalog}


def update_theme(user_id, payload):
    """PLS-07：推门切换到指定独立房间（首次踏入自动创建为完全空房间），并支持自定义房间命名。"""
    account_service.ensure_active_user(user_id)
    theme = payload["theme"]
    room = _ensure_room_for_theme(user_id, theme, activate=True)

    if "name" in payload and payload["name"] is not None:
        room.name = payload["name"]
        room.updated_at = _utcnow()
        db.session.commit()

    return _room_payload(user_id, room)
