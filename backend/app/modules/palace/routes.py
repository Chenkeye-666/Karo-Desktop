"""palace 路由：全部 12 个端点（多房间切换/命名/家具摆放与跨房搬家/多书入柜/空间复习/全局成就摆件）。"""

from flask import Blueprint, g, request

from app.common.auth import auth_required
from app.common.errors import get_json_object
from app.common.response import success
from app.modules.palace import service as palace_service
from app.modules.palace.schemas import (
    ItemCreateSchema,
    ItemLinkSchema,
    ItemUpdateSchema,
    RoomThemeUpdateSchema,
    ShelfBookCreateSchema,
)

bp = Blueprint("palace", __name__, url_prefix="/api/v1/palace")


@bp.get("/room")
@auth_required
def get_room():
    theme = (request.args.get("theme") or "").strip() or None
    return success(palace_service.get_room(g.user_id, theme=theme))


@bp.post("/items")
@auth_required
def create_item():
    payload = ItemCreateSchema().load(get_json_object())
    return success(palace_service.create_item(g.user_id, payload), status=201)


@bp.patch("/items/<int:item_id>")
@auth_required
def update_item(item_id):
    payload = ItemUpdateSchema().load(get_json_object())
    return success(palace_service.update_item(g.user_id, item_id, payload))


@bp.delete("/items/<int:item_id>")
@auth_required
def delete_item(item_id):
    return success(palace_service.delete_item(g.user_id, item_id))


@bp.post("/items/<int:item_id>/link")
@auth_required
def link_item(item_id):
    payload = ItemLinkSchema().load(get_json_object())
    return success(palace_service.link_item(g.user_id, item_id, payload))


@bp.post("/items/<int:item_id>/review")
@auth_required
def review_item(item_id):
    return success(palace_service.review_item(g.user_id, item_id))


@bp.post("/items/<int:item_id>/books")
@auth_required
def add_shelf_book(item_id):
    payload = ShelfBookCreateSchema().load(get_json_object())
    return success(palace_service.add_shelf_book(g.user_id, item_id, payload), status=201)


@bp.delete("/items/<int:item_id>/books/<int:book_id>")
@auth_required
def remove_shelf_book(item_id, book_id):
    return success(palace_service.remove_shelf_book(g.user_id, item_id, book_id))


@bp.post("/items/<int:item_id>/books/<int:book_id>/review")
@auth_required
def review_shelf_book(item_id, book_id):
    return success(palace_service.review_shelf_book(g.user_id, item_id, book_id))


@bp.get("/items")
@auth_required
def list_items():
    theme = (request.args.get("theme") or "").strip() or None
    return success(palace_service.list_items(g.user_id, theme=theme))


@bp.get("/rewards")
@auth_required
def list_rewards():
    return success(palace_service.rewards(g.user_id))


@bp.patch("/room")
@auth_required
def update_theme():
    payload = RoomThemeUpdateSchema().load(get_json_object())
    return success(palace_service.update_theme(g.user_id, payload))
