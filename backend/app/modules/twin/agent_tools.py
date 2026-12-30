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

MAX_AGENT_TOOL_ROUNDS = 5
MAX_TOTAL_TOOL_CALLS = 10
MAX_TOOL_RESULT_CHARS = 3600

TOOL_LABELS: dict[str, str] = {
    "get_study_overview": "查询全站学习全景",
    "search_brain_files": "检索并阅读资料库",
    "get_file_outline": "提取资料全书章节目录",
    "list_brain_notes": "检索并阅读学习笔记",
    "list_flashcards": "查阅 SM-2 闪卡库",
    "list_brain_diaries": "查阅学习日记",
    "list_recent_wrongs": "查阅错题本",
    "list_palace_contents": "查阅记忆宫殿藏书",
    "manage_study_session": "更新带学复习进度",
    "review_flashcard": "登记 SM-2 闪卡评分",
    "update_wrong_status": "更新错题掌握状态",
    "record_wrong_question": "记录抽查盲区进错题本",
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
            "description": "读取用户当前跨全部模块的学习全景（今日与近7天分科专注分钟、资料库文件数、笔记数、日记数、到期闪卡、各科待攻错题、记忆宫殿房间与藏书、以及已学习的偏好习惯）。当用户询问自己的学习进度、待办或要安排计划时调用。",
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
            "name": "search_brain_files",
            "description": "检索并阅读用户在学习智脑资料库中上传的全部文件（PDF / Word / Markdown .md / TXT / 识图图片）及其正文切片。不传 file_id 时按科目/关键词列出文件并召回最相关的正文段落；传入 file_id 时可按 chunk_offset 顺序精读该文件正文。",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "可选检索关键词或知识点，如「麦克斯韦」「卡诺图」「大学物理」；留空则列出最近上传的文件目录。",
                    },
                    "subject_tag": {
                        "type": "string",
                        "description": "可选科目筛选，如「大学物理」「数字逻辑」「数学」。",
                    },
                    "file_id": {
                        "type": "integer",
                        "description": "可选具体文件 ID，传入后精读该文件的正文切片。",
                    },
                    "chunk_offset": {
                        "type": "integer",
                        "description": "精读指定 file_id 时的起始段落序号（从 0 开始，每次返回最多 4 段）。",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "返回文件或命中切片数量上限（1-6，默认 5）。",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_recent_wrongs",
            "description": "查询用户的错题本（含题干、答案、科目、知识点标签与错因），默认查未掌握错题，可用于整理闪卡、笔记或复盘计划。",
            "parameters": {
                "type": "object",
                "properties": {
                    "subject_tag": {
                        "type": "string",
                        "description": "可选科目筛选关键词，如「数学」「高数」「大学物理」「英语」；留空查全部科目。",
                    },
                    "include_mastered": {
                        "type": "boolean",
                        "description": "是否包含已掌握错题（默认 false 仅看未掌握）。",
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
            "description": "检索或精读用户在学习智脑中撰写的 Markdown 笔记。传 keyword 搜索目录与摘要，传 note_id 可直接精读整篇笔记正文。",
            "parameters": {
                "type": "object",
                "properties": {
                    "keyword": {
                        "type": "string",
                        "description": "可选搜索关键词；留空则返回最近更新的笔记。",
                    },
                    "note_id": {
                        "type": "integer",
                        "description": "可选具体笔记 ID，传入后返回该篇笔记的完整正文内容。",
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
            "name": "list_flashcards",
            "description": "查询用户的 SM-2 复习闪卡列表（含正面问题、背面答案、所属科目、是否到期与间隔天数），用于抽查背诵、查漏补缺或避免重复建卡。",
            "parameters": {
                "type": "object",
                "properties": {
                    "subject_tag": {
                        "type": "string",
                        "description": "可选科目筛选，如「大学物理」「英语」。",
                    },
                    "keyword": {
                        "type": "string",
                        "description": "可选关键词筛选正面或背面内容。",
                    },
                    "due_only": {
                        "type": "boolean",
                        "description": "是否仅看今日到期闪卡（默认 false 看全部）。",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "返回条数上限（1-8，默认 6）。",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_brain_diaries",
            "description": "查阅用户近期在学习智脑写下的学习日记与复盘记录（日期、心情、正文），用于了解用户近期心得、反思与状态。",
            "parameters": {
                "type": "object",
                "properties": {
                    "keyword": {
                        "type": "string",
                        "description": "可选关键词搜索日记内容。",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "返回最近日记条数（1-7，默认 5）。",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_palace_contents",
            "description": "查阅用户记忆宫殿的各个房间、家具摆件及书架中收纳的全部藏书（笔记、资料、错题）与复习次数。",
            "parameters": {
                "type": "object",
                "properties": {
                    "room_theme": {
                        "type": "string",
                        "description": "可选房间过滤（支持英文 theme 或中文名，如「星夜藏书室」「雪夜暖木屋」）；留空查全部房间。",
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
            "description": "将一篇已存在的资料、笔记或错题放入用户记忆宫殿的书架中。如果目标房间还没有书架会自动放置一座书架再放书。",
            "parameters": {
                "type": "object",
                "properties": {
                    "link_type": {
                        "type": "string",
                        "enum": ["file", "note", "wrong"],
                        "description": "放入的资源类型：file（资料库文件）、note（笔记）或 wrong（错题）。",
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
            "name": "get_file_outline",
            "description": "提取资料库中某份长文件（PDF/Word/MD/TXT）的完整章节目录与每章对应的段落范围（chunk_start ~ chunk_end）。带用户逐章复习一份长资料时，应先调用此工具看全貌，再按章节的 chunk_start 调用 search_brain_files 逐节精读。",
            "parameters": {
                "type": "object",
                "properties": {
                    "file_id": {
                        "type": "integer",
                        "description": "资料库文件 ID（可先通过 search_brain_files 获取）。",
                    },
                    "max_sections": {
                        "type": "integer",
                        "description": "拆分的章节数量上限（3-16，默认 10）。",
                    },
                },
                "required": ["file_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "manage_study_session",
            "description": "创建或更新用户的持久化带学复习进度清单（跨天、跨轮次自动保留断点）。开始带用户系统复习时调用 action='start'；每通关一节或需要标记待二刷时调用 action='advance' 推进进度与资料精读断点；全部完成或结束时调用 action='complete'。",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["start", "advance", "complete"],
                        "description": "start=新建带学计划（自动归档旧计划），advance=更新当前/指定节点状态并推进断点，complete=结束并完成计划。",
                    },
                    "title": {
                        "type": "string",
                        "description": "action='start' 时的复习计划标题，如「大学物理·电磁学冲刺」。",
                    },
                    "subject_tag": {
                        "type": "string",
                        "description": "科目名称，如「大学物理」「数字逻辑」。",
                    },
                    "source_file_id": {
                        "type": "integer",
                        "description": "可选关联资料库文件 ID；传入后若未传 steps，系统会自动按该资料全书目录生成复习清单。",
                    },
                    "steps": {
                        "type": "array",
                        "description": "可选自定义知识点清单（2-16 项），每项可为字符串或含 title/chunk_start/chunk_end 的对象。",
                        "items": {"type": "string"},
                    },
                    "step_index": {
                        "type": "integer",
                        "description": "action='advance' 时要更新的节点序号（从 0 开始，不传则默认更新当前节点）。",
                    },
                    "step_status": {
                        "type": "string",
                        "enum": ["done", "review", "in_progress", "pending"],
                        "description": "action='advance' 时写入该节点的状态（默认 done=已通关，review=卡壳需二刷）。",
                    },
                    "next_chunk_offset": {
                        "type": "integer",
                        "description": "可选：同步记录关联资料下一段精读断点序号。",
                    },
                    "note": {
                        "type": "string",
                        "description": "可选：记录本节掌握情况或易错备注（不超过 120 字）。",
                    },
                },
                "required": ["action"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "review_flashcard",
            "description": "在对话抽查闪卡后，直接代用户提交 SM-2 间隔重复评分（0-5），更新该闪卡的下次复习时间。",
            "parameters": {
                "type": "object",
                "properties": {
                    "card_id": {
                        "type": "integer",
                        "description": "闪卡 ID（来自 list_flashcards）。",
                    },
                    "quality": {
                        "type": "integer",
                        "description": "回忆质量评分（0-5 整数）：0=完全忘记，1-2=答错或严重卡壳，3=勉强想起，4=准确答出，5=秒答精通。",
                    },
                },
                "required": ["card_id", "quality"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "update_wrong_status",
            "description": "在对话抽查或讲解已有错题后，更新该错题的复习状态（reviewed=已复盘，mastered=已掌握）并可选补充错因。",
            "parameters": {
                "type": "object",
                "properties": {
                    "wrong_id": {
                        "type": "integer",
                        "description": "错题 ID（来自 list_recent_wrongs）。",
                    },
                    "review_status": {
                        "type": "string",
                        "enum": ["reviewed", "mastered"],
                        "description": "reviewed=已复盘但仍需巩固，mastered=已彻底掌握。",
                    },
                    "wrong_reason": {
                        "type": "string",
                        "description": "可选：补充或修正错因总结。",
                    },
                },
                "required": ["wrong_id", "review_status"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "record_wrong_question",
            "description": "在对话小测或抽查中发现用户答错/卡壳的新题或核心盲区时，直接收入 AI 解题室错题本供后续二刷。",
            "parameters": {
                "type": "object",
                "properties": {
                    "question_text": {
                        "type": "string",
                        "description": "错题题干或抽查问题（4-600 字）。",
                    },
                    "answer": {
                        "type": "string",
                        "description": "标准答案与核心解析（2-800 字）。",
                    },
                    "subject_tag": {
                        "type": "string",
                        "description": "所属科目，如「大学物理」「数字逻辑」。",
                    },
                    "wrong_reason": {
                        "type": "string",
                        "description": "用户的卡壳点或易错原因（可选）。",
                    },
                    "knowledge_tags": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "1-4 个知识点标签（可选）。",
                    },
                },
                "required": ["question_text", "answer"],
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
    from app.modules.brain.models import BrainDiary, BrainFile, BrainFlashcard, BrainNote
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
    seven_days_ago_utc = local_day_start_utc - timedelta(days=6)

    sessions = (
        db.session.execute(
            db.select(TimerSession)
            .where(TimerSession.user_id == user_id, TimerSession.status == TimerStatus.COMPLETED)
            .order_by(TimerSession.id.desc())
            .limit(80)
        )
        .scalars()
        .all()
    )
    today_focus_min = 0
    focus_7d_min = 0
    focus_7d_by_subj: Counter[str] = Counter()
    for s in sessions:
        ref_dt = s.end_at or s.start_at or s.created_at
        if ref_dt is not None:
            if ref_dt.tzinfo is not None:
                ref_dt = ref_dt.astimezone(timezone.utc).replace(tzinfo=None)
            mins = max(int(s.duration_sec or 0), 0) // 60
            if ref_dt >= local_day_start_utc:
                today_focus_min += mins
            if ref_dt >= seven_days_ago_utc and mins > 0:
                focus_7d_min += mins
                subj = (getattr(s, "subject_tag", "") or "未分类").strip() or "未分类"
                focus_7d_by_subj[subj] += mins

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
    total_cards = (
        db.session.execute(
            db.select(db.func.count(BrainFlashcard.id)).where(
                BrainFlashcard.user_id == user_id,
                BrainFlashcard.deleted_at.is_(None),
            )
        ).scalar()
        or 0
    )
    file_count = (
        db.session.execute(
            db.select(db.func.count(BrainFile.id)).where(
                BrainFile.user_id == user_id,
                BrainFile.deleted_at.is_(None),
            )
        ).scalar()
        or 0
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
    diary_count = (
        db.session.execute(
            db.select(db.func.count(BrainDiary.id)).where(
                BrainDiary.user_id == user_id,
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
        "focus_7d_min": focus_7d_min,
        "focus_7d_by_subject": dict(focus_7d_by_subj.most_common(6)),
        "file_count": int(file_count),
        "note_count": int(note_count),
        "diary_count": int(diary_count),
        "total_flashcards": int(total_cards),
        "due_flashcards": len(due_cards),
        "unmastered_wrongs": len(wrong_subjs),
        "wrongs_by_subject": wrong_by_subj,
        "palace_rooms": [r.theme for r in rooms],
        "palace_items": int(items_cnt),
        "palace_books": int(books_cnt),
        "preferred_focus_min": pref.get("preferred_focus_min"),
        "preference_summary": pref.get("summary") or "",
    }
    summary = (
        f"今日专注 {today_focus_min} 分钟（7天 {focus_7d_min} 分钟）· 资料 {int(file_count)} 份 · "
        f"笔记 {int(note_count)} 篇 · 到期闪卡 {len(due_cards)} 张 · 待攻错题 {len(wrong_subjs)} 道 · 宫殿藏书 {int(books_cnt)} 本"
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
    include_mastered = bool(args.get("include_mastered", False))
    limit = max(1, min(5, int(args.get("limit") or 5)))

    stmt = db.select(WrongQuestion).where(WrongQuestion.user_id == user_id)
    if not include_mastered:
        stmt = stmt.where(WrongQuestion.review_status != REVIEW_STATUS_MASTERED)
    rows = db.session.execute(stmt.order_by(WrongQuestion.id.desc()).limit(50)).scalars().all()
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
                "question_text": (w.question_text or "")[:180],
                "answer": (w.answer or "")[:180],
                "knowledge_tags": list(w.knowledge_tags or [])[:4],
                "wrong_reason": (w.wrong_reason or "")[:120],
                "review_status": w.review_status,
            }
        )
        if len(matched) >= limit:
            break

    subj_desc = f"「{subject_kw}」" if subject_kw else "全部科目"
    scope_desc = "错题" if include_mastered else "待攻错题"
    summary = f"在{subj_desc}找到 {len(matched)} 道{scope_desc}" if matched else f"{subj_desc}暂无{scope_desc}"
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


def _tool_search_brain_files(user_id: int, args: dict, *, client_tz=None) -> dict:
    del client_tz
    from app.modules.brain import rag as brain_rag
    from app.modules.brain.models import BrainChunk, BrainFile

    try:
        file_id = int(args.get("file_id") or 0)
    except (ValueError, TypeError):
        file_id = 0
    try:
        chunk_offset = max(0, int(args.get("chunk_offset") or 0))
    except (ValueError, TypeError):
        chunk_offset = 0
    query = str(args.get("query") or "").strip()[:64]
    subject_kw = str(args.get("subject_tag") or "").strip()[:24]
    limit = max(1, min(6, int(args.get("limit") or 5)))

    # 模式 A：指定 file_id 顺序精读该资料正文切片
    if file_id > 0:
        f = db.session.execute(
            db.select(BrainFile).where(
                BrainFile.user_id == user_id,
                BrainFile.id == file_id,
                BrainFile.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if f is None:
            return {
                "ok": False,
                "summary": f"未找到编号 #{file_id} 的资料文件",
                "data": {"error": "file_not_found"},
                "client_action": None,
            }
        chunks = (
            db.session.execute(
                db.select(BrainChunk)
                .where(
                    BrainChunk.user_id == user_id,
                    BrainChunk.source_type == "file",
                    BrainChunk.source_id == f.id,
                )
                .order_by(BrainChunk.seq.asc())
            )
            .scalars()
            .all()
        )
        total_chunks = len(chunks)
        page_chunks = chunks[chunk_offset : chunk_offset + 4]
        chunk_items = [
            {"seq": int(c.seq), "content": (c.content or "")[:680]}
            for c in page_chunks
        ]
        next_offset = chunk_offset + len(page_chunks) if chunk_offset + len(page_chunks) < total_chunks else None
        return {
            "ok": True,
            "summary": f"已阅读资料《{f.title}》第 {chunk_offset + 1}–{chunk_offset + len(page_chunks)}/{total_chunks} 段",
            "data": {
                "file": {
                    "id": f.id,
                    "title": f.title,
                    "subject_tag": f.subject_tag,
                    "file_type": f.file_type,
                    "parse_status": f.parse_status,
                    "summary": (f.summary or "")[:200],
                },
                "total_chunks": total_chunks,
                "chunk_offset": chunk_offset,
                "next_chunk_offset": next_offset,
                "chunks": chunk_items,
            },
            "client_action": {
                "target_module": "brain",
                "label": f"打开资料《{f.title[:10]}》",
                "payload": {"tab": "files", "file_id": f.id},
            },
        }

    # 模式 B：列目录 + 关键词 BM25+ 正文切片检索
    all_files = (
        db.session.execute(
            db.select(BrainFile)
            .where(BrainFile.user_id == user_id, BrainFile.deleted_at.is_(None))
            .order_by(BrainFile.id.desc())
            .limit(60)
        )
        .scalars()
        .all()
    )
    filtered_files = []
    for f in all_files:
        subj = (f.subject_tag or "未分类").strip()
        if subject_kw and not _subject_matches(subject_kw, subj, f.title or "", f.summary or ""):
            continue
        filtered_files.append(f)

    if not filtered_files:
        scope = f"「{subject_kw}」" if subject_kw else "资料库"
        return {
            "ok": True,
            "summary": f"{scope}暂无已上传资料",
            "data": {"files": [], "matched_chunks": [], "count": 0},
            "client_action": None,
        }

    file_by_id = {f.id: f for f in filtered_files}
    file_ids = list(file_by_id.keys())
    chunk_rows = (
        db.session.execute(
            db.select(BrainChunk)
            .where(
                BrainChunk.user_id == user_id,
                BrainChunk.source_type == "file",
                BrainChunk.source_id.in_(file_ids),
            )
            .order_by(BrainChunk.source_id.desc(), BrainChunk.seq.asc())
            .limit(240)
        )
        .scalars()
        .all()
    )
    chunk_counts: Counter[int] = Counter(int(c.source_id) for c in chunk_rows)

    matched_chunks: list[dict] = []
    if query:
        candidates = [
            {
                "source_type": "file",
                "source_id": int(c.source_id),
                "seq": int(c.seq),
                "title": file_by_id[int(c.source_id)].title,
                "subject_tag": file_by_id[int(c.source_id)].subject_tag,
                "content": c.content or "",
            }
            for c in chunk_rows
            if int(c.source_id) in file_by_id
        ]
        ranked = brain_rag.bm25_rank(query, candidates, top_k=min(4, limit))
        for hit in ranked:
            matched_chunks.append(
                {
                    "file_id": hit["source_id"],
                    "title": hit["title"],
                    "subject_tag": hit.get("subject_tag") or "未分类",
                    "seq": hit["seq"],
                    "content": (hit.get("content") or "")[:520],
                }
            )
        # 若文件名/摘要命中但正文未命中，也补入对应文件首段方便直接回答
        if not matched_chunks:
            q_low = query.lower()
            title_hits = [
                f for f in filtered_files
                if q_low in (f.title or "").lower() or q_low in (f.summary or "").lower() or q_low in (f.subject_tag or "").lower()
            ]
            for tf in title_hits[:3]:
                first_chunk = next((c for c in chunk_rows if int(c.source_id) == tf.id), None)
                if first_chunk:
                    matched_chunks.append(
                        {
                            "file_id": tf.id,
                            "title": tf.title,
                            "subject_tag": tf.subject_tag,
                            "seq": int(first_chunk.seq),
                            "content": (first_chunk.content or "")[:520],
                        }
                    )
    else:
        # 未传关键词时（例如“看看我上传的资料”），附带最新 2 份文件的开头预览便于直接概括
        for f in filtered_files[:2]:
            first_chunk = next((c for c in chunk_rows if int(c.source_id) == f.id), None)
            if first_chunk:
                matched_chunks.append(
                    {
                        "file_id": f.id,
                        "title": f.title,
                        "subject_tag": f.subject_tag,
                        "seq": int(first_chunk.seq),
                        "content": (first_chunk.content or "")[:400],
                    }
                )

    file_list = [
        {
            "id": f.id,
            "title": f.title,
            "subject_tag": f.subject_tag,
            "file_type": f.file_type,
            "parse_status": f.parse_status,
            "summary": (f.summary or "")[:140],
            "chunk_count": int(chunk_counts.get(f.id, 0)),
        }
        for f in filtered_files[:limit]
    ]
    top_file = (
        file_by_id.get(matched_chunks[0]["file_id"]) if matched_chunks else filtered_files[0]
    )
    summary = (
        f"检索到 {len(file_list)} 份资料，命中 {len(matched_chunks)} 段正文"
        if query
        else f"查阅到 {len(file_list)} 份已上传资料"
    )
    action = (
        {
            "target_module": "brain",
            "label": f"打开资料《{top_file.title[:10]}》",
            "payload": {"tab": "files", "file_id": top_file.id},
        }
        if top_file is not None
        else None
    )
    return {
        "ok": True,
        "summary": summary,
        "data": {"files": file_list, "matched_chunks": matched_chunks, "count": len(file_list)},
        "client_action": action,
    }


def _tool_list_brain_notes(user_id: int, args: dict, *, client_tz=None) -> dict:
    del client_tz
    from app.modules.brain.models import BrainNote

    try:
        note_id = int(args.get("note_id") or 0)
    except (ValueError, TypeError):
        note_id = 0
    if note_id > 0:
        n = db.session.execute(
            db.select(BrainNote).where(
                BrainNote.user_id == user_id,
                BrainNote.id == note_id,
                BrainNote.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if n is None:
            return {
                "ok": False,
                "summary": f"未找到编号 #{note_id} 的笔记",
                "data": {"error": "note_not_found"},
                "client_action": None,
            }
        return {
            "ok": True,
            "summary": f"已精读笔记《{n.title}》",
            "data": {
                "id": n.id,
                "title": n.title,
                "tags": list(n.tags or [])[:6],
                "content_md": (n.content_md or "")[:2400],
            },
            "client_action": {
                "target_module": "brain",
                "label": f"打开笔记《{n.title[:10]}》",
                "payload": {"tab": "notes", "note_id": n.id},
            },
        }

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
            hay = f"{n.title} {' '.join(n.tags or [])} {n.content_md or ''}".lower()
            if kw_low not in hay:
                continue
        matched.append(
            {
                "id": n.id,
                "title": n.title,
                "tags": list(n.tags or [])[:5],
                "excerpt": (n.content_md or "").strip()[:260],
            }
        )
        if len(matched) >= limit:
            break

    summary = f"检索到 {len(matched)} 篇相关笔记" if matched else "暂未检索到匹配笔记"
    return {"ok": True, "summary": summary, "data": {"items": matched, "count": len(matched)}, "client_action": None}


def _tool_list_flashcards(user_id: int, args: dict, *, client_tz=None) -> dict:
    del client_tz
    from app.modules.brain.models import BrainFlashcard

    now_utc = datetime.now(timezone.utc).replace(tzinfo=None)
    subject_kw = str(args.get("subject_tag") or "").strip()[:24]
    keyword = str(args.get("keyword") or "").strip().lower()[:32]
    due_only = bool(args.get("due_only", False))
    limit = max(1, min(8, int(args.get("limit") or 6)))

    stmt = db.select(BrainFlashcard).where(
        BrainFlashcard.user_id == user_id,
        BrainFlashcard.deleted_at.is_(None),
    )
    if due_only:
        stmt = stmt.where(BrainFlashcard.due_at <= now_utc)
    rows = db.session.execute(stmt.order_by(BrainFlashcard.due_at.asc(), BrainFlashcard.id.desc()).limit(60)).scalars().all()

    matched = []
    for c in rows:
        subj = (c.subject_tag or "未分类").strip()
        if subject_kw and not _subject_matches(subject_kw, subj, c.front or "", c.back or ""):
            continue
        if keyword and keyword not in f"{c.front or ''} {c.back or ''} {subj}".lower():
            continue
        matched.append(
            {
                "id": c.id,
                "subject_tag": subj,
                "front": (c.front or "")[:160],
                "back": (c.back or "")[:200],
                "is_due": bool(c.due_at and c.due_at <= now_utc),
                "interval_days": int(c.interval_days or 0),
                "repetitions": int(c.repetitions or 0),
            }
        )
        if len(matched) >= limit:
            break

    summary = f"查阅到 {len(matched)} 张{'到期' if due_only else ''}闪卡" if matched else "暂未找到匹配的闪卡"
    action = (
        {
            "target_module": "brain",
            "label": "去智脑刷闪卡",
            "payload": {"tab": "flashcards", "due_only": due_only},
        }
        if matched
        else None
    )
    return {"ok": True, "summary": summary, "data": {"items": matched, "count": len(matched)}, "client_action": action}


def _tool_list_brain_diaries(user_id: int, args: dict, *, client_tz=None) -> dict:
    del client_tz
    from app.modules.brain.models import BrainDiary

    keyword = str(args.get("keyword") or "").strip().lower()[:32]
    limit = max(1, min(7, int(args.get("limit") or 5)))

    rows = (
        db.session.execute(
            db.select(BrainDiary)
            .where(BrainDiary.user_id == user_id)
            .order_by(BrainDiary.entry_date.desc(), BrainDiary.id.desc())
            .limit(30)
        )
        .scalars()
        .all()
    )
    matched = []
    for d in rows:
        if keyword and keyword not in f"{d.mood or ''} {d.content or ''}".lower():
            continue
        matched.append(
            {
                "id": d.id,
                "entry_date": d.entry_date.isoformat() if d.entry_date else "",
                "mood": d.mood or "",
                "content": (d.content or "")[:360],
            }
        )
        if len(matched) >= limit:
            break

    summary = f"查阅到 {len(matched)} 篇学习日记" if matched else "暂无学习日记记录"
    action = (
        {
            "target_module": "brain",
            "label": "打开学习日记",
            "payload": {"tab": "diaries"},
        }
        if matched
        else None
    )
    return {"ok": True, "summary": summary, "data": {"items": matched, "count": len(matched)}, "client_action": action}


def _tool_list_palace_contents(user_id: int, args: dict, *, client_tz=None) -> dict:
    del client_tz
    from app.modules.palace.models import PalaceItem, PalaceRoom, PalaceShelfBook

    req_theme = _resolve_room_theme(args.get("room_theme"))
    room_stmt = db.select(PalaceRoom).where(PalaceRoom.user_id == user_id)
    if req_theme:
        room_stmt = room_stmt.where(PalaceRoom.theme == req_theme)
    rooms = db.session.execute(room_stmt.order_by(PalaceRoom.id.asc())).scalars().all()
    if not rooms:
        return {
            "ok": True,
            "summary": "记忆宫殿尚未布置房间",
            "data": {"rooms": [], "total_books": 0},
            "client_action": None,
        }

    room_ids = [r.id for r in rooms]
    items = (
        db.session.execute(
            db.select(PalaceItem)
            .where(PalaceItem.user_id == user_id, PalaceItem.room_id.in_(room_ids))
            .order_by(PalaceItem.id.asc())
        )
        .scalars()
        .all()
    )
    books = (
        db.session.execute(
            db.select(PalaceShelfBook)
            .where(PalaceShelfBook.user_id == user_id)
            .order_by(PalaceShelfBook.slot_index.asc(), PalaceShelfBook.id.asc())
        )
        .scalars()
        .all()
    )
    books_by_item: dict[int, list[dict]] = {}
    for b in books:
        books_by_item.setdefault(int(b.item_id), []).append(
            {
                "link_type": b.link_type,
                "link_id": int(b.link_id),
                "title": (b.title or "")[:80],
            }
        )
    items_by_room: dict[int, list[dict]] = {}
    total_books = 0
    for it in items:
        it_books = books_by_item.get(int(it.id), [])
        total_books += len(it_books)
        items_by_room.setdefault(int(it.room_id), []).append(
            {
                "id": int(it.id),
                "item_type": it.item_type,
                "name": it.name or it.item_type,
                "review_count": int(it.review_count or 0),
                "books": it_books[:12],
            }
        )

    room_payload = [
        {
            "theme": r.theme,
            "name": r.display_name,
            "is_active": bool(r.is_active),
            "items": items_by_room.get(int(r.id), [])[:12],
        }
        for r in rooms
    ]
    summary = f"查阅了 {len(room_payload)} 间记忆宫殿书房，共收录 {total_books} 本藏书"
    return {
        "ok": True,
        "summary": summary,
        "data": {"rooms": room_payload, "total_books": total_books},
        "client_action": {
            "target_module": "palace",
            "label": "前往记忆宫殿",
            "payload": {"room_theme": room_payload[0]["theme"]},
        },
    }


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
    if link_type not in ("file", "note", "wrong"):
        return {"ok": False, "summary": "仅支持将资料(file)、笔记(note)或错题(wrong)收入宫殿", "data": {"error": "invalid link_type"}, "client_action": None}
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


def _tool_get_file_outline(user_id: int, args: dict, *, client_tz=None, avatar_id=None) -> dict:
    del client_tz, avatar_id
    from app.modules.brain.models import BrainChunk, BrainFile
    from app.modules.twin import tutor as tutor_engine

    try:
        file_id = int(args.get("file_id") or 0)
    except (ValueError, TypeError):
        file_id = 0
    if file_id < 1:
        return {
            "ok": False,
            "summary": "缺少有效的 file_id，请先调用 search_brain_files 查看文件编号",
            "data": {"error": "invalid_file_id"},
            "client_action": None,
        }

    try:
        max_sections = max(3, min(16, int(args.get("max_sections") or 10)))
    except (ValueError, TypeError):
        max_sections = 10

    f = db.session.execute(
        db.select(BrainFile).where(
            BrainFile.user_id == user_id,
            BrainFile.id == file_id,
            BrainFile.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if f is None:
        return {
            "ok": False,
            "summary": f"未找到编号 #{file_id} 的资料文件",
            "data": {"error": "file_not_found"},
            "client_action": None,
        }

    chunks = (
        db.session.execute(
            db.select(BrainChunk)
            .where(
                BrainChunk.user_id == user_id,
                BrainChunk.source_type == "file",
                BrainChunk.source_id == f.id,
            )
            .order_by(BrainChunk.seq.asc())
        )
        .scalars()
        .all()
    )
    if not chunks:
        return {
            "ok": True,
            "summary": f"资料《{f.title}》暂无可拆分正文切片（状态：{f.parse_status}）",
            "data": {
                "file": {"id": f.id, "title": f.title, "subject_tag": f.subject_tag, "parse_status": f.parse_status},
                "total_chunks": 0,
                "sections": [],
            },
            "client_action": {
                "target_module": "brain",
                "label": f"打开资料《{f.title[:10]}》",
                "payload": {"tab": "files", "file_id": f.id},
            },
        }

    sections = tutor_engine.extract_file_outline(
        [{"seq": int(c.seq), "content": c.content or ""} for c in chunks],
        max_sections=max_sections,
    )
    return {
        "ok": True,
        "summary": f"已为《{f.title}》拆出 {len(sections)} 个复习章节（共 {len(chunks)} 段正文）",
        "data": {
            "file": {"id": f.id, "title": f.title, "subject_tag": f.subject_tag},
            "total_chunks": len(chunks),
            "sections": sections,
        },
        "client_action": {
            "target_module": "brain",
            "label": f"打开资料《{f.title[:10]}》",
            "payload": {"tab": "files", "file_id": f.id},
        },
    }


def _tool_manage_study_session(user_id: int, args: dict, *, client_tz=None, avatar_id=None) -> dict:
    del client_tz
    from app.modules.twin import repository as twin_repo
    from app.modules.twin import service as twin_service

    action = str(args.get("action") or "").strip().lower()
    if action not in ("start", "advance", "complete"):
        return {
            "ok": False,
            "summary": "manage_study_session 的 action 必须为 start / advance / complete",
            "data": {"error": "invalid_action"},
            "client_action": None,
        }

    if action == "start":
        raw_fid = args.get("source_file_id")
        source_file_id = None
        if raw_fid is not None:
            try:
                fid = int(raw_fid)
                if fid > 0:
                    source_file_id = fid
            except (ValueError, TypeError):
                source_file_id = None
        payload = {
            "title": str(args.get("title") or "").strip()[:120] or None,
            "subject_tag": str(args.get("subject_tag") or "").strip()[:32] or None,
            "avatar_id": avatar_id or None,
            "source_file_id": source_file_id,
            "steps": args.get("steps") if isinstance(args.get("steps"), list) else None,
        }
        sess = twin_service.create_study_session(user_id, payload)
        total = sess.get("total_steps", 0)
        cur = sess.get("current_step") or {}
        cur_hint = f"，当前第 1 节「{cur.get('title')}」" if cur.get("title") else ""
        return {
            "ok": True,
            "summary": f"已建立带学计划「{sess['title']}」（共 {total} 节{cur_hint}）",
            "data": {"session": sess},
            "client_action": None,
        }

    active = twin_repo.get_active_study_session(user_id)
    if active is None:
        return {
            "ok": False,
            "summary": "当前还没有进行中的复习计划，请先调用 manage_study_session(action='start') 建立清单",
            "data": {"error": "no_active_session"},
            "client_action": None,
        }

    if action == "complete":
        sess = twin_service.update_study_session(user_id, active.id, {"status": "completed"})
        return {
            "ok": True,
            "summary": f"已圆满完成带学计划「{sess['title']}」（{sess['done_steps']}/{sess['total_steps']} 节）",
            "data": {"session": sess},
            "client_action": None,
        }

    # action == "advance"
    raw_idx = args.get("step_index")
    step_index = active.current_step_index
    if raw_idx is not None:
        try:
            step_index = max(0, int(raw_idx))
        except (ValueError, TypeError):
            step_index = active.current_step_index

    step_status = str(args.get("step_status") or "done").strip().lower()
    if step_status not in ("done", "review", "in_progress", "pending"):
        step_status = "done"

    update_payload: dict = {
        "step_index": step_index,
        "step_status": step_status,
    }
    if args.get("next_chunk_offset") is not None:
        try:
            update_payload["next_chunk_offset"] = max(0, int(args["next_chunk_offset"]))
        except (ValueError, TypeError):
            pass
    if args.get("note"):
        update_payload["step_note"] = str(args.get("note") or "").strip()[:160]

    sess = twin_service.update_study_session(user_id, active.id, update_payload)
    status_cn = {"done": "已通关", "review": "记为待二刷", "in_progress": "学习中", "pending": "待学"}.get(step_status, "已更新")
    next_cur = sess.get("current_step") or {}
    if sess.get("status") == "completed":
        summary = f"「{sess['title']}」全部 {sess['total_steps']} 节已通关完成！"
    elif next_cur.get("title"):
        summary = f"进度已更新（{sess['done_steps']}/{sess['total_steps']}，该节{status_cn}），下一节：「{next_cur['title']}」"
    else:
        summary = f"带学进度已更新（{sess['done_steps']}/{sess['total_steps']}，该节{status_cn}）"
    return {
        "ok": True,
        "summary": summary,
        "data": {"session": sess},
        "client_action": None,
    }


def _tool_review_flashcard(user_id: int, args: dict, *, client_tz=None, avatar_id=None) -> dict:
    del client_tz, avatar_id
    from app.modules.brain import service as brain_service

    raw_card_id = args.get("card_id")
    raw_quality = args.get("quality")
    if isinstance(raw_card_id, bool) or isinstance(raw_quality, bool):
        return {
            "ok": False,
            "summary": "闪卡编号或评分参数格式无效",
            "data": {"error": "invalid_params"},
            "client_action": None,
        }
    try:
        card_id = int(raw_card_id)
        quality = int(raw_quality)
    except (ValueError, TypeError):
        return {
            "ok": False,
            "summary": "需要有效的整数 card_id 与 quality（0-5）",
            "data": {"error": "invalid_params"},
            "client_action": None,
        }
    if card_id < 1 or not (0 <= quality <= 5):
        return {
            "ok": False,
            "summary": "quality 必须为 0 到 5 之间的整数",
            "data": {"error": "invalid_quality"},
            "client_action": None,
        }

    reviewed = brain_service.review_flashcard(user_id, card_id, {"quality": quality})
    interval_days = int(reviewed.get("interval_days") or 1)
    front_preview = str(reviewed.get("front") or "")[:24]
    return {
        "ok": True,
        "summary": f"闪卡「{front_preview}」已按 {quality}/5 分登记 SM-2，下次复习间隔 {interval_days} 天",
        "data": {
            "card_id": card_id,
            "quality": quality,
            "interval_days": interval_days,
            "repetitions": reviewed.get("repetitions"),
            "due_at": reviewed.get("due_at"),
        },
        "client_action": {
            "target_module": "brain",
            "label": "去闪卡库查看",
            "payload": {"tab": "flashcards"},
        },
    }


def _tool_update_wrong_status(user_id: int, args: dict, *, client_tz=None, avatar_id=None) -> dict:
    del client_tz, avatar_id
    from app.modules.solve import service as solve_service

    raw_wid = args.get("wrong_id")
    if isinstance(raw_wid, bool):
        raw_wid = 0
    try:
        wrong_id = int(raw_wid or 0)
    except (ValueError, TypeError):
        wrong_id = 0
    review_status = str(args.get("review_status") or "").strip().lower()
    if wrong_id < 1 or review_status not in ("reviewed", "mastered"):
        return {
            "ok": False,
            "summary": "需要有效的 wrong_id 与 review_status（reviewed 或 mastered）",
            "data": {"error": "invalid_params"},
            "client_action": None,
        }

    payload: dict = {"review_status": review_status}
    if isinstance(args.get("wrong_reason"), str) and args["wrong_reason"].strip():
        payload["wrong_reason"] = args["wrong_reason"].strip()[:500]

    updated = solve_service.update_wrong(user_id, wrong_id, payload)
    label_cn = "已掌握" if review_status == "mastered" else "已复盘"
    return {
        "ok": True,
        "summary": f"错题 #{wrong_id} 已标记为「{label_cn}」",
        "data": {
            "wrong_id": wrong_id,
            "review_status": updated.get("review_status"),
            "subject_tag": updated.get("subject_tag"),
        },
        "client_action": {
            "target_module": "solve",
            "label": "查看错题本",
            "payload": {"tab": "wrongs", "subject_tag": updated.get("subject_tag") or ""},
        },
    }


def _tool_record_wrong_question(user_id: int, args: dict, *, client_tz=None, avatar_id=None) -> dict:
    del client_tz, avatar_id
    from app.common.subjects import normalize_subject_tag
    from app.modules.solve import repository as solve_repo
    from app.modules.solve.models import REVIEW_STATUS_NEW
    from app.modules.solve.service import question_hash

    question_text = str(args.get("question_text") or "").strip()[:1200]
    answer = str(args.get("answer") or "").strip()[:1500]
    if len(question_text) < 4 or len(answer) < 1:
        return {
            "ok": False,
            "summary": "记入错题本需要完整的题目内容（question_text）和标准答案（answer）",
            "data": {"error": "invalid_wrong_question"},
            "client_action": None,
        }

    subject_tag = normalize_subject_tag(str(args.get("subject_tag") or "").strip() or None)
    wrong_reason = str(args.get("wrong_reason") or "").strip()[:500]
    raw_tags = args.get("knowledge_tags")
    knowledge_tags = (
        [str(t).strip()[:24] for t in raw_tags if isinstance(t, str) and t.strip()][:4]
        if isinstance(raw_tags, list)
        else []
    )

    q_hash = question_hash(question_text)
    existing = solve_repo.get_wrong_by_hash(user_id, q_hash)
    if existing is not None:
        if wrong_reason and wrong_reason != (existing.wrong_reason or ""):
            existing.wrong_reason = wrong_reason
            db.session.commit()
        return {
            "ok": True,
            "summary": f"该题已在「{existing.subject_tag}」错题本中（#{existing.id}）",
            "data": {"wrong_id": existing.id, "duplicate": True, "subject_tag": existing.subject_tag},
            "client_action": {
                "target_module": "solve",
                "label": f"查看{existing.subject_tag}错题本",
                "payload": {"tab": "wrongs", "subject_tag": existing.subject_tag},
            },
        }

    rec = solve_repo.create_wrong_question(
        user_id,
        {
            "session_id": None,
            "question_text": question_text,
            "question_hash": q_hash,
            "subject_tag": subject_tag,
            "answer": answer,
            "knowledge_tags": knowledge_tags,
            "wrong_reason": wrong_reason,
            "review_status": REVIEW_STATUS_NEW,
        },
    )
    db.session.commit()
    return {
        "ok": True,
        "summary": f"已将这道「{subject_tag}」盲区题收入错题本（#{rec.id}）",
        "data": {
            "wrong_id": rec.id,
            "duplicate": False,
            "subject_tag": subject_tag,
            "question_preview": question_text[:60],
        },
        "client_action": {
            "target_module": "solve",
            "label": f"去错题本查看（{subject_tag}）",
            "payload": {"tab": "wrongs", "subject_tag": subject_tag},
        },
    }


_TOOL_HANDLERS = {
    "get_study_overview": _tool_get_study_overview,
    "search_brain_files": _tool_search_brain_files,
    "get_file_outline": _tool_get_file_outline,
    "list_brain_notes": _tool_list_brain_notes,
    "list_flashcards": _tool_list_flashcards,
    "list_brain_diaries": _tool_list_brain_diaries,
    "list_recent_wrongs": _tool_list_recent_wrongs,
    "list_palace_contents": _tool_list_palace_contents,
    "manage_study_session": _tool_manage_study_session,
    "review_flashcard": _tool_review_flashcard,
    "update_wrong_status": _tool_update_wrong_status,
    "record_wrong_question": _tool_record_wrong_question,
    "create_flashcards": _tool_create_flashcards,
    "create_study_note": _tool_create_study_note,
    "shelve_to_palace": _tool_shelve_to_palace,
    "start_focus_timer": _tool_start_focus_timer,
}


def execute_agent_tool(user_id: int, name: str, raw_arguments, *, client_tz=None, avatar_id=None) -> dict:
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
        if tool_name in (
            "get_file_outline",
            "manage_study_session",
            "review_flashcard",
            "update_wrong_status",
            "record_wrong_question",
        ):
            return handler(user_id, args, client_tz=client_tz, avatar_id=avatar_id)
        return handler(user_id, args, client_tz=client_tz)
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
        return json.dumps(
            {
                "ok": payload["ok"],
                "summary": payload["summary"],
                "truncated": True,
                "excerpt": raw[: MAX_TOOL_RESULT_CHARS - 120] + "…",
            },
            ensure_ascii=False,
        )
    return raw
