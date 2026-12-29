"""palace 记忆宫殿测试：房间初始化、物品摆放/移动/删除、链接/复习。"""

import json

from app.extensions import db
from app.modules.account.models import UserAccount
from app.modules.brain.models import BrainFile, BrainNote
from app.modules.palace.models import PalaceItem
from app.modules.solve.models import WrongQuestion

TZ_NAME = "Asia/Shanghai"


def _headers(token):
    return {
        "X-Client-Timezone": TZ_NAME,
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
    }


def _get_room(client, token):
    return client.get("/api/v1/palace/room", headers=_headers(token))


def _create_item(client, token, payload):
    return client.post("/api/v1/palace/items", json=payload, headers=_headers(token))


def _patch_item(client, token, item_id, payload):
    return client.patch(f"/api/v1/palace/items/{item_id}", json=payload, headers=_headers(token))


def _delete_item(client, token, item_id):
    return client.delete(f"/api/v1/palace/items/{item_id}", headers=_headers(token))


def _link_item(client, token, item_id, payload):
    return client.post(f"/api/v1/palace/items/{item_id}/link", json=payload, headers=_headers(token))


def _review_item(client, token, item_id):
    return client.post(f"/api/v1/palace/items/{item_id}/review", headers=_headers(token))


def test_get_room_auto_init(client, token):
    """首次 GET /room 自动初始化默认房间与 2 件默认物品。"""
    resp = _get_room(client, token)
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["room"]["theme"] == "library"
    assert data["room"]["grid_w"] == 10
    assert data["room"]["grid_h"] == 10
    assert len(data["items"]) == 2
    by_type = {i["item_type"]: (i["grid_x"], i["grid_y"]) for i in data["items"]}
    assert by_type["bookshelf"] == (0, 0)
    assert by_type["desk"] == (1, 0)


def test_get_room_idempotent(client, token, app):
    """重复 GET /room 不重复建房间。"""
    first = _get_room(client, token).get_json()["data"]
    room_id = first["room"]["id"]
    second = _get_room(client, token).get_json()["data"]
    assert second["room"]["id"] == room_id
    assert len(second["items"]) == 2
    with app.app_context():
        from app.modules.palace.models import PalaceRoom
        assert db.session.query(PalaceRoom).filter_by(user_id=1).count() == 1


def test_create_item_ok(client, token):
    """POST /items 正常摆放，字段齐全。"""
    resp = _create_item(client, token, {"item_type": "plant", "grid_x": 5, "grid_y": 5})
    assert resp.status_code == 201
    data = resp.get_json()["data"]
    assert data["item_type"] == "plant"
    assert data["link_type"] == "none"
    assert data["review_count"] == 0
    assert (data["grid_x"], data["grid_y"]) == (5, 5)
    assert (data["grid_x"], data["grid_y"]) not in ((0, 0), (1, 0))


def test_create_item_out_of_bounds(client, token):
    """坐标越界 → 422。"""
    assert _create_item(client, token, {"item_type": "plant", "grid_x": 10, "grid_y": 0}).status_code == 422


def test_create_item_slot_limit(client, token):
    """塞满 20 件后再放 → 409 PALACE_SLOT_LIMIT。"""
    occupied = {(0, 0), (1, 0)}
    for x in range(10):
        for y in range(10):
            if len(occupied) >= 20:
                break
            if (x, y) in occupied:
                continue
            assert _create_item(client, token, {"item_type": "box", "grid_x": x, "grid_y": y}).status_code == 201
            occupied.add((x, y))
        if len(occupied) >= 20:
            break
    assert len(occupied) == 20
    resp = _create_item(client, token, {"item_type": "box", "grid_x": 9, "grid_y": 9})
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "PALACE_SLOT_LIMIT"


def test_create_item_avoids_to_nearest(client, token):
    """目标格被占时避让到曼哈顿距离最小的空位 (0,1)。"""
    resp = _create_item(client, token, {"item_type": "box", "grid_x": 0, "grid_y": 0})
    assert resp.status_code == 201
    data = resp.get_json()["data"]
    assert (data["grid_x"], data["grid_y"]) == (0, 1)


def test_create_item_avoid_tie_prefers_smaller_y(client, token):
    """同距时 grid_y 更小者胜 → 避让到 (1,0)。"""
    room = _get_room(client, token).get_json()["data"]
    desk_id = next(i["id"] for i in room["items"] if i["item_type"] == "desk")
    assert _delete_item(client, token, desk_id).status_code == 200

    resp = _create_item(client, token, {"item_type": "box", "grid_x": 0, "grid_y": 0})
    assert resp.status_code == 201
    data = resp.get_json()["data"]
    assert (data["grid_x"], data["grid_y"]) == (1, 0)


def test_create_item_first_touch_initializes(client, token):
    """首次直接 POST /items 也会初始化默认物品。"""
    assert _create_item(client, token, {"item_type": "box", "grid_x": 2, "grid_y": 0}).status_code == 201
    data = _get_room(client, token).get_json()["data"]
    assert len(data["items"]) == 3


def test_update_name_strip(client, token):
    """PATCH name 去空白生效。"""
    item_id = _create_item(client, token, {"item_type": "box", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    resp = _patch_item(client, token, item_id, {"name": "  我的书桌  "})
    assert resp.status_code == 200
    assert resp.get_json()["data"]["name"] == "我的书桌"


def test_update_item_occupied(client, token):
    """移动到已被占用的格 → 409 PALACE_SLOT_OCCUPIED。"""
    item_id = _create_item(client, token, {"item_type": "box", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    resp = _patch_item(client, token, item_id, {"grid_x": 1, "grid_y": 0})
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "PALACE_SLOT_OCCUPIED"


def test_update_item_validation(client, token):
    """越界 / 只传 grid_x / 空 body → 均 422。"""
    item_id = _create_item(client, token, {"item_type": "box", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    assert _patch_item(client, token, item_id, {"grid_x": 10, "grid_y": 0}).status_code == 422
    assert _patch_item(client, token, item_id, {"grid_x": 3}).status_code == 422
    assert _patch_item(client, token, item_id, {}).status_code == 422


def test_update_item_same_slot(client, token):
    """移动到物品自己当前格 → 200（原地不动不算冲突）。"""
    item_id = _create_item(client, token, {"item_type": "box", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    resp = _patch_item(client, token, item_id, {"grid_x": 2, "grid_y": 0})
    assert resp.status_code == 200
    assert (resp.get_json()["data"]["grid_x"], resp.get_json()["data"]["grid_y"]) == (2, 0)


def test_delete_item_ok(client, token):
    """删除普通物品 → 200 且 data == {}。"""
    item_id = _create_item(client, token, {"item_type": "box", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    resp = _delete_item(client, token, item_id)
    assert resp.status_code == 200
    assert resp.get_json()["data"] == {}


def test_delete_reward_locked(client, token, app):
    """is_reward=true 的物品不可删除 → 409 PALACE_REWARD_LOCKED。"""
    room = _get_room(client, token).get_json()["data"]["room"]
    with app.app_context():
        item = PalaceItem(room_id=room["id"], user_id=1, item_type="lamp", grid_x=9, grid_y=9, is_reward=True)
        db.session.add(item)
        db.session.commit()
        reward_id = item.id
    resp = _delete_item(client, token, reward_id)
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "PALACE_REWARD_LOCKED"


def test_other_user_item_not_found(client, token, app, other_user):
    """他人物品 PATCH/DELETE → 404。"""
    from app.common.auth import create_token
    with app.app_context():
        other_token = create_token(2)
    other_item = _create_item(client, other_token, {"item_type": "box", "grid_x": 2, "grid_y": 0}).get_json()["data"]
    assert _patch_item(client, token, other_item["id"], {"name": "x"}).status_code == 404
    assert _delete_item(client, token, other_item["id"]).status_code == 404


def test_link_wrong(client, token):
    """link 错题：link_type=wrong，name == question_text[:64]。"""
    item_id = _create_item(client, token, {"item_type": "frame", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    question_text = "题干" * 40  # 80 字，超 64 触发截断
    resp = client.post("/api/v1/solve/sessions", json={"source": "manual", "question_text": question_text}, headers=_headers(token))
    lines = [json.loads(x) for x in resp.get_data(as_text=True).splitlines() if x.strip()]
    sid = next(x["data"]["session_id"] for x in lines if x.get("type") == "done")
    wrong_id = client.post("/api/v1/solve/wrongs", json={"session_id": sid}, headers=_headers(token)).get_json()["data"]["wrong"]["id"]

    resp = _link_item(client, token, item_id, {"link_type": "wrong", "link_id": wrong_id})
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["link_type"] == "wrong"
    assert data["name"] == question_text[:64]
    assert data["name"]


def test_link_missing_or_other(client, token, app, other_user):
    """link 不存在 / 越权资源 → 404。"""
    item_id = _create_item(client, token, {"item_type": "box", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    assert _link_item(client, token, item_id, {"link_type": "wrong", "link_id": 999999}).status_code == 404
    with app.app_context():
        w = WrongQuestion(user_id=2, question_text="别人的题")
        db.session.add(w)
        db.session.commit()
        wid = w.id
    try:
        assert _link_item(client, token, item_id, {"link_type": "wrong", "link_id": wid}).status_code == 404
    finally:
        with app.app_context():
            db.session.query(WrongQuestion).filter_by(id=wid).delete()
            db.session.commit()


def test_link_overwrite_keeps_name(client, token, app):
    """重复 link 覆盖 link_id，name 已非空则不覆盖。"""
    item = _create_item(client, token, {"item_type": "frame", "grid_x": 2, "grid_y": 0, "name": "我的错题"}).get_json()["data"]
    item_id = item["id"]
    with app.app_context():
        w1 = WrongQuestion(user_id=1, question_text="题目一", question_hash="h1")
        w2 = WrongQuestion(user_id=1, question_text="题目二", question_hash="h2")
        db.session.add_all([w1, w2])
        db.session.commit()
        wid1, wid2 = w1.id, w2.id

    r1 = _link_item(client, token, item_id, {"link_type": "wrong", "link_id": wid1})
    assert r1.get_json()["data"]["name"] == "我的错题"
    assert r1.get_json()["data"]["link_id"] == wid1
    r2 = _link_item(client, token, item_id, {"link_type": "wrong", "link_id": wid2})
    assert r2.get_json()["data"]["link_id"] == wid2
    assert r2.get_json()["data"]["name"] == "我的错题"


def test_review_unlinked(client, token):
    """未绑定资源 review → 409 PALACE_ITEM_UNLINKED。"""
    item_id = _create_item(client, token, {"item_type": "box", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    resp = _review_item(client, token, item_id)
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "PALACE_ITEM_UNLINKED"


def test_review_ok(client, token, app):
    """review 正常：review_count=1、last_review_at 非空、返回 title/content。"""
    item = _create_item(client, token, {"item_type": "frame", "grid_x": 2, "grid_y": 0}).get_json()["data"]
    item_id = item["id"]
    with app.app_context():
        w = WrongQuestion(user_id=1, question_text="1+1=?", answer="2")
        db.session.add(w)
        db.session.commit()
        wid = w.id
    _link_item(client, token, item_id, {"link_type": "wrong", "link_id": wid})

    resp = _review_item(client, token, item_id)
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["item_id"] == item_id
    assert data["review_count"] == 1
    assert data["last_review_at"] is not None
    assert data["title"] == "1+1=?"
    assert data["content"] == "2"


def test_review_source_deleted(client, token, app):
    """link 的错题被删后 review → 404。"""
    item = _create_item(client, token, {"item_type": "frame", "grid_x": 2, "grid_y": 0}).get_json()["data"]
    item_id = item["id"]
    with app.app_context():
        w = WrongQuestion(user_id=1, question_text="1+1=?", answer="2")
        db.session.add(w)
        db.session.commit()
        wid = w.id
    _link_item(client, token, item_id, {"link_type": "wrong", "link_id": wid})
    assert client.delete(f"/api/v1/solve/wrongs/{wid}", headers=_headers(token)).status_code == 200
    assert _review_item(client, token, item_id).status_code == 404


def test_oversized_item_id(client, token):
    """超大 id → 404（不许 500）。"""
    big = 9223372036854775808
    assert _patch_item(client, token, big, {"name": "x"}).status_code == 404
    assert _delete_item(client, token, big).status_code == 404


def test_rewards_and_room_theme_implemented(client, token):
    """GET /rewards（PLS-06）与 PATCH /room（PLS-07）已实现并返回 200。"""
    r_rew = client.get("/api/v1/palace/rewards", headers=_headers(token))
    assert r_rew.status_code == 200 and len(r_rew.get_json()["data"]["items"]) >= 4
    r_room = client.patch("/api/v1/palace/room", json={"theme": "library"}, headers=_headers(token))
    assert r_room.status_code == 200 and r_room.get_json()["data"]["room"]["theme"] == "library"


def test_link_brain_note(client, token, app):
    """link brain 笔记：name 取标题 strip 后前 64 字（长标题截断、带空白去空白）。"""
    item_id = _create_item(client, token, {"item_type": "frame", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    long_title = "笔" * 70
    resp = client.post(
        "/api/v1/brain/notes",
        json={"title": long_title, "content_md": "# 笔记正文"},
        headers=_headers(token),
    )
    assert resp.status_code == 201
    note_id = resp.get_json()["data"]["id"]
    resp = _link_item(client, token, item_id, {"link_type": "note", "link_id": note_id})
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["link_type"] == "note"
    assert data["link_id"] == note_id
    assert data["name"] == long_title[:64]

    # 标题带首尾空白（直接播种，绕开 brain 创建时的 strip）：自动填名去空白
    item2_id = _create_item(client, token, {"item_type": "frame", "grid_x": 3, "grid_y": 0}).get_json()["data"]["id"]
    with app.app_context():
        note = BrainNote(user_id=1, title="  带空白的笔记  ", content_md="正文")
        db.session.add(note)
        db.session.commit()
        note2_id = note.id
    resp = _link_item(client, token, item2_id, {"link_type": "note", "link_id": note2_id})
    assert resp.status_code == 200
    assert resp.get_json()["data"]["name"] == "带空白的笔记"


def test_link_brain_file(client, token, app):
    """link brain 文件：解析失败 409 PALACE_LINK_UNAVAILABLE；解析成功可链接并自动填名。"""
    item_id = _create_item(client, token, {"item_type": "frame", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    with app.app_context():
        failed = BrainFile(user_id=1, title="损坏资料.pdf", file_type="pdf", hash="palace-fail", parse_status="failed")
        ok = BrainFile(user_id=1, title="  正常资料.pdf  ", file_type="pdf", hash="palace-ok", parse_status="ok", summary="已解析摘要")
        db.session.add_all([failed, ok])
        db.session.commit()
        failed_id, ok_id = failed.id, ok.id

    resp = _link_item(client, token, item_id, {"link_type": "file", "link_id": failed_id})
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "PALACE_LINK_UNAVAILABLE"
    assert resp.get_json()["error"]["message"] == "关联文件解析失败，暂不可链接"

    resp = _link_item(client, token, item_id, {"link_type": "file", "link_id": ok_id})
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["link_type"] == "file"
    assert data["link_id"] == ok_id
    assert data["name"] == "正常资料.pdf"

    resp = _review_item(client, token, item_id)
    assert resp.status_code == 200
    review = resp.get_json()["data"]
    assert review["review_count"] == 1
    assert review["content"] == "已解析摘要"


def test_locked_user_401(client, token, app):
    """锁定用户访问 palace 各入口 → 401 UNAUTHORIZED。"""
    room = _get_room(client, token).get_json()["data"]
    item_id = next(i["id"] for i in room["items"] if i["item_type"] == "desk")
    with app.app_context():
        db.session.get(UserAccount, 1).status = "locked"
        db.session.commit()

    calls = [
        _get_room(client, token),
        client.get("/api/v1/palace/items", headers=_headers(token)),
        _create_item(client, token, {"item_type": "box", "grid_x": 5, "grid_y": 5}),
        _patch_item(client, token, item_id, {"name": "x"}),
        _delete_item(client, token, item_id),
        _link_item(client, token, item_id, {"link_type": "wrong", "link_id": 1}),
        _review_item(client, token, item_id),
    ]
    for resp in calls:
        assert resp.status_code == 401
        assert resp.get_json()["error"]["code"] == "UNAUTHORIZED"


def test_link_brain_file_parsing_409(client, token, app):
    """parse_status=parsing 的 BrainFile link/review 均 409 PALACE_LINK_UNAVAILABLE。"""
    item_id = _create_item(client, token, {"item_type": "frame", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    with app.app_context():
        parsing = BrainFile(user_id=1, title="解析中.pdf", file_type="pdf", hash="palace-parsing", parse_status="parsing")
        db.session.add(parsing)
        db.session.commit()
        parsing_id = parsing.id

    resp = _link_item(client, token, item_id, {"link_type": "file", "link_id": parsing_id})
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "PALACE_LINK_UNAVAILABLE"
    assert resp.get_json()["error"]["message"] == "关联文件正在解析中，请稍后再试"

    # 手动绑定 parsing 文件后 review → 409
    with app.app_context():
        item = db.session.get(PalaceItem, item_id)
        item.link_type = "file"
        item.link_id = parsing_id
        db.session.commit()
    resp = _review_item(client, token, item_id)
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "PALACE_LINK_UNAVAILABLE"
    assert resp.get_json()["error"]["message"] == "关联文件正在解析中，请稍后再试"


def test_review_refreshes_updated_at(client, token, app):
    """review 后 updated_at 已被刷新。"""
    item_id = _create_item(client, token, {"item_type": "frame", "grid_x": 2, "grid_y": 0}).get_json()["data"]["id"]
    with app.app_context():
        ok = BrainFile(user_id=1, title="资料.pdf", file_type="pdf", hash="palace-ok-refresh", parse_status="ok", summary="摘要")
        db.session.add(ok)
        db.session.commit()
        ok_id = ok.id
    _link_item(client, token, item_id, {"link_type": "file", "link_id": ok_id})

    # 把 updated_at 回拨到 2020-01-01，让「刷新」可被严格断言
    from datetime import datetime, timezone
    with app.app_context():
        item = db.session.get(PalaceItem, item_id)
        item.updated_at = datetime(2020, 1, 1, tzinfo=timezone.utc)
        db.session.commit()
        before = item.updated_at
    resp = _review_item(client, token, item_id)
    assert resp.status_code == 200
    with app.app_context():
        after = db.session.get(PalaceItem, item_id).updated_at
    assert after > before


def test_palace_shelf_books_themes_rewards_and_lamp_skin(client, token, other_user, app):
    """PLS-06 奖励摆件 + PLS-07 房间换装 + PLS-08 单书柜多本真书收纳/翻阅/取出 + 台灯开关状态持久化。"""
    from app.common.auth import create_token
    from app.modules.brain.models import BrainNote

    # 1. 房间主题切换（合法 & 非法 422）
    r_theme = client.patch("/api/v1/palace/room", json={"theme": "snow_cabin"}, headers=_headers(token))
    assert r_theme.status_code == 200 and r_theme.get_json()["data"]["room"]["theme"] == "snow_cabin"
    assert client.patch("/api/v1/palace/room", json={"theme": "space_ship"}, headers=_headers(token)).status_code == 422

    # 2. 创建书架与台灯，并切换台灯 skin_id='lit' 持久化
    shelf_id = _create_item(client, token, {"item_type": "bookshelf", "grid_x": 0, "grid_y": 3, "name": "算法书柜"}).get_json()["data"]["id"]
    lamp_id = _create_item(client, token, {"item_type": "lamp", "grid_x": 3, "grid_y": 3}).get_json()["data"]["id"]
    r_lamp = client.patch(f"/api/v1/palace/items/{lamp_id}", json={"skin_id": "lit"}, headers=_headers(token))
    assert r_lamp.status_code == 200 and r_lamp.get_json()["data"]["skin_id"] == "lit"

    # 3. 放入 2 篇真实笔记进同一个书柜，防重复 409，翻阅第 2 本累计复习，取出第 1 本不删原笔记
    with app.app_context():
        n1 = BrainNote(user_id=1, title="二分查找模板", content_md="闭区间 while left <= right", tags=["编程"])
        n2 = BrainNote(user_id=1, title="动态规划状态压缩", content_md="滚动数组优化空间复杂度", tags=["编程"])
        db.session.add_all([n1, n2])
        db.session.commit()
        n1_id, n2_id = n1.id, n2.id
        other_tok = create_token(2)

    b1 = client.post(
        f"/api/v1/palace/items/{shelf_id}/books",
        json={"link_type": "note", "link_id": n1_id, "spine_color": "#2f855a"},
        headers=_headers(token),
    )
    assert b1.status_code == 201
    b1_id = b1.get_json()["data"]["book"]["id"]
    # 重复放入同一本书 → 409
    assert client.post(
        f"/api/v1/palace/items/{shelf_id}/books",
        json={"link_type": "note", "link_id": n1_id},
        headers=_headers(token),
    ).status_code == 409

    b2 = client.post(
        f"/api/v1/palace/items/{shelf_id}/books",
        json={"link_type": "note", "link_id": n2_id},
        headers=_headers(token),
    )
    assert b2.status_code == 201 and len(b2.get_json()["data"]["item"]["books"]) == 2
    b2_id = b2.get_json()["data"]["book"]["id"]

    # 跨用户越权访问 → 404
    assert client.post(
        f"/api/v1/palace/items/{shelf_id}/books/{b2_id}/review",
        headers=_headers(other_tok),
    ).status_code == 404

    # 翻阅第 2 本书 → 返回完整内容并增加 review_count
    rev = client.post(f"/api/v1/palace/items/{shelf_id}/books/{b2_id}/review", headers=_headers(token))
    assert rev.status_code == 200
    rdata = rev.get_json()["data"]
    assert rdata["title"] == "动态规划状态压缩" and "滚动数组" in rdata["content"] and rdata["review_count"] == 1

    # 取出第 1 本书 → 书柜剩 1 本，主链接自动递补为第 2 本
    rm = client.delete(f"/api/v1/palace/items/{shelf_id}/books/{b1_id}", headers=_headers(token))
    assert rm.status_code == 200
    rem_item = rm.get_json()["data"]["item"]
    assert len(rem_item["books"]) == 1 and rem_item["link_id"] == n2_id

    # 4. 奖励摆件列表 PLS-06（迎新小雪海豹已解锁，写了笔记星象仪也解锁）
    rew = client.get("/api/v1/palace/rewards", headers=_headers(token))
    assert rew.status_code == 200
    rew_items = {r["skin_id"]: r for r in rew.get_json()["data"]["items"]}
    assert rew_items["reward_seal"]["unlocked"] is True
    assert rew_items["reward_orrery"]["unlocked"] is True


def test_multi_room_isolation_empty_new_rooms_and_rename(client, token):
    """多房间独立架构：首房默认初始化；推门进入新房是完全空房；支持重命名与各自独立 20 件容量。"""
    # 1. 默认首访进入 library（2 件默认家具），rooms 导览展示全部 4 间房
    r_lib = _get_room(client, token).get_json()["data"]
    assert r_lib["room"]["theme"] == "library"
    assert len(r_lib["items"]) == 2
    assert len(r_lib["rooms"]) == 4
    summary_by_theme = {r["theme"]: r for r in r_lib["rooms"]}
    assert summary_by_theme["library"]["item_count"] == 2
    assert summary_by_theme["cuphead_parlor"]["item_count"] == 0
    assert summary_by_theme["cuphead_parlor"]["initialized"] is False

    # 2. 推门进入「茶杯绘本屋」：必须是完全空房间（0 件家具），且不污染星夜藏书室
    r_cup = client.patch(
        "/api/v1/palace/room",
        json={"theme": "cuphead_parlor", "name": "英语阅读馆"},
        headers=_headers(token),
    )
    assert r_cup.status_code == 200
    cup_data = r_cup.get_json()["data"]
    assert cup_data["room"]["theme"] == "cuphead_parlor"
    assert cup_data["room"]["name"] == "英语阅读馆"
    assert cup_data["items"] == []

    # 3. 在茶杯绘本屋放 1 件落地灯，再切回 library，两间房家具严格隔离
    created = _create_item(
        client,
        token,
        {"item_type": "lamp", "grid_x": 0, "grid_y": 0, "name": "爵士灯"},
    )
    assert created.status_code == 201
    assert created.get_json()["data"]["room_theme"] == "cuphead_parlor"

    r_back = client.get("/api/v1/palace/room?theme=library", headers=_headers(token))
    assert r_back.status_code == 200
    back_data = r_back.get_json()["data"]
    assert back_data["room"]["theme"] == "library"
    assert len(back_data["items"]) == 2
    by_theme2 = {r["theme"]: r for r in back_data["rooms"]}
    assert by_theme2["cuphead_parlor"]["name"] == "英语阅读馆"
    assert by_theme2["cuphead_parlor"]["item_count"] == 1

    # 4. 传空字符串 name 恢复默认房名
    r_reset = client.patch(
        "/api/v1/palace/room",
        json={"theme": "cuphead_parlor", "name": ""},
        headers=_headers(token),
    )
    assert r_reset.status_code == 200
    assert r_reset.get_json()["data"]["room"]["name"] == "茶杯绘本屋"


def test_cross_room_transfer_with_books_and_global_unique_reward(client, token, app):
    """家具带书一键跨房搬家 + 成就纪念摆件全宫殿唯一一件。"""
    # 1. 在默认 library 建一个书架并放入一篇真实笔记
    shelf_id = _create_item(
        client,
        token,
        {"item_type": "bookshelf", "grid_x": 2, "grid_y": 0, "name": "线性代数书架"},
    ).get_json()["data"]["id"]
    with app.app_context():
        note = BrainNote(user_id=1, title="特征值与特征向量", content_md="Av = λv", tags=["数学"])
        db.session.add(note)
        db.session.commit()
        note_id = note.id

    b_resp = client.post(
        f"/api/v1/palace/items/{shelf_id}/books",
        json={"link_type": "note", "link_id": note_id},
        headers=_headers(token),
    )
    assert b_resp.status_code == 201

    # 2. 在 snow_cabin 的 (2, 0) 先占一个格，然后把书架跨房搬去 snow_cabin（应自动避让空位且保留真书）
    occ = _create_item(
        client,
        token,
        {"item_type": "plant", "grid_x": 2, "grid_y": 0, "room_theme": "snow_cabin"},
    )
    assert occ.status_code == 201

    moved = _patch_item(client, token, shelf_id, {"target_room_theme": "snow_cabin"})
    assert moved.status_code == 200
    moved_data = moved.get_json()["data"]
    assert moved_data["room_theme"] == "snow_cabin"
    assert (moved_data["grid_x"], moved_data["grid_y"]) != (2, 0)
    assert len(moved_data["books"]) == 1
    assert moved_data["books"][0]["title"] == "特征值与特征向量"

    # library 里已不再有该书架，snow_cabin 里有 2 件（绿植 + 搬来的书架）
    lib_items = client.get("/api/v1/palace/items?theme=library", headers=_headers(token)).get_json()["data"]["items"]
    snow_items = client.get("/api/v1/palace/items?theme=snow_cabin", headers=_headers(token)).get_json()["data"]["items"]
    assert all(it["id"] != shelf_id for it in lib_items)
    assert len(snow_items) == 2

    # 3. 成就摆件全宫殿唯一：先摆到 warm_study，再尝试摆到 library 应返回 409 PALACE_REWARD_LOCKED
    seal = _create_item(
        client,
        token,
        {
            "item_type": "box",
            "grid_x": 4,
            "grid_y": 4,
            "name": "小雪海豹摆件",
            "skin_id": "reward_seal",
            "room_theme": "warm_study",
        },
    )
    assert seal.status_code == 201
    seal_id = seal.get_json()["data"]["id"]

    dup = _create_item(
        client,
        token,
        {
            "item_type": "box",
            "grid_x": 5,
            "grid_y": 5,
            "name": "小雪海豹摆件",
            "skin_id": "reward_seal",
            "room_theme": "library",
        },
    )
    assert dup.status_code == 409
    assert dup.get_json()["error"]["code"] == "PALACE_REWARD_LOCKED"

    # rewards 接口准确汇报已摆放在 warm_study
    rew = client.get("/api/v1/palace/rewards", headers=_headers(token)).get_json()["data"]["items"]
    seal_rw = next(r for r in rew if r["skin_id"] == "reward_seal")
    assert seal_rw["placed"] is True
    assert seal_rw["placed_item_id"] == seal_id
    assert seal_rw["placed_room_theme"] == "warm_study"
    assert seal_rw["placed_room_name"] == "午后宣纸书斋"

    # 将小雪海豹跨房搬去 library 后，rewards 归属同步更新为 library
    assert _patch_item(client, token, seal_id, {"target_room_theme": "library"}).status_code == 200
    rew2 = client.get("/api/v1/palace/rewards", headers=_headers(token)).get_json()["data"]["items"]
    seal_rw2 = next(r for r in rew2 if r["skin_id"] == "reward_seal")
    assert seal_rw2["placed_room_theme"] == "library"
    assert seal_rw2["placed_room_name"] == "星夜藏书室"


def test_sqlite_legacy_single_room_migration(tmp_path):
    """旧版单房间 SQLite（uk_room_user）重启升级时自动无损迁移为多房间，保留全部既有家具。"""
    import sqlite3
    from app import create_app
    from app.config import Config

    db_file = tmp_path / "legacy_palace.db"
    conn = sqlite3.connect(db_file)
    try:
        conn.executescript(
            """
            CREATE TABLE user_account (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                phone VARCHAR(20),
                nickname VARCHAR(32) NOT NULL DEFAULT '',
                avatar_url VARCHAR(255) NOT NULL DEFAULT '',
                grade VARCHAR(32) NOT NULL DEFAULT '',
                major VARCHAR(64) NOT NULL DEFAULT '',
                goal VARCHAR(128) NOT NULL DEFAULT '',
                status VARCHAR(16) NOT NULL DEFAULT 'active',
                last_login_at DATETIME,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE palace_room (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                theme VARCHAR(32) NOT NULL DEFAULT 'library',
                grid_w INTEGER NOT NULL DEFAULT 10,
                grid_h INTEGER NOT NULL DEFAULT 10,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                CONSTRAINT uk_room_user UNIQUE (user_id),
                FOREIGN KEY(user_id) REFERENCES user_account (id)
            );
            CREATE TABLE palace_item (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                room_id INTEGER NOT NULL,
                user_id INTEGER NOT NULL,
                item_type VARCHAR(32) NOT NULL,
                skin_id VARCHAR(32) NOT NULL DEFAULT '',
                grid_x INTEGER NOT NULL DEFAULT 0,
                grid_y INTEGER NOT NULL DEFAULT 0,
                z_index INTEGER NOT NULL DEFAULT 0,
                link_type VARCHAR(16) NOT NULL DEFAULT 'none',
                link_id INTEGER,
                name VARCHAR(64) NOT NULL DEFAULT '',
                is_reward BOOLEAN NOT NULL DEFAULT 0,
                review_count INTEGER NOT NULL DEFAULT 0,
                last_review_at DATETIME,
                version INTEGER NOT NULL DEFAULT 1,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                CONSTRAINT uk_item_slot UNIQUE (room_id, grid_x, grid_y),
                FOREIGN KEY(room_id) REFERENCES palace_room (id),
                FOREIGN KEY(user_id) REFERENCES user_account (id)
            );
            INSERT INTO user_account (id, nickname) VALUES (1, '旧版同学');
            INSERT INTO palace_room (id, user_id, theme) VALUES (1, 1, 'cuphead_parlor');
            INSERT INTO palace_item (id, room_id, user_id, item_type, grid_x, grid_y, name)
            VALUES (10, 1, 1, 'bookshelf', 0, 0, '历史旧书架');
            """
        )
        conn.commit()
    finally:
        conn.close()

    class LegacyCfg(Config):
        TESTING = True
        CREATE_ALL = True
        SQLALCHEMY_DATABASE_URI = f"sqlite:///{db_file.as_posix()}"

    migrated_app = create_app(LegacyCfg)
    with migrated_app.app_context():
        from app.modules.palace.models import PalaceRoom
        from app.modules.palace import service as palace_service

        # 老房间和老家具原位保留
        res = palace_service.get_room(1)
        assert res["room"]["id"] == 1
        assert res["room"]["theme"] == "cuphead_parlor"
        assert len(res["items"]) == 1 and res["items"][0]["name"] == "历史旧书架"

        # 立刻可以推门进入第二间房（library），且为完全空房
        res2 = palace_service.update_theme(1, {"theme": "library"})
        assert res2["room"]["theme"] == "library"
        assert res2["items"] == []
        assert db.session.query(PalaceRoom).filter_by(user_id=1).count() == 2
        db.engine.dispose()



def test_reward_skin_pack_variants_preserve_global_uniqueness(client, token):
    """成就摆件切换茶杯绘本皮肤（reward_orrery:cuphead）后仍保持全宫殿唯一且防篡改身份。"""
    # 1. 以茶杯皮肤摆放星象仪
    created = _create_item(
        client,
        token,
        {
            "item_type": "lamp",
            "grid_x": 1,
            "grid_y": 1,
            "name": "黄金星象仪",
            "skin_id": "reward_orrery:cuphead",
            "room_theme": "cuphead_parlor",
        },
    )
    assert created.status_code == 201
    oid = created.get_json()["data"]["id"]
    assert created.get_json()["data"]["skin_id"] == "reward_orrery:cuphead"

    # 2. 尝试在另一间房再放经典版 reward_orrery → 409 PALACE_REWARD_LOCKED
    dup = _create_item(
        client,
        token,
        {
            "item_type": "lamp",
            "grid_x": 2,
            "grid_y": 2,
            "skin_id": "reward_orrery",
            "room_theme": "library",
        },
    )
    assert dup.status_code == 409
    assert dup.get_json()["error"]["code"] == "PALACE_REWARD_LOCKED"

    # 3. 成就面板依然准确识别为已摆放
    rew = client.get("/api/v1/palace/rewards", headers=_headers(token)).get_json()["data"]["items"]
    orrery = next(r for r in rew if r["skin_id"] == "reward_orrery")
    assert orrery["placed"] is True
    assert orrery["placed_item_id"] == oid
    assert orrery["placed_room_theme"] == "cuphead_parlor"

    # 4. 允许在同款成就摆件上切回经典皮肤，禁止篡改成另一款成就摆件
    ok_switch = _patch_item(client, token, oid, {"skin_id": "reward_orrery"})
    assert ok_switch.status_code == 200
    assert ok_switch.get_json()["data"]["skin_id"] == "reward_orrery"

    bad_tamper = _patch_item(client, token, oid, {"skin_id": "reward_trophy"})
    assert bad_tamper.status_code == 409
    assert bad_tamper.get_json()["error"]["code"] == "PALACE_REWARD_LOCKED"
