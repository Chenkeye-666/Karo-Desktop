"""palace 数据访问层：查询、构造并 add ORM 对象。

约定：
1. 只做数据访问，不写业务；避让/上限/复习规则一律在 service。
2. 事务在 service：本层禁止 commit / rollback。
3. 每个查询必须带 user_id 过滤，禁止跨模块查表。
4. 不抛 ApiError；返回 ORM 对象或标量，禁止把 Query 对象返回出去。
"""

from sqlalchemy import delete, update

from app.extensions import db
from app.modules.palace.models import DEFAULT_THEME, MAX_INT64, PalaceItem, PalaceRoom, PalaceShelfBook


def get_room_by_user(user_id):
    """按 user_id 查当前活跃 palace_room（优先 is_active=True，回退首间房）；无则 None。（PLS-01）"""
    return (
        PalaceRoom.query.filter_by(user_id=user_id)
        .order_by(PalaceRoom.is_active.desc(), PalaceRoom.updated_at.desc(), PalaceRoom.id.asc())
        .first()
    )


def get_room_by_id(user_id, room_id):
    """按 id + user_id 查指定 palace_room；无则 None。"""
    if not isinstance(room_id, int) or room_id <= 0 or room_id > MAX_INT64:
        return None
    return PalaceRoom.query.filter_by(id=room_id, user_id=user_id).first()


def get_room_by_id_for_update(user_id, room_id):
    """按 id + user_id 查 palace_room 并加行锁（SELECT ... FOR UPDATE）。"""
    if not isinstance(room_id, int) or room_id <= 0 or room_id > MAX_INT64:
        return None
    return PalaceRoom.query.filter_by(id=room_id, user_id=user_id).with_for_update().first()


def get_room_by_theme(user_id, theme):
    """按 user_id + theme 查指定主题房间；无则 None。"""
    return PalaceRoom.query.filter_by(user_id=user_id, theme=theme).first()


def get_room_by_theme_for_update(user_id, theme):
    """按 user_id + theme 查房间并加行锁。"""
    return PalaceRoom.query.filter_by(user_id=user_id, theme=theme).with_for_update().first()


def get_room_by_user_for_update(user_id):
    """按 user_id 查当前活跃房间并加行锁；无则 None。（PLS-02 并发上限）"""
    return (
        PalaceRoom.query.filter_by(user_id=user_id)
        .order_by(PalaceRoom.is_active.desc(), PalaceRoom.updated_at.desc(), PalaceRoom.id.asc())
        .with_for_update()
        .first()
    )


def list_rooms_by_user(user_id):
    """按 user_id 查用户已拥有的全部房间，按 id 升序。"""
    return PalaceRoom.query.filter_by(user_id=user_id).order_by(PalaceRoom.id.asc()).all()


def create_room(user_id, theme=DEFAULT_THEME, name="", is_active=True):
    """构造 palace_room 并 add + flush（不 commit）。（PLS-01）"""
    room = PalaceRoom(user_id=user_id, theme=theme, name=name, is_active=is_active)
    db.session.add(room)
    db.session.flush()
    return room


def set_active_room(user_id, room_id):
    """将用户指定房间设为唯一活跃房，其余房间置为非活跃（不 commit）。"""
    db.session.execute(
        update(PalaceRoom)
        .where(PalaceRoom.user_id == user_id)
        .values(is_active=(PalaceRoom.id == room_id))
    )


def get_item(user_id, item_id):
    """按 id + user_id 查 palace_item；无则 None。（PLS-05）"""
    if not isinstance(item_id, int) or item_id <= 0 or item_id > MAX_INT64:
        return None
    return PalaceItem.query.filter_by(id=item_id, user_id=user_id).first()


def find_item_by_skin(user_id, skin_id):
    """按 user_id + 皮肤基名（兼容 reward_xxx 与 reward_xxx:cuphead）查全宫殿是否已摆放同款成就摆件。"""
    if not skin_id:
        return None
    base = skin_id.split(":", 1)[0]
    return (
        PalaceItem.query.filter(
            PalaceItem.user_id == user_id,
            db.or_(PalaceItem.skin_id == base, PalaceItem.skin_id.like(f"{base}:%")),
        ).first()
    )


def list_items(user_id, room_id=None):
    """按 user_id（可选按 room_id）查物品，id 升序。（PLS-05）"""
    q = PalaceItem.query.filter_by(user_id=user_id)
    if room_id is not None:
        q = q.filter_by(room_id=room_id)
    return q.order_by(PalaceItem.id.asc()).all()


def count_items(user_id, room_id):
    """按 user_id + room_id 统计物品数。（PLS-02）"""
    return PalaceItem.query.filter_by(user_id=user_id, room_id=room_id).count()


def occupied_slots(user_id, room_id):
    """返回 user_id + room_id 下已占用的 (grid_x, grid_y) 集合。（PLS-02）"""
    rows = (
        PalaceItem.query.filter_by(user_id=user_id, room_id=room_id)
        .with_entities(PalaceItem.grid_x, PalaceItem.grid_y)
        .all()
    )
    return {(x, y) for x, y in rows}


def add_item(room_id, user_id, item_type, grid_x, grid_y, skin_id, z_index, name):
    """构造 palace_item 并 add + flush（不 commit）。（PLS-02）"""
    item = PalaceItem(
        room_id=room_id,
        user_id=user_id,
        item_type=item_type,
        skin_id=skin_id,
        grid_x=grid_x,
        grid_y=grid_y,
        z_index=z_index,
        name=name,
    )
    db.session.add(item)
    db.session.flush()
    return item


def delete_item(item):
    """删除单条物品及其柜内藏书记录（不 commit，不删关联源内容）。（PLS-05）"""
    db.session.execute(
        delete(PalaceShelfBook).where(
            PalaceShelfBook.item_id == item.id,
            PalaceShelfBook.user_id == item.user_id,
        )
    )
    db.session.delete(item)


def list_books_for_user(user_id):
    """按 user_id 查全部柜内藏书，返回 {item_id: [PalaceShelfBook, ...]}。"""
    rows = (
        PalaceShelfBook.query.filter_by(user_id=user_id)
        .order_by(PalaceShelfBook.slot_index.asc(), PalaceShelfBook.id.asc())
        .all()
    )
    grouped: dict[int, list[PalaceShelfBook]] = {}
    for row in rows:
        grouped.setdefault(row.item_id, []).append(row)
    return grouped


def list_books_for_item(user_id, item_id):
    return (
        PalaceShelfBook.query.filter_by(user_id=user_id, item_id=item_id)
        .order_by(PalaceShelfBook.slot_index.asc(), PalaceShelfBook.id.asc())
        .all()
    )


def get_shelf_book(user_id, item_id, book_id):
    if not isinstance(book_id, int) or book_id <= 0 or book_id > MAX_INT64:
        return None
    return PalaceShelfBook.query.filter_by(id=book_id, item_id=item_id, user_id=user_id).first()


def find_shelf_book_by_link(user_id, item_id, link_type, link_id):
    return PalaceShelfBook.query.filter_by(
        user_id=user_id, item_id=item_id, link_type=link_type, link_id=link_id
    ).first()


def add_shelf_book(user_id, item_id, link_type, link_id, slot_index, spine_color, title):
    book = PalaceShelfBook(
        user_id=user_id,
        item_id=item_id,
        link_type=link_type,
        link_id=link_id,
        slot_index=slot_index,
        spine_color=spine_color,
        title=title,
    )
    db.session.add(book)
    db.session.flush()
    return book


def delete_shelf_book(book):
    db.session.delete(book)


def delete_books_by_resource(user_id, link_type, link_id):
    db.session.execute(
        delete(PalaceShelfBook).where(
            PalaceShelfBook.user_id == user_id,
            PalaceShelfBook.link_type == link_type,
            PalaceShelfBook.link_id == link_id,
        )
    )


def bump_review(item_id, user_id, now):
    """原子累加 review_count 并写 last_review_at / updated_at；返回 rowcount。（PLS-04）"""
    stmt = (
        update(PalaceItem)
        .where(PalaceItem.id == item_id, PalaceItem.user_id == user_id)
        .values(
            review_count=PalaceItem.review_count + 1,
            last_review_at=now,
            updated_at=now,
        )
    )
    result = db.session.execute(stmt, execution_options={"synchronize_session": False})
    return result.rowcount
