"""学伴自主多步调工具注册表与安全执行器（OpenAI Function Calling / ReAct）。

安全边界：
- 所有工具执行强制绑定服务端认证后的 user_id，严禁信任模型传入的越权 ID；
- 仅暴露安全读查询、受控新建（闪卡/笔记/书架放书）与客户端导航预设（番茄钟），绝不暴露删库或不可逆删除工具；
- 任意参数异常、业务 404/409 或内部错误均收敛为 {"ok": False, "summary": ...}，交由模型自然修正或向用户说明，绝不中断流。
"""

from collections import Counter
from datetime import datetime, timedelta, timezone
import json
import logging

from app.common.errors import ApiError
from app.extensions import db

logger = logging.getLogger(__name__)

MAX_AGENT_TOOL_ROUNDS = 4
MAX_TOTAL_TOOL_CALLS = 8
MAX_TOOL_RESULT_CHARS = 2400

TOOL_LABELS: dict[str, str] = {
    "get_study_overview": "查询全站学习全景",
    "list_recent_wrongs": "查阅待攻错题",
    "list_brain_notes": "检索学习笔记",
    "create_flashcards": "批量制作 SM-2 闪卡",
    "create_study_note": "撰写 Markdown 笔记",
    "shelve_to_palace": "收入记忆宫殿书架",
    "start_focus_timer": "预设专注番茄钟",
}

_ROOM_THEME_ALIASES = {
    "library": "library",
    "图书馆": "library",
    "星夜藏书室": "library",
    "星夜图书馆": "library",
    "星夜": "library",
    "warm_study": "warm_study",
    "书斋": "warm_study",
    "午后书斋": "warm_study",
    "午后宣纸书斋": "warm_study",
    "宣纸": "warm_study",
    "snow_cabin": "snow_cabin",
    "雪屋": "snow_cabin",
    "雪夜": "snow_cabin",
    "雪夜木屋": "snow_cabin",
    "雪夜暖木屋": "snow_cabin",
    "木屋": "snow_cabin",
    "cuphead_parlor": "cuphead_parlor",
    "cuphead": "cuphead_parlor",
    "茶杯": "cuphead_parlor",
    "茶杯头": "cuphead_parlor",
    "茶杯绘本": "cuphead_parlor",
    "茶杯绘本屋": "cuphead_parlor",
    "绘本": "cuphead_parlor",
}

_ROOM_THEME_NAMES = {
    "library": "星夜藏书室",
    "warm_study": "午后宣纸书斋",
    "snow_cabin": "雪夜暖木屋",
    "cuphead_parlor": "茶杯绘本屋",
}

AGENT_TOOL_SCHEMAS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "get_study_overview",
            "description": "读取用户当前跨 5 大模块的学习全景（今日专注分钟、到期闪卡、各科待攻错题、记忆宫殿房间与藏书、以及已学习的偏好习惯）。当用户询问自己的学习进度、待办或要安排今日计划时调用。",
            "parameters": {
                "type": "object",
                "properties": {},
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_recent_wrongs",
            "description": "查询用户近期未掌握的错题列表（含题干、科目、知识点标签与错因），用于基于真实错题整理闪卡、笔记或复盘计划。",
            "parameters": {
                "type": "object",
                "properties": {
                    "subject_tag": {
                        "type": "string",
                        "description": "可选科目筛选关键词，如「数学」「高数」「英语」「编程」；留空查全部科目。",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "返回条数上限（1-5，默认 5）。",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_brain_notes",
            "description": "按关键词检索用户的学习笔记，返回 note_id、标题、标签与摘要。",
            "parameters": {
                "type": "object",
                "properties": {
                    "keyword": {
                        "type": "string",
                        "description": "可选搜索关键词；留空则返回最近创建的笔记。",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "返回条数上限（1-5，默认 5）。",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "create_flashcards",
            "description": "在学习智脑中批量创建 1-5 张 SM-2 记忆闪卡，供用户间隔重复复习。",
            "parameters": {
                "type": "object",
                "properties": {
                    "cards": {
                        "type": "array",
                        "description": "要创建的闪卡数组（1-5 张）。",
                        "items": {
                            "type": "object",
                            "properties": {
                                "front": {"type": "string", "description": "正面问题/考点提示（4-200字）"},
                                "back": {"type": "string", "description": "背面答案/核心结论（4-400字）"},
                                "subject_tag": {"type": "string", "description": "所属科目名称，如「数学」「英语」"},
                            },
                            "required": ["front", "back"],
                        },
                    }
                },
                "required": ["cards"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "create_study_note",
            "description": "在学习智脑中创建一篇结构化 Markdown 学习笔记，并返回 note_id（可继续传给 shelve_to_palace 收入记忆宫殿书架）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "笔记标题（2-60字）"},
                    "content_md": {"type": "string", "description": "Markdown 正文内容"},
                    "tags": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "1-4 个科目标签或知识点标签",
                    },
                },
                "required": ["title", "content_md"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "shelve_to_palace",
            "description": "将一篇已存在的笔记或错题放入用户记忆宫殿的书架中。如果目标房间还没有书架会自动放置一座书架再放书。",
            "parameters": {
                "type": "object",
                "properties": {
                    "link_type": {
                        "type": "string",
                        "enum": ["note", "wrong"],
                        "description": "放入的资源类型：note（笔记）或 wrong（错题）。",
                    },
                    "link_id": {
                        "type": "integer",
                        "description": "对应的 note_id 或 wrong_id。",
                    },
                    "room_theme": {
                        "type": "string",
                        "description": "目标房间（可选）：library（星夜藏书室）、warm_study（午后宣纸书斋）、snow_cabin（雪夜暖木屋）、cuphead_parlor（茶杯绘本屋）；也可直接传中文房间名。",
                    },
                },
                "required": ["link_type", "link_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "start_focus_timer",
            "description": "为用户在专注圣殿中预设（或直接开启）一轮专注番茄钟。",
            "parameters": {
                "type": "object",
                "properties": {
                    "planned_min": {
                        "type": "integer",
                        "description": "番茄时长（分钟，5-90，默认 25）。",
                    },
                    "subject_tag": {
                        "type": "string",
                        "description": "本次专注科目名称（可选），如「高数」「英语」。",
                    },
                    "auto_start": {
                        "type": "boolean",
                        "description": "是否要求立即跳去并自动开始计时（默认 false 仅预设，仅当用户明确说“立刻开始/现在就开”时设为 true）。",
                    },
                },
                "required": ["planned_min"],
            },
        },
    },
]


def _resolve_room_theme(raw: str | None) -> str | None:
    if not raw or not isinstance(raw, str):
        return None
    clean = raw.strip().lower()
    if not clean:
        return None
    if clean in _ROOM_THEME_ALIASES:
        return _ROOM_THEME_ALIASES[clean]
    for alias, theme in _ROOM_THEME_ALIASES.items():
        if alias in clean:
            return theme
    return None


def _parse_tool_args(raw_arguments) -> dict:
    if isinstance(raw_arguments, dict):
        return raw_arguments
    if not isinstance(raw_arguments, str) or not raw_arguments.strip():
        return {}
    try:
        parsed = json.loads(raw_arguments)
        return parsed if isinstance(parsed, dict) else {}
    except (ValueError, TypeError):
        return {}


def _tool_get_study_overview(user_id: int, args: dict, *, client_tz=None) -> dict:
    del args
    from app.modules.brain.models import BrainFlashcard, BrainNote
    from app.modules.los import service as los_service
    from app.modules.palace.models import PalaceItem, PalaceRoom, PalaceShelfBook
    from app.modules.solve.models import REVIEW_STATUS_MASTERED, WrongQuestion
    from app.modules.timer.models import TimerSession, TimerStatus

    now_utc = datetime.now(timezone.utc).replace(tzinfo=None)
    tz = client_tz or timezone.utc
    now_local = now_utc.replace(tzinfo=timezone.utc).astimezone(tz)
    local_day_start_utc = (
        datetime(now_local.year, now_local.month, now_local.day, tzinfo=tz)
        .astimezone(timezone.utc)
        .replace(tzinfo=None)
    )

    sessions = (
        db.session.execute(
            db.select(TimerSession)
            .where(TimerSession.user_id == user_id, TimerSession.status == TimerStatus.COMPLETED)
            .order_by(TimerSession.id.desc())
            .limit(30)
        )
        .scalars()
        .all()
    )
    today_focus_min = 0
    for s in sessions:
        ref_dt = s.end_at or s.start_at or s.created_at
        if ref_dt is not None:
            if ref_dt.tzinfo is not None:
                ref_dt = ref_dt.astimezone(timezone.utc).replace(tzinfo=None)
            if ref_dt >= local_day_start_utc:
                today_focus_min += max(int(s.duration_sec or 0), 0) // 60

    due_cards = (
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
    note_count = (
        db.session.execute(
            db.select(db.func.count(BrainNote.id)).where(
                BrainNote.user_id == user_id,
                BrainNote.deleted_at.is_(None),
            )
        ).scalar()
        or 0
    )

    wrong_subjs = (
        db.session.execute(
            db.select(WrongQuestion.subject_tag).where(
                WrongQuestion.user_id == user_id,
                WrongQuestion.review_status != REVIEW_STATUS_MASTERED,
            )
        )
        .scalars()
        .all()
    )
    wrong_by_subj = dict(Counter((s or "未分类").strip() or "未分类" for s in wrong_subjs).most_common(5))

    rooms = db.session.execute(db.select(PalaceRoom).where(PalaceRoom.user_id == user_id)).scalars().all()
    items_cnt = (
        db.session.execute(db.select(db.func.count(PalaceItem.id)).where(PalaceItem.user_id == user_id)).scalar()
        or 0
    )
    books_cnt = (
        db.session.execute(db.select(db.func.count(PalaceShelfBook.id)).where(PalaceShelfBook.user_id == user_id)).scalar()
        or 0
    )

    pref = los_service._build_preference_profile(user_id, now_utc, personalized_rec=True)
    data = {
        "today_focus_min": today_focus_min,
        "due_flashcards": len(due_cards),
        "note_count": int(note_count),
        "unmastered_wrongs": len(wrong_subjs),
        "wrongs_by_subject": wrong_by_subj,
        "palace_rooms": [r.theme for r in rooms],
        "palace_items": int(items_cnt),
        "palace_books": int(books_cnt),
        "preferred_focus_min": pref.get("preferred_focus_min"),
        "preference_summary": pref.get("summary") or "",
    }
    summary = (
        f"今日专注 {today_focus_min} 分钟 · 到期闪卡 {len(due_cards)} 张 · "
        f"待攻错题 {len(wrong_subjs)} 道 · 宫殿藏书 {int(books_cnt)} 本"
    )
    return {"ok": True, "summary": summary, "data": data, "client_action": None}


_SUBJECT_ALIAS_GROUPS = (
    ("数学", "高数", "高等数学", "线代", "线性代数", "概率", "概率论", "微积分"),
    ("编程", "代码", "计算机", "算法", "数据结构", "操作系统", "计网", "计算机网络", "计组", "计算机组成原理"),
)


def _is_ordered_subseq(needle: str, haystack: str) -> bool:
    it = iter(haystack)
    return all(ch in it for ch in needle)


def _subject_matches(query: str, subject: str, question_text: str, tags_joined: str) -> bool:
    kw = query.strip().lower()
    if not kw:
        return True
    subj = subject.strip().lower()
    if kw in subj or kw in question_text.lower() or kw in tags_joined.lower():
        return True
    # 兼容中文常见学科简称有序子序列匹配（如 高数 -> 高等数学、线代 -> 线性代数、计网 -> 计算机网络）
    if 2 <= len(kw) <= 4 and all("\u4e00" <= ch <= "\u9fff" for ch in kw):
        if _is_ordered_subseq(kw, subj):
            return True
    for group in _SUBJECT_ALIAS_GROUPS:
        if any(kw in alias or alias in kw for alias in group) and any(alias in subj or subj in alias for alias in group if subj):
            return True
    return False


def _tool_list_recent_wrongs(user_id: int, args: dict, *, client_tz=None) -> dict:
    del client_tz
    from app.modules.solve.models import REVIEW_STATUS_MASTERED, WrongQuestion

    subject_kw = str(args.get("subject_tag") or "").strip()[:24]
    limit = max(1, min(5, int(args.get("limit") or 5)))

    rows = (
        db.session.execute(
            db.select(WrongQuestion)
            .where(
                WrongQuestion.user_id == user_id,
                WrongQuestion.review_status != REVIEW_STATUS_MASTERED,
            )
            .order_by(WrongQuestion.id.desc())
            .limit(40)
        )
        .scalars()
        .all()
    )
    matched = []
    for w in rows:
        subj = (w.subject_tag or "未分类").strip()
        if subject_kw:
            tags_joined = " ".join(str(t) for t in (w.knowledge_tags or []))
            if not _subject_matches(subject_kw, subj, w.question_text or "", tags_joined):
                continue
        matched.append(
            {
                "id": w.id,
                "subject_tag": subj,
                "question_text": (w.question_text or "")[:160],
                "answer": (w.answer or "")[:120],
                "knowledge_tags": list(w.knowledge_tags or [])[:4],
                "wrong_reason": (w.wrong_reason or "")[:100],
                "review_status": w.review_status,
            }
        )
        if len(matched) >= limit:
            break

    subj_desc = f"「{subject_kw}」" if subject_kw else "全部科目"
    summary = f"在{subj_desc}找到 {len(matched)} 道待攻错题" if matched else f"{subj_desc}暂无未掌握错题"
    action = (
        {
            "target_module": "solve",
            "label": f"查看{subject_kw or ''}错题本",
            "payload": {"tab": "wrongs", "subject_tag": subject_kw},
        }
        if matched
        else None
    )
    return {"ok": True, "summary": summary, "data": {"items": matched, "count": len(matched)}, "client_action": action}


def _tool_list_brain_notes(user_id: int, args: dict, *, client_tz=None) -> dict:
    del client_tz
    from app.modules.brain.models import BrainNote

    keyword = str(args.get("keyword") or "").strip()[:32]
    limit = max(1, min(5, int(args.get("limit") or 5)))

    rows = (
        db.session.execute(
            db.select(BrainNote)
            .where(BrainNote.user_id == user_id, BrainNote.deleted_at.is_(None))
            .order_by(BrainNote.updated_at.desc(), BrainNote.id.desc())
            .limit(40)
        )
        .scalars()
        .all()
    )
    matched = []
    kw_low = keyword.lower()
    for n in rows:
        if kw_low:
            hay = f"{n.title} {' '.join(n.tags or [])} {n.content_md[:240]}".lower()
            if kw_low not in hay:
                continue
        matched.append(
            {
                "id": n.id,
                "title": n.title,
                "tags": list(n.tags or [])[:5],
                "excerpt": (n.content_md or "").strip()[:140],
            }
        )
        if len(matched) >= limit:
            break

    summary = f"检索到 {len(matched)} 篇相关笔记" if matched else "暂未检索到匹配笔记"
    return {"ok": True, "summary": summary, "data": {"items": matched, "count": len(matched)}, "client_action": None}


def _tool_create_flashcards(user_id: int, args: dict, *, client_tz=None) -> dict:
    del client_tz
    from app.modules.brain import service as brain_service

    raw_cards = args.get("cards")
    if not isinstance(raw_cards, list) or not raw_cards:
        return {"ok": False, "summary": "未提供有效闪卡列表", "data": {"error": "cards must be non-empty list"}, "client_action": None}

    created: list[dict] = []
    for raw in raw_cards[:5]:
        if not isinstance(raw, dict):
            continue
        front = str(raw.get("front") or "").strip()[:400]
        back = str(raw.get("back") or "").strip()[:1000]
        subj = str(raw.get("subject_tag") or "").strip()[:24] or "综合"
        if len(front) < 2 or len(back) < 2:
            continue
        card = brain_service.create_flashcard(
            user_id,
            {
                "front": front,
                "back": back,
                "source_type": "manual",
                "source_id": None,
                "subject_tag": subj,
            },
        )
        created.append({"id": card["id"], "front": card["front"][:60], "subject_tag": card["subject_tag"]})

    if not created:
        return {"ok": False, "summary": "闪卡正反面内容为空，未创建", "data": {"error": "no valid cards"}, "client_action": None}

    return {
        "ok": True,
        "summary": f"已在智脑创建 {len(created)} 张 SM-2 闪卡",
        "data": {"created_count": len(created), "cards": created},
        "client_action": {
            "target_module": "brain",
            "label": f"去智脑看 {len(created)} 张新闪卡",
            "payload": {"tab": "flashcards", "due_only": False},
        },
    }


def _tool_create_study_note(user_id: int, args: dict, *, client_tz=None) -> dict:
    del client_tz
    from app.modules.brain import service as brain_service

    title = str(args.get("title") or "").strip()[:80]
    content_md = str(args.get("content_md") or "").strip()[:8000]
    raw_tags = args.get("tags")
    tags: list[str] = []
    if isinstance(raw_tags, list):
        for t in raw_tags[:5]:
            ct = str(t or "").strip()[:20]
            if ct and ct not in tags:
                tags.append(ct)
    if len(title) < 2 or len(content_md) < 4:
        return {"ok": False, "summary": "笔记标题或正文过短，未创建", "data": {"error": "invalid note fields"}, "client_action": None}

    note = brain_service.create_note(
        user_id,
        {"title": title, "content_md": content_md, "tags": tags},
    )
    return {
        "ok": True,
        "summary": f"已创建笔记《{note['title']}》(#{note['id']})",
        "data": {"note_id": note["id"], "title": note["title"], "tags": note.get("tags") or []},
        "client_action": {
            "target_module": "brain",
            "label": f"打开笔记《{note['title'][:10]}》",
            "payload": {"tab": "notes", "note_id": note["id"]},
        },
    }


def _tool_shelve_to_palace(user_id: int, args: dict, *, client_tz=None) -> dict:
    del client_tz
    from app.modules.palace import service as palace_service

    link_type = str(args.get("link_type") or "").strip().lower()
    if link_type not in ("note", "wrong"):
        return {"ok": False, "summary": "仅支持将笔记(note)或错题(wrong)收入宫殿", "data": {"error": "invalid link_type"}, "client_action": None}
    try:
        link_id = int(args.get("link_id") or 0)
    except (ValueError, TypeError):
        link_id = 0
    if link_id <= 0:
        return {"ok": False, "summary": "缺少有效的资源编号 link_id", "data": {"error": "invalid link_id"}, "client_action": None}

    req_theme = _resolve_room_theme(args.get("room_theme"))

    # 核对目标房间主题（4 间独立房：library / warm_study / snow_cabin / cuphead_parlor）
    room_res = palace_service.get_room(user_id, theme=None)
    active_theme = str((room_res.get("room") or {}).get("theme") or "library")
    target_theme = req_theme if (req_theme and req_theme in palace_service.ROOM_THEMES) else active_theme

    # 查找目标房间内的可用书架/书桌/记忆箱（优先 bookshelf，且未满 12 本）
    items_res = palace_service.list_items(user_id, theme=target_theme)
    room_items = items_res.get("items") or []
    container_priority = {"bookshelf": 0, "box": 1, "desk": 2}
    candidate_containers = sorted(
        [
            it
            for it in room_items
            if it.get("item_type") in container_priority
            and len(it.get("books") or []) < palace_service.MAX_BOOKS_PER_ITEM
        ],
        key=lambda it: (container_priority.get(it.get("item_type", ""), 9), len(it.get("books") or []), it.get("id", 0)),
    )

    target_item_id: int | None = None
    target_item_name = "藏书架"
    auto_placed_shelf = False

    if candidate_containers:
        chosen = candidate_containers[0]
        target_item_id = int(chosen["id"])
        target_item_name = str(chosen.get("name") or "藏书架")
    else:
        # 该房间还没有书架：自动在靠墙位置摆一座新书架（create_item 内部自动避让占位）
        created_item = palace_service.create_item(
            user_id,
            {
                "room_theme": target_theme,
                "item_type": "bookshelf",
                "name": "学伴整理书架",
                "grid_x": 0,
                "grid_y": 1,
                "skin_id": "cuphead" if target_theme == "cuphead_parlor" else "classic",
            },
        )
        target_item_id = int(created_item["id"])
        target_item_name = str(created_item.get("name") or "学伴整理书架")
        auto_placed_shelf = True

    added = palace_service.add_shelf_book(
        user_id,
        target_item_id,
        {"link_type": link_type, "link_id": link_id},
    )
    book_title = str((added.get("book") or {}).get("title") or "知识书")
    room_label = _ROOM_THEME_NAMES.get(target_theme, target_theme)
    shelf_note = "（已顺手摆好新书架）" if auto_placed_shelf else ""
    return {
        "ok": True,
        "summary": f"已将《{book_title}》放入「{room_label}」的{target_item_name}{shelf_note}",
        "data": {
            "room_theme": target_theme,
            "room_name": room_label,
            "item_id": target_item_id,
            "item_name": target_item_name,
            "book_title": book_title,
            "auto_placed_shelf": auto_placed_shelf,
        },
        "client_action": {
            "target_module": "palace",
            "label": f"去{room_label}看新书",
            "payload": {
                "action": "focus",
                "room_theme": target_theme,
                "item_id": target_item_id,
                "item_name": target_item_name,
            },
        },
    }


def _tool_start_focus_timer(user_id: int, args: dict, *, client_tz=None) -> dict:
    del user_id, client_tz
    try:
        planned_min = int(args.get("planned_min") or 25)
    except (ValueError, TypeError):
        planned_min = 25
    planned_min = max(5, min(90, planned_min))
    subject_tag = str(args.get("subject_tag") or "").strip()[:24]
    auto_start = bool(args.get("auto_start", False))

    subj_desc = f"「{subject_tag}」" if subject_tag else ""
    verb = "准备并开启" if auto_start else "预设好"
    return {
        "ok": True,
        "summary": f"已为你{verb} {planned_min} 分钟{subj_desc}番茄钟",
        "data": {
            "mode": "pomodoro",
            "planned_min": planned_min,
            "subject_tag": subject_tag,
            "auto_start": auto_start,
        },
        "client_action": {
            "target_module": "timer",
            "label": f"开启 {planned_min} 分钟{subject_tag or '专注'}番茄",
            "payload": {
                "mode": "pomodoro",
                "planned_min": planned_min,
                "subject_tag": subject_tag,
                "auto_start": auto_start,
            },
        },
    }


_TOOL_HANDLERS = {
    "get_study_overview": _tool_get_study_overview,
    "list_recent_wrongs": _tool_list_recent_wrongs,
    "list_brain_notes": _tool_list_brain_notes,
    "create_flashcards": _tool_create_flashcards,
    "create_study_note": _tool_create_study_note,
    "shelve_to_palace": _tool_shelve_to_palace,
    "start_focus_timer": _tool_start_focus_timer,
}


def execute_agent_tool(user_id: int, name: str, raw_arguments, *, client_tz=None) -> dict:
    """安全调度执行单个 Agent 工具并保证永不抛出未捕获异常。"""
    tool_name = str(name or "").strip()
    handler = _TOOL_HANDLERS.get(tool_name)
    if handler is None:
        return {
            "ok": False,
            "summary": f"未知工具：{tool_name}",
            "data": {"error": "unknown_tool"},
            "client_action": None,
        }

    args = _parse_tool_args(raw_arguments)
    try:
        res = handler(user_id, args, client_tz=client_tz)
        return res
    except ApiError as err:
        db.session.rollback()
        return {
            "ok": False,
            "summary": err.message,
            "data": {"error": err.code, "message": err.message},
            "client_action": None,
        }
    except Exception as exc:
        logger.warning("agent tool execution failed: tool=%s err=%s", tool_name, exc, exc_info=True)
        db.session.rollback()
        return {
            "ok": False,
            "summary": "执行工具时遇到临时异常，已安全跳过",
            "data": {"error": "tool_execution_error"},
            "client_action": None,
        }


def serialize_tool_output_for_llm(result: dict) -> str:
    payload = {
        "ok": bool(result.get("ok")),
        "summary": str(result.get("summary") or ""),
        "data": result.get("data") or {},
    }
    raw = json.dumps(payload, ensure_ascii=False)
    if len(raw) > MAX_TOOL_RESULT_CHARS:
        raw = raw[: MAX_TOOL_RESULT_CHARS - 20] + '…","truncated":true}'
    return raw
