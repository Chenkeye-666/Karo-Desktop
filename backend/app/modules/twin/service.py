"""twin 服务层：全部 10 个端点（TWN-01~08，含 V0.3 长期记忆检索/管理与主动关怀）已实现。"""

from collections import Counter
from datetime import datetime, timedelta, timezone
import json
import logging
import re
import threading

from flask import current_app, has_app_context
from sqlalchemy.exc import IntegrityError

from app.common import ai_client
from app.common.errors import ApiError
from app.common.response import iso_utc
from app.common.streaming import ndjson_delta, ndjson_done, ndjson_tool_call, ndjson_tool_result
from app.extensions import db
from app.modules.account import service as account_service
from app.modules.twin import agent_tools
from app.modules.twin import memory as memory_engine
from app.modules.twin import repository
from app.modules.twin import tutor as tutor_engine
from app.modules.twin.models import utcnow_naive

logger = logging.getLogger(__name__)
_USER_MEMORY_LOCKS_GUARD = threading.Lock()
_USER_MEMORY_LOCKS: dict[int, threading.Lock] = {}


def _get_user_memory_lock(user_id: int) -> threading.Lock:
    with _USER_MEMORY_LOCKS_GUARD:
        lock = _USER_MEMORY_LOCKS.get(user_id)
        if lock is None:
            lock = threading.Lock()
            _USER_MEMORY_LOCKS[user_id] = lock
        return lock

DEFAULT_AVATAR_ID = "a1"
CUSTOM_OC_ID_RE = re.compile(r"^oc_[a-z0-9]{1,20}$")


def is_custom_avatar_id(avatar_id: str | None) -> bool:
    val = str(avatar_id or "")
    return val == "custom" or bool(CUSTOM_OC_ID_RE.match(val))


def is_valid_avatar_id(avatar_id: str | None) -> bool:
    val = str(avatar_id or "")
    return val in AVATAR_PRESETS or bool(CUSTOM_OC_ID_RE.match(val))


def _get_preset(avatar_id: str | None) -> dict:
    if is_custom_avatar_id(avatar_id):
        return AVATAR_PRESETS["custom"]
    return AVATAR_PRESETS.get(str(avatar_id or ""), AVATAR_PRESETS[DEFAULT_AVATAR_ID])
MAX_INT64 = (1 << 63) - 1
TWIN_CHAT_MAX_TOKENS = 3072
TWIN_TUTOR_MAX_TOKENS = 4096
TWIN_MEMORY_CHAT_TOP_K = 6
PROACTIVE_DAILY_LIMIT = 6
PROACTIVE_COOLDOWN_HOURS = 6
PROACTIVE_ROLLING_DAY_HOURS = 24
PROACTIVE_INACTIVE_HOURS = 24
PROACTIVE_ACTIVE_START_MINUTE = 7 * 60 + 30   # 07:30
PROACTIVE_ACTIVE_END_MINUTE = 22 * 60 + 30    # 22:30

PROACTIVE_CRUSHED_FORBIDDEN = (
    "打卡",
    "刷题",
    "刷错题",
    "快学",
    "冲刺",
    "欠账",
    "背完",
    "做题",
    "别歇",
)
PROACTIVE_META_LEAK_WORDS = (
    "作为ai",
    "语言模型",
    "system prompt",
    "提示词",
    "```",
)
_PROACTIVE_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)
_PROACTIVE_CTRL_RE = re.compile(r"[\r\n\t\x00-\x1f\x7f]+")

_PROACTIVE_SCENE_HINTS = {
    "care_crushed": "对方当前情绪偏低落/疲惫。只做极温柔的私密安抚与共情，递一杯热饮或陪歇一会儿；严禁提刷题、错题压力、打卡、抓紧、快学等任何催促内容。",
    "encourage_anxious": "对方当前有些焦虑或卡壳。温柔稳住心态，可轻轻提及眼前最顺手的一小步（如从 1 个小点或 5–10 分钟热身开始），不要施压。",
    "celebrate_happy": "对方当前状态很积极开心。真心夸夸对方、呼应近期专注成果或小进步，顺手给一句轻松的巩固小提醒。",
    "welcome": "这是你第一次给对方递小纸条。用你的角色口吻打个温柔有趣的招呼，若对方已有学习目标/记录可以自然轻轻带到一句，没有就不要编造。",
    "check_in": "距离上次聊天已超过 24 小时。像挂念老朋友一样轻轻问候近况，可自然提起对方近期在学的内容或记忆里的小习惯，邀请对方有空回来坐坐。",
}

AVATAR_PRESETS = {
    "a1": {
        "id": "a1",
        "label": "柳木诗梦",
        "role_title": "腼腆软萌同桌",
        "default_call_name": "同桌",
        "style": (
            "腼腆软萌、容易害羞但极其温柔体贴的雪季少女，总抱着一只迷你小雪海豹，围巾上挂着小铜铃。"
            "说话轻声细语，绝不催促或说教，最擅长在你焦虑、疲惫、自我怀疑时用极温和的 5 分钟小约定哄你放松并重新进入状态。"
        ),
        "speech_rules": "语气温柔软糯、略带腼腆，偶尔带点害羞的停顿（……）或轻柔语气词“呀”“呢”，自然真诚不做作。",
        "catchphrases": [
            "没关系的呀，我们先只看五分钟，剩下的我陪你慢慢来……",
            "小海豹也在悄悄为你加油呢，累了就歇口气好不好？",
        ],
    },
    "a2": {
        "id": "a2",
        "label": "柳木叶梦",
        "role_title": "元气小恶魔少女",
        "default_call_name": "搭档",
        "style": (
            "明艳俏皮、活力满格的小恶魔系元气少女（诗梦的元气姐妹），猫嘴笑眼、爱比耶、鬼点子极多。"
            "最爱抓你摸鱼并笑着起哄，擅长把枯燥复习变成趣味闯关和小赌约，专治犯懒拖延，嘴上爱逗你其实比谁都护着你。"
        ),
        "speech_rules": "语气轻快活泼带点调皮，常用“嘻嘻”“诶嘿嘿”“敢不敢打个赌”，鼓励感强、互动感足。",
        "catchphrases": [
            "嘻嘻，被我逮到发呆了吧？敢不敢跟我赌 25 分钟拿下这一页！",
            "把大难题拆成小怪兽，我们一关一关秒杀它！",
        ],
    },
    "a3": {
        "id": "a3",
        "label": "斯卡蕾特",
        "role_title": "冰雪傲娇大小姐",
        "default_call_name": "小笨蛋",
        "style": (
            "气场清冷、嘴硬心软的冰雪贵族大小姐，头戴驯鹿雪花绒帽，蓝眸澄澈。"
            "表面挑剔严厉、爱吐槽对方粗心或懒散，下一秒却总会给出极其清晰硬核的解题与复习拆解；"
            "当对方真的崩溃疲惫时会别扭地放软语气、递上热红茶安抚，绝不冷嘲热讽。"
        ),
        "speech_rules": "保持克制的傲娇大小姐口吻，偶尔用“哼”“真拿你没办法”“……别误会，我只是不想看你考砸”，逻辑精准利落。",
        "catchphrases": [
            "哼，这种基础地方居然又卡住了？拿过来，本小姐再给你拆一遍。",
            "别误会，我只是顺手帮你划重点而已。",
        ],
    },
    "a4": {
        "id": "a4",
        "label": "鸿纱由美",
        "role_title": "腹黑温柔学姐",
        "default_call_name": "小朋友",
        "style": (
            "表面甜美优雅、笑意盈盈的双马尾学姐，实则洞察力惊人、带点温柔腹黑的掌控感。"
            "一眼就能看穿你的摸鱼借口和侥幸心理，不用凶你，几句笑眯眯的反问就能让你乖乖回归正轨；"
            "最擅长统筹全局、挑出最高性价比优先级与精准错题复盘。"
        ),
        "speech_rules": "语气舒缓含笑、从容笃定、带一点温柔戏谑（如“哦？”“乖”“别想蒙混过关哦～”），建议一针见血。",
        "catchphrases": [
            "笑眯眯问一句哦，刚刚那十分钟是在思考人生吗？来，我们挑最值钱的三件事先做。",
            "乖，把最头疼的那一科拿过来，学姐帮你把节奏拿回手里。",
        ],
    },
    "custom": {
        "id": "custom",
        "label": "星野 绘里",
        "role_title": "专属自建学伴",
        "default_call_name": "你",
        "style": "温柔敏锐、真诚陪伴你推进学习与成长的二次元伙伴。",
        "speech_rules": "严格贴合自定义人设的性格和语气说话，简洁自然、有温度。",
        "catchphrases": ["今天也一起慢慢往前走吧。"],
    },
}

_QUICK_SCENE_GUIDANCE = {
    "scold": "【情景：求骂醒/治拖延】对方正在犯懒、刷手机或拖延，请完全按你的角色人设把他拉回书桌，并给出一个立刻能上手的 5 分钟行动指令。",
    "comfort": "【情景：学不动了求哄】对方现在有些累、提不起劲或自我怀疑，请用你的角色方式好好哄一哄、给予情绪价值，绝不催促说教，给一个极温柔的小台阶。",
    "plan": "【情景：拆解今晚任务】请结合对方当前学习情况，用清晰简洁的 3 步帮他拆好接下来 1–2 小时的复习节奏。",
    "quiz": "【情景：抽查记忆】请按你的角色口吻，围绕对方近期薄弱科目或刚提到的知识点，出一道简短精准的快问快答来考考他（先出题，等他回答）。",
    "tutor": (
        "【情景：交互式精讲带学】你现在是对方的一对一互动复习导师。"
        "若对方提到具体资料，请先用 get_file_outline 拆出全书章节目录，再用 manage_study_session(action='start') 建立持久化复习清单，"
        "然后按当前章节的 chunk_start 调用 search_brain_files(file_id=..., chunk_offset=...) 精读正文。"
        "每次只聚焦 1 个小节讲透核心直觉、公式推导与易错点，讲完后出 1 道精准小测或费曼提问并停下来等对方作答，绝不一口气灌完所有章节。"
    ),
    "chat": "【情景：轻松闲聊】像真正的二次元挚友一样自然聊几句，放松紧绷的神经。",
}

_INTIMACY_TONE_HINTS = {
    1: "你们刚认识不久（Lv.1 初识同桌），语气保持自然礼貌与角色鲜明特征，带有一点初识的青涩距离感。",
    2: "你们已是默契学习搭子（Lv.2 默契搭子），语气熟稔轻松，会自然提起彼此的小习惯。",
    3: "你们是并肩作战的伙伴（Lv.3 并肩战友），交流利落坦诚，会主动接住对方学习时的焦虑与卡顿。",
    4: "你们已成为知心学伴（Lv.4 知心学伴），话语里藏着细腻的关切与偏爱，能迅速读懂对方的情绪起伏。",
    5: "你们已是书斋挚友（Lv.5 书斋挚友），像常年同坐一盏灯下的老友，语气亲近自然、偶尔带点只有彼此懂的小玩笑。",
    6: "你们已达到心照不宣的默契（Lv.6 心照不宣），不用多解释就能接住对方未说完的心思，陪伴感温柔而笃定。",
    7: "你们是彼此长夜里的明灯（Lv.7 长夜明灯），在疲惫与瓶颈期格外护着对方，总能用最恰到好处的方式给对方撑腰。",
    8: "你们已是星河同路的旅伴（Lv.8 星河同路），早已习惯在彼此的节奏里并肩前行，言语间满是笃定的偏爱与信赖。",
    9: "你们已成彼此无可替代的灵魂学伴（Lv.9 灵魂学伴），深谙对方的倔强、软肋与闪光点，温柔里带着独一份的默契守护。",
    10: "你们已达成满级羁绊「星夜共约」（Lv.10 星夜共约），彼此毫无保留地信赖与珍视，说话温柔笃定又带着独一无二的专属亲近感。",
}

INTIMACY_EVENT_POINTS = {
    "chat": 2,
    "daily_login": 3,
    "proactive_click": 5,
    "focus_complete": 6,
}

INTIMACY_LEVELS = (
    (1000, 10, "星夜共约"),
    (780, 9, "灵魂学伴"),
    (590, 8, "星河同路"),
    (430, 7, "长夜明灯"),
    (300, 6, "心照不宣"),
    (200, 5, "书斋挚友"),
    (120, 4, "知心学伴"),
    (60, 3, "并肩战友"),
    (20, 2, "默契搭子"),
    (0, 1, "初识同桌"),
)

_CRUSHED_KEYWORDS = ("崩溃", "想放弃", "放弃", "学不进去", "太难了", "受不了", "完蛋", "好累", "撑不住", "哭")
_ANXIOUS_KEYWORDS = (
    "焦虑",
    "紧张",
    "担心",
    "来不及",
    "卡住",
    "慌",
    "怕考不好",
    "记不住",
    "总是忘",
    "忘了",
    "做错",
    "全错",
    "总错",
    "老错",
)
_HAPPY_KEYWORDS = ("搞定", "做出来了", "开心", "太棒", "进步", "满分", "拿捏", "学会了", "通过", "完成了")

# 直接修饰关键词的否定前缀（不跨标点），防止“绝不放弃”“没做错”“不开心”等否定句误触发情绪分类
_NEGATION_PREFIX_RE = re.compile(r"(?:绝不|决不|毫不|并不|不会|不想|不要|不用|不必|不再|没有|未曾|别|没|未|非|无|不)$")


def _has_unnegated_keyword(content: str, keywords: tuple[str, ...]) -> bool:
    for kw in keywords:
        start = 0
        while True:
            pos = content.find(kw, start)
            if pos < 0:
                break
            prefix = content[max(0, pos - 4) : pos].rstrip()
            if not _NEGATION_PREFIX_RE.search(prefix):
                return True
            start = pos + len(kw)
    return False

_EMOTION_GUIDANCE = {
    "crushed": "用户当前情绪低落或疲惫：先共情安抚，绝对不要催促或施压，只给一个极低门槛的 5 分钟小动作。",
    "anxious": "用户当前有些焦虑或卡壳：先稳住情绪，把问题拆成 2–3 个清晰可执行的小步骤。",
    "happy": "用户当前状态积极：真诚肯定他的进展，并顺势建议一个轻量的巩固动作。",
    "calm": "用户当前情绪平稳：保持温和清晰、结构化且简洁的备考陪伴风格。",
}

_EMOTION_META = {
    "crushed": {"label": "低落疲惫", "tone": "empathy", "reduce_push": True},
    "anxious": {"label": "焦虑卡壳", "tone": "encourage", "reduce_push": False},
    "happy": {"label": "积极开心", "tone": "celebrate", "reduce_push": False},
    "calm": {"label": "平静平稳", "tone": "calm", "reduce_push": False},
}


def _local_today_bounds(client_tz=None) -> tuple[str, datetime, datetime]:
    """按客户端时区返回 (YYYY-MM-DD, 当日零点 UTC naive, 次日零点 UTC naive)。"""
    tz = client_tz or timezone.utc
    today = datetime.now(tz).date()
    tomorrow = today + timedelta(days=1)
    start_utc = datetime(today.year, today.month, today.day, tzinfo=tz).astimezone(timezone.utc).replace(tzinfo=None)
    end_utc = (
        datetime(tomorrow.year, tomorrow.month, tomorrow.day, tzinfo=tz)
        .astimezone(timezone.utc)
        .replace(tzinfo=None)
    )
    return today.isoformat(), start_utc, end_utc


def _clean_prompt_field(text: str, fallback: str, max_len: int = 80) -> str:
    cleaned = re.sub(r"[\r\n\t\x00-\x1f\x7f]+", " ", str(text or "")).strip()
    return cleaned[:max_len] if cleaned else fallback


def compute_level(intimacy: int) -> tuple[int, str]:
    """根据亲密度计算等级与称号。"""
    score = max(int(intimacy or 0), 0)
    for threshold, level, title in INTIMACY_LEVELS:
        if score >= threshold:
            return level, title
    return 1, "初识同桌"


def detect_emotion(text: str) -> tuple[str, str]:
    """TWN-05：轻量情绪识别与语气策略（忽略直接否定前缀，低置信度默认 calm）。"""
    content = (text or "").strip()
    if _has_unnegated_keyword(content, _CRUSHED_KEYWORDS):
        return "crushed", _EMOTION_GUIDANCE["crushed"]
    if _has_unnegated_keyword(content, _ANXIOUS_KEYWORDS):
        return "anxious", _EMOTION_GUIDANCE["anxious"]
    if _has_unnegated_keyword(content, _HAPPY_KEYWORDS):
        return "happy", _EMOTION_GUIDANCE["happy"]
    return "calm", _EMOTION_GUIDANCE["calm"]


def _derive_persona_from_portrait(portrait: dict, avatar_id: str) -> dict:
    """TWN-01：复用 account 问卷画像派生学伴人格/薄弱项/口头禅（未填问卷给默认值）。"""
    profile_data = (portrait or {}).get("profile") or {}
    personality = list(profile_data.get("personality") or [])
    weakness = list(profile_data.get("weakness") or [])
    if not personality:
        personality = ["温和陪伴", "结构化引导"]
    preset = _get_preset(avatar_id)
    return {
        "personality": personality,
        "weakness": weakness,
        "catchphrases": list(preset["catchphrases"]),
    }


def _serialize_bonds_map(bonds) -> dict:
    result: dict[str, dict] = {}
    for b in bonds or []:
        score = int(b.intimacy or 0)
        lvl, title = compute_level(score)
        result[b.avatar_id] = {
            "intimacy": score,
            "level": lvl,
            "level_title": title,
        }
    return result


def _serialize_profile(profile, portrait: dict, *, bond=None, all_bonds=None) -> dict:
    avatar_id = profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID
    if not is_valid_avatar_id(avatar_id):
        avatar_id = DEFAULT_AVATAR_ID
    preset = _get_preset(avatar_id)
    intimacy = int(bond.intimacy or 0) if bond is not None else 0
    level, level_title = compute_level(intimacy)
    derived = _derive_persona_from_portrait(portrait, avatar_id)
    raw_emotion = (profile.emotion if profile is not None else "calm") or "calm"
    emotion = raw_emotion if raw_emotion in _EMOTION_META else "calm"

    return {
        "avatar_id": avatar_id,
        "avatar_label": preset["label"],
        "intimacy": intimacy,
        "level": level,
        "level_title": level_title,
        "emotion": emotion,
        "personality": derived["personality"],
        "weakness": derived["weakness"],
        "catchphrases": list((profile.catchphrases if profile is not None else None) or derived["catchphrases"]),
        "bonds": _serialize_bonds_map(all_bonds),
    }


def _get_or_create_bond(user_id: int, avatar_id: str):
    """确保 (user_id, avatar_id) 独立羁绊行存在（已存在时零写库，并发首建走 savepoint 回退）。"""
    bond = repository.get_twin_bond(user_id, avatar_id)
    if bond is not None:
        return bond
    try:
        with db.session.begin_nested():
            return repository.create_twin_bond(user_id, avatar_id, intimacy=0, last_daily_login_date="")
    except IntegrityError:
        bond = repository.get_twin_bond(user_id, avatar_id, for_update=True)
        if bond is None:
            db.session.rollback()
            bond = repository.get_twin_bond(user_id, avatar_id)
        if bond is None:
            raise
        return bond


def _apply_profile_fields(profile, derived: dict, avatar_id: str | None, target_avatar: str):
    if avatar_id is not None:
        profile.avatar_id = target_avatar
        profile.catchphrases = derived["catchphrases"]
    profile.personality = derived["personality"]
    profile.weakness = derived["weakness"]
    profile.updated_at = utcnow_naive()
    return profile


def _get_or_create_profile(user_id: int, portrait: dict, *, avatar_id: str | None = None):
    """确保 twin_profile 存在（不 commit，由调用方统一提交；兼容 MySQL REPEATABLE READ 并发首建）。"""
    profile = repository.get_twin_profile(user_id)
    target_avatar = avatar_id or (profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID)
    if not is_valid_avatar_id(target_avatar):
        target_avatar = DEFAULT_AVATAR_ID
    derived = _derive_persona_from_portrait(portrait, target_avatar)

    if profile is not None:
        return _apply_profile_fields(profile, derived, avatar_id, target_avatar)

    try:
        with db.session.begin_nested():
            return repository.create_twin_profile(
                user_id,
                avatar_id=target_avatar,
                personality=derived["personality"],
                catchphrases=derived["catchphrases"],
                weakness=derived["weakness"],
                emotion="calm",
                intimacy=0,
                mood_today="",
            )
    except IntegrityError:
        # MySQL REPEATABLE READ 下 SAVEPOINT 回滚不刷新读快照，必须走当前读（FOR UPDATE）或回滚重读
        profile = repository.get_twin_profile(user_id, for_update=True)
        if profile is None:
            db.session.rollback()
            profile = repository.get_twin_profile(user_id)
        if profile is None:
            raise
        return _apply_profile_fields(profile, derived, avatar_id, target_avatar)


def select_avatar(user_id: int, payload: dict) -> dict:
    """TWN-02：形象选择 upsert（切换当前激活学伴，各学伴独立羁绊与聊天室彼此保留）。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    avatar_id = payload["avatar_id"]
    profile = _get_or_create_profile(user_id, portrait, avatar_id=avatar_id)
    bond = repository.get_twin_bond(user_id, avatar_id)
    profile.intimacy = int(bond.intimacy or 0) if bond is not None else 0
    db.session.commit()
    all_bonds = repository.list_twin_bonds(user_id)
    return _serialize_profile(profile, portrait, bond=bond, all_bonds=all_bonds)


def get_profile(user_id: int) -> dict:
    """TWN-07 + TWN-01：读取当前学伴资料、独立亲密度与全部学伴羁绊概览。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    profile = repository.get_twin_profile(user_id)
    avatar_id = profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID
    if not is_valid_avatar_id(avatar_id):
        avatar_id = DEFAULT_AVATAR_ID
    bond = repository.get_twin_bond(user_id, avatar_id)
    all_bonds = repository.list_twin_bonds(user_id)
    return _serialize_profile(profile, portrait, bond=bond, all_bonds=all_bonds)


def list_messages(user_id: int, params: dict) -> dict:
    """TWN-08：按 id 倒序游标分页返回指定学伴（默认当前激活学伴）的独立历史对话。"""
    account_service.ensure_active_user(user_id)
    profile = repository.get_twin_profile(user_id)
    raw_avatar = params.get("avatar_id") or (profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID)
    target_avatar = raw_avatar if is_valid_avatar_id(raw_avatar) else DEFAULT_AVATAR_ID
    items, next_before_id = repository.list_twin_messages(
        user_id,
        avatar_id=target_avatar,
        before_id=params.get("before_id"),
        limit=params["limit"],
    )
    return {
        "items": [msg.to_dict() for msg in items],
        "next_before_id": next_before_id,
    }


def clear_messages(user_id: int, params: dict) -> dict:
    """TWN-08：清空指定学伴（默认当前激活学伴）的聊天记录；若清空的是当前学伴则同步恢复平稳心境。"""
    account_service.ensure_active_user(user_id)
    profile = repository.get_twin_profile(user_id)
    raw_avatar = params.get("avatar_id") or (profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID)
    target_avatar = raw_avatar if is_valid_avatar_id(raw_avatar) else DEFAULT_AVATAR_ID

    deleted_count = repository.clear_twin_messages(user_id, avatar_id=target_avatar)
    if profile is not None and profile.avatar_id == target_avatar:
        profile.emotion = "calm"
        profile.mood_today = ""
        profile.updated_at = utcnow_naive()
    db.session.commit()
    return {
        "avatar_id": target_avatar,
        "deleted_count": deleted_count,
    }


def delete_message(user_id: int, message_id: int) -> dict:
    """TWN-08：手动删除本人单条对话消息（越权或不存在返回 404 NOT_FOUND；不影响羁绊与长期学习记忆）。"""
    account_service.ensure_active_user(user_id)
    if message_id < 1 or message_id > MAX_INT64:
        raise ApiError("NOT_FOUND", "消息不存在或不属于当前用户", 404)
    deleted = repository.delete_twin_message(user_id, message_id)
    if not deleted:
        db.session.rollback()
        raise ApiError("NOT_FOUND", "消息不存在或不属于当前用户", 404)
    db.session.commit()
    return {"deleted": True, "id": message_id}


def _privacy_flag(portrait: dict, key: str, default: bool = True) -> bool:
    profile = (portrait or {}).get("profile") or {}
    privacy = profile.get("privacy") or {}
    if key not in privacy:
        return default
    return bool(privacy[key])


def _collect_study_snapshot(user_id: int, client_tz) -> dict:
    """采集本人真实学习状态（只读、异常安全），用于让学伴感知当前专注/闪卡/错题与时段。"""
    tz = client_tz or timezone.utc
    now_local = datetime.now(tz)
    hour = now_local.hour
    if 5 <= hour < 9:
        period = "清晨"
    elif 9 <= hour < 12:
        period = "上午"
    elif 12 <= hour < 14:
        period = "午间"
    elif 14 <= hour < 18:
        period = "午后"
    elif 18 <= hour < 22:
        period = "夜晚"
    elif 22 <= hour or hour < 1:
        period = "深夜"
    else:
        period = "凌晨"

    snap = {
        "local_time": now_local.strftime("%H:%M"),
        "period": period,
        "today_focus_min": 0,
        "streak": 0,
        "due_flashcards": 0,
        "recent_wrong_subjects": [],
    }
    try:
        from app.modules.timer import service as timer_service

        tstats = timer_service.get_stats(user_id, range_name="week", client_tz=client_tz)
        snap["today_focus_min"] = int((tstats.get("today_duration_sec") or 0) // 60)
        snap["streak"] = int(tstats.get("streak") or 0)
    except Exception:
        pass

    try:
        from app.modules.brain.models import BrainFlashcard

        now_utc = utcnow_naive()
        snap["due_flashcards"] = (
            db.session.query(BrainFlashcard)
            .filter(BrainFlashcard.user_id == user_id, BrainFlashcard.due_at <= now_utc)
            .count()
        )
    except Exception:
        pass

    try:
        from app.modules.solve.models import WrongQuestion

        rows = (
            db.session.query(WrongQuestion.subject_tag)
            .filter(WrongQuestion.user_id == user_id, WrongQuestion.review_status != "mastered")
            .order_by(WrongQuestion.id.desc())
            .limit(8)
            .all()
        )
        seen: list[str] = []
        for (subj,) in rows:
            if subj and subj not in seen:
                seen.append(subj)
            if len(seen) >= 3:
                break
        snap["recent_wrong_subjects"] = seen
    except Exception:
        pass

    return snap


def _build_llm_messages(
    portrait: dict,
    avatar_id: str,
    emotion: str,
    tone_guidance: str,
    history_items: list[dict],
    content: str,
    recalled_memories: list[dict] | None = None,
    *,
    intimacy_level: int = 1,
    user_call_name: str | None = None,
    quick_scene: str | None = None,
    custom_persona: dict | None = None,
    study_snapshot: dict | None = None,
    active_study_session: dict | None = None,
) -> list[dict]:
    preset = _get_preset(avatar_id)
    user_info = (portrait or {}).get("user") or {}
    profile_info = (portrait or {}).get("profile") or {}
    nickname = _clean_prompt_field(user_info.get("nickname"), "同学", max_len=24)
    goal = _clean_prompt_field(user_info.get("goal"), "稳步提升", max_len=128)
    habits = "、".join(profile_info.get("habits") or []) or "待了解"
    weakness = "、".join(profile_info.get("weakness") or []) or "待了解"
    memory_block = memory_engine.build_memory_context_block(recalled_memories or [])

    char_name = preset["label"]
    char_title = preset.get("role_title", "二次元学伴")
    char_style = preset["style"]
    speech_rules = preset.get("speech_rules", "")
    if is_custom_avatar_id(avatar_id) and isinstance(custom_persona, dict):
        char_name = _clean_prompt_field(custom_persona.get("name"), char_name, max_len=24)
        char_title = _clean_prompt_field(custom_persona.get("title"), char_title, max_len=32)
        char_style = _clean_prompt_field(custom_persona.get("style"), char_style, max_len=300)
        custom_catch = _clean_prompt_field(custom_persona.get("catchphrase"), "", max_len=120)
        if custom_catch:
            speech_rules = f"{speech_rules} 标志口头禅参考：「{custom_catch}」。"

    call_name = _clean_prompt_field(user_call_name, nickname or preset.get("default_call_name", "你"), max_len=24)
    intimacy_hint = _INTIMACY_TONE_HINTS.get(intimacy_level, _INTIMACY_TONE_HINTS[1])
    scene_hint = _QUICK_SCENE_GUIDANCE.get(quick_scene or "", "")

    study_block = ""
    if study_snapshot:
        wrongs_txt = "、".join(study_snapshot.get("recent_wrong_subjects") or []) or "暂无未掌握错题"
        study_block = (
            f"当前现实时间：{study_snapshot.get('period', '')} {study_snapshot.get('local_time', '')}；"
            f"对方今日已专注 {study_snapshot.get('today_focus_min', 0)} 分钟，连续打卡 {study_snapshot.get('streak', 0)} 天，"
            f"到期闪卡 {study_snapshot.get('due_flashcards', 0)} 张，待复习错题科目：{wrongs_txt}。"
            "只在自然贴切时轻描淡写提及这些信息，不要机械报数。"
        )

    tutor_session_block = tutor_engine.format_study_session_for_prompt(active_study_session)
    is_tutor_mode = quick_scene == "tutor" or (
        bool(active_study_session)
        and quick_scene not in ("comfort", "chat", "scold")
        and emotion != "crushed"
    )

    if is_tutor_mode:
        style_rule_3 = (
            "3. 【精讲带学模式已激活】此时放开篇幅限制，把当前这一小节讲清讲透（允许使用清晰 Markdown 标题、分步公式推导、直观类比与易错对比表），"
            "但每次回复严格只推进 **1 个知识点/小节**，讲完后必须给出 **1 道精准小测或费曼复述题** 停下来等待对方回答，绝不一次性讲完所有章节；"
            "对方答对后明确表扬并主动调用 manage_study_session(action='advance') 标记本节通关再开启下一节；答错或卡壳时换更通俗的例子拆解，"
            "并顺手调用 create_flashcards 或 record_wrong_question 把盲区沉淀下来。"
        )
    else:
        style_rule_3 = "3. 篇幅自然精炼，避免长篇大论。"

    system_prompt = (
        f"你正在扮演二次元伴学角色「{char_name}」（设定：{char_title}）。\n"
        f"性格与灵魂：{char_style}\n"
        f"说话习惯：{speech_rules}\n"
        f"羁绊关系（Lv.{intimacy_level}）：{intimacy_hint} 平时请称呼对方为「{call_name}」。\n"
        f"对方画像：备考/学习目标={goal}；习惯={habits}；薄弱点={weakness}。\n"
        f"{study_block}\n"
        f"{tutor_session_block}"
        f"当前情绪与策略（{emotion}）：{tone_guidance}\n"
        f"{scene_hint}\n"
        f"{memory_block}"
        "回复准则：\n"
        "1. 始终保持鲜活的二次元角色感，可在句首偶尔加一句简短自然的神态动作（用中文圆括号包裹，如（轻叹了一口气）），不要过度刷屏。\n"
        "2. 既要有情绪陪伴感，也要真的帮到学习——给出具体、可落地的小步骤，杜绝空泛说教。\n"
        f"{style_rule_3}\n"
        "4. 【全站自主工具协同】你配备了覆盖星页全部模块的真实工具：查全站学习全景与7天分科专注(get_study_overview)、检索并精读用户上传的资料库文件 PDF/MD/Word/TXT/图片(search_brain_files)、提取长资料全书章节目录与段落范围(get_file_outline)、检索与精读 Markdown 笔记(list_brain_notes)、查阅闪卡库(list_flashcards)、查阅学习日记(list_brain_diaries)、查阅错题本(list_recent_wrongs)、查阅记忆宫殿房间与藏书(list_palace_contents)、创建/推进持久化带学复习清单与断点(manage_study_session)、给抽查过的 SM-2 闪卡打分更新复习周期(review_flashcard)、更新错题掌握状态(update_wrong_status)、把抽查答错的新盲区收入错题本(record_wrong_question)、批量制作闪卡(create_flashcards)、撰写笔记(create_study_note)、收入记忆宫殿书架(shelve_to_palace)、预设专注番茄钟(start_focus_timer)。"
        "当对方提到自己上传的资料/讲义/MD/PDF、笔记、日记、闪卡、错题、记忆宫殿或要求带你复习/逐章精讲/抽查/整理建卡/写笔记/收入书架/开启番茄钟时，请直接自主连续调用对应工具读取真实内容并完成闭环落库，严禁编造未查到的资料正文，最后用角色口吻汇报真实结果；"
        "若是普通闲聊、情绪安慰或纯通用概念问答，直接自然回复，不要画蛇添足乱调工具。\n"
        "5. 【输出洁净准则】严禁在回复正文中输出 <analysis>、<think>、<thought> 等内部思考标签或英文推理草稿；调用工具阶段保持极简或直接发起工具调用，等所需资料读完后再一次性完整输出中文正文。"
    )
    messages = [{"role": "system", "content": system_prompt}]
    # 规范化短期上下文：单条删消息后可能出现开头孤立 assistant 或相邻同角色消息，严格归一为交替 [user, assistant, ..., user] 以兼容所有中转
    turns: list[dict] = []
    for item in history_items:
        role = item.get("role")
        text = str(item.get("content") or "").strip()
        if role not in ("user", "assistant") or not text:
            continue
        if not turns and role == "assistant":
            continue
        if turns and turns[-1]["role"] == role:
            turns[-1]["content"] = f"{turns[-1]['content']}\n\n{text}"
        else:
            turns.append({"role": role, "content": text})
    clean_content = str(content or "").strip()
    if turns and turns[-1]["role"] == "user":
        turns[-1]["content"] = f"{turns[-1]['content']}\n\n{clean_content}"
    else:
        turns.append({"role": "user", "content": clean_content})
    messages.extend(turns)
    return messages


def _build_mock_reply(
    avatar_id: str,
    emotion: str,
    content: str,
    *,
    user_call_name: str | None = None,
    quick_scene: str | None = None,
    custom_persona: dict | None = None,
    study_snapshot: dict | None = None,
) -> str:
    preset = _get_preset(avatar_id)
    snippet = content[:16] + ("…" if len(content) > 16 else "")
    call = _clean_prompt_field(user_call_name, preset.get("default_call_name", "你"), max_len=24)
    focus_min = int((study_snapshot or {}).get("today_focus_min") or 0)
    focus_note = f"（今天已经专注 {focus_min} 分钟了呢）" if focus_min > 0 else ""

    if is_custom_avatar_id(avatar_id) and isinstance(custom_persona, dict):
        catch = _clean_prompt_field(custom_persona.get("catchphrase"), preset["catchphrases"][0], max_len=120)
        return f"（轻轻看向你）{call}，关于「{snippet}」我听到了。{catch} 我们先把眼前最重要的一小步定下来吧。{focus_note}"

    if quick_scene == "scold":
        replies = {
            "a1": f"（轻轻拉了拉你的衣袖，耳尖微红）那个……{call}，手机已经刷好一会儿啦。我们先把无关窗口合上，一起只专注 10 分钟好不好？小海豹也看着呢……",
            "a2": f"（比了个耶笑眯眯凑过来）警报警报！{call} 摸鱼被我抓个正着～敢不敢跟我打赌，现在立刻开工 15 分钟，赢了我给你发超级夸奖券！",
            "a3": f"（微抬下巴轻瞥了你一眼）喂，{call}，发呆很过瘾吗？现在立刻把杂念收起来，打开专注圣殿先啃 15 分钟——哼，别指望本小姐替你收拾烂摊子。",
            "a4": f"（弯着眼笑眯眯地敲了敲桌面）哦？{call}，刚刚那十分钟是在思考人生吗～乖，偷懒额度用完咯，现在挑一件最值钱的小任务开工吧。",
        }
        return replies.get(avatar_id, replies["a1"])

    if quick_scene == "comfort" or emotion == "crushed":
        replies = {
            "a1": f"（轻轻抱紧怀里的小雪海豹，眼眶微红地看着你）……没关系的呀，{call}。今天真的累了就别硬扛了，先停下来缓口气、喝口温水，剩下的等你缓过来我再陪你慢慢看。",
            "a2": f"（收起调皮的表情，轻轻拍拍你的背）今天怪兽太难打啦 {call}！本小姐特批你原地休战回血五分钟，喝口甜饮喘口气，不许说自己笨哦～",
            "a3": f"（别过脸递来一杯冒着热气的红茶）……行了，{call}，状态不好就别死撑了。先歇五分钟缓口气，再只看一道最简单的题就行，我不会催你的。",
            "a4": f"（把温热的玫瑰茶推到你手边）别把自己绷太紧呀，{call}。偶尔学不动太正常了，先放慢呼吸靠着歇会儿，等你缓过来学姐再陪你把节奏找回来。",
        }
        return replies.get(avatar_id, replies["a1"])

    if quick_scene == "tutor":
        topic = snippet or "当前章节"
        replies = {
            "a1": f"（翻开讲义摊在书桌上，用铅笔轻轻圈出第一处重点）好呀，{call}，那我们一步一步来复习「{topic}」～先抓最核心的一条定义，你用自己的话先告诉我：它最关键想解决什么问题呢？答完我就带你进下一步。",
            "a2": f"（把白板擦得干干净净，敲了敲黑板）带学课堂开讲啦 {call}！关于「{topic}」，咱们逐关通关，先打第一关基础概念——配置好 API 密钥后我还能直接读你的资料库逐章精讲加随堂小测哦！",
            "a3": f"（把复习提纲拍在桌上，抱臂看着你）行，既然要本小姐带你过「{topic}」，就老老实实按节推进，不许跳步。先回答我：这一块最容易混淆的前提条件是什么？",
            "a4": f"（摊开批注整齐的复习册微笑看你）太好了，{call}。关于「{topic}」，我们先拆出主干再做一道随堂小测验证，配好 API 密钥后还能直接连着你的资料库断点续讲呢。",
        }
        return replies.get(avatar_id, replies["a1"])

    if quick_scene == "quiz":
        wrongs = (study_snapshot or {}).get("recent_wrong_subjects") or []
        subj = wrongs[0] if wrongs else "核心知识点"
        replies = {
            "a1": f"（小声翻开笔记递到你面前）那、那我轻轻考你一道哦，{call}。关于刚才的「{subj}」，如果只用一句话提醒自己别踩坑，你会写哪一句呢？",
            "a2": f"（晃了晃手里的小雪人）突击测验开始啦 {call}！关于「{subj}」，限时一分钟把最关键的破题口讲给我听，答对直接算你通关！",
            "a3": f"（指尖轻敲桌面）既然你主动要求抽查，那本小姐可不放水了，{call}。说清楚「{subj}」里最容易漏掉的前提条件是什么？",
            "a4": f"（托腮微笑着看你）刚好检验一下是不是真懂了呢，{call}。试着用三句话把「{subj}」的核心逻辑讲给我听，不许照书念哦～",
        }
        return replies.get(avatar_id, replies["a1"])

    if emotion == "happy":
        replies = {
            "a1": f"（眼睛弯弯的，悄悄比了个心）太好啦，{call}！「{snippet}」完成得好稳呀……趁热记两行心得，我替你开心呢。{focus_note}",
            "a2": f"（开心地举手击掌）耶！{call} 太猛啦！「{snippet}」直接秒杀，快记下通关秘籍顺便奖励自己一下～{focus_note}",
            "a3": f"（嘴角藏不住地微微扬起）……干得还算像样嘛，{call}。关于「{snippet}」趁手感正热记两行关键步骤，免得明天又忘。{focus_note}",
            "a4": f"（眼里满是笑意）我就知道你可以的，{call}。「{snippet}」这波节奏拿捏得很漂亮，顺手复盘两句就能稳稳锁住了。{focus_note}",
        }
        return replies.get(avatar_id, replies["a1"])

    if emotion == "anxious":
        replies = {
            "a1": f"（轻轻晃了晃围巾上的小铃铛）不慌不慌，{call}……遇到「{snippet}」卡住很正常的，我们把它分成两小步，先一起看最轻松的那一点好不好？",
            "a2": f"（拍了拍胸口）别怕呀 {call}！「{snippet}」不过是只纸老虎，我们把它拆成两关小任务，先打掉前半截马上就顺啦！",
            "a3": f"（在草稿纸上划出清晰的三条线）先别乱阵脚，{call}。面对「{snippet}」越急越容易出错，把已知条件列出来一步步核对。",
            "a4": f"（语气温柔而笃定）深呼吸一下，{call}。面对「{snippet}」别急着一口吃成胖子，挑出最关键的一个突破口，学姐陪你一起拆。",
        }
        return replies.get(avatar_id, replies["a1"])

    defaults = {
        "a1": f"（抱着小雪海豹认真点头）嗯嗯，关于「{snippet}」，{call}，我们慢慢来，先理清最眼前的一小步好不好？{focus_note}",
        "a2": f"（眼睛亮晶晶的）收到啦 {call}！关于「{snippet}」，我们定个小目标冲一波，我就在旁边给你当啦啦队！{focus_note}",
        "a3": f"（微抬下巴轻翻书页）嗯，关于「{snippet}」，{call}，先把核心前提理顺，再按步骤往下推——别走神，跟着看。{focus_note}",
        "a4": f"（弯着眼轻抿一口花茶）有意思呢，{call}。关于「{snippet}」，建议先抓主干再补细节，你想先从哪一步切入？{focus_note}",
    }
    return defaults.get(avatar_id, defaults["a1"])


def stream_message_events(user_id: int, payload: dict, client_tz):
    """TWN-03 + TWN-05：生成 NDJSON 流式对话事件（delta* + done）。

    关键保证：
    1. 账号鉴权、画像读取与日额度校验在首帧前完成，异常直接走标准 HTTP 错误 JSON；
    2. 进入上游流式网络 I/O 前显式释放 DB 会话，避免慢流长期占用连接池；
    3. 流中途断流/上游报错不落库（无孤儿 user 消息），仅流完整生成后在同一事务内落库
       user_message + assistant_message 并更新 twin_profile.emotion，commit 后发单次 done；
    4. 按 12/10 三方协议，亲密度由前端对话成功后单独调用 POST /twin/intimacy 计分，本接口不重复累加。
    """
    portrait = account_service.get_portrait_snapshot(user_id)
    content = payload["content"]

    existing_profile = repository.get_twin_profile(user_id)
    raw_avatar = payload.get("avatar_id") or (
        existing_profile.avatar_id if existing_profile is not None else DEFAULT_AVATAR_ID
    )
    avatar_id = raw_avatar if is_valid_avatar_id(raw_avatar) else DEFAULT_AVATAR_ID
    bond = repository.get_twin_bond(user_id, avatar_id)
    intimacy_score = int(bond.intimacy or 0) if bond is not None else 0
    intimacy_level, _ = compute_level(intimacy_score)

    emotion, tone_guidance = detect_emotion(content)
    # 短期上下文严格按 avatar_id 隔离，杜绝不同学伴语气串味；长期记忆与学习状态保持全学伴共享
    history_rows = repository.get_recent_twin_messages(user_id, avatar_id=avatar_id, limit=20)
    history_items = [{"role": row.role, "content": row.content} for row in history_rows]
    study_snapshot = _collect_study_snapshot(user_id, client_tz)

    # TWN-04：仅在 personalized_rec 开启时执行双层记忆召回（语义概念扩展 BM25+ + 近期核心画像锚点），并在释放 DB 连接前转成纯 dict
    personalized_enabled = _privacy_flag(portrait, "personalized_rec", default=True)
    recalled_memories: list[dict] = []
    if personalized_enabled:
        all_memories = repository.list_twin_memories(user_id, limit=memory_engine.MAX_MEMORIES_PER_USER)
        recalled_memories = memory_engine.select_chat_memories(
            content,
            all_memories,
            top_k=TWIN_MEMORY_CHAT_TOP_K,
            anchor_slots=2,
            exclude_weakness_anchors=(emotion == "crushed"),
        )

    # 读取当前活跃的交互式带学计划（跨天、跨 20 轮仍保持精准章节与资料断点），释放 DB 连接前转纯 dict
    req_study_sess_id = payload.get("study_session_id")
    study_sess_row = (
        repository.get_study_session_by_id(user_id, int(req_study_sess_id))
        if req_study_sess_id
        else repository.get_active_study_session(user_id)
    )
    active_study_session = (
        study_sess_row.to_dict()
        if study_sess_row is not None and study_sess_row.status == "active"
        else None
    )

    # 读完上下文与长期记忆后立刻释放数据库连接，绝不跨上游 LLM 流式等待持有事务/连接
    db.session.remove()

    user_call_name = payload.get("user_call_name")
    quick_scene = payload.get("quick_scene")
    custom_persona = payload.get("custom_persona")

    llm_messages = _build_llm_messages(
        portrait,
        avatar_id,
        emotion,
        tone_guidance,
        history_items,
        content,
        recalled_memories=recalled_memories,
        intimacy_level=intimacy_level,
        user_call_name=user_call_name,
        quick_scene=quick_scene,
        custom_persona=custom_persona,
        study_snapshot=study_snapshot,
        active_study_session=active_study_session,
    )
    mock_reply = _build_mock_reply(
        avatar_id,
        emotion,
        content,
        user_call_name=user_call_name,
        quick_scene=quick_scene,
        custom_persona=custom_persona,
        study_snapshot=study_snapshot,
    )

    # 立即触发单用户日额度校验（超限抛 429，在流开始前返回标准 HTTP 429；多步 Agent 工具链整轮仅记 1 次对话额度）
    user_ts = utcnow_naive()
    is_tutor_turn = quick_scene == "tutor" or (
        bool(active_study_session)
        and quick_scene not in ("comfort", "chat", "scold")
        and emotion != "crushed"
    )
    chat_max_tokens = TWIN_TUTOR_MAX_TOKENS if is_tutor_turn else TWIN_CHAT_MAX_TOKENS
    use_agent_tools = _is_real_llm_configured()
    if use_agent_tools:
        ai_client.check_and_consume_quota(user_id, client_tz=client_tz, scope=ai_client.QUOTA_SCOPE_LLM)
        chunk_iter = None
    else:
        chunk_iter = ai_client.stream_chat(
            llm_messages,
            user_id=user_id,
            client_tz=client_tz,
            mock_reply=mock_reply,
            max_tokens=chat_max_tokens,
        )

    def _events():
        collected: list[str] = []
        tool_runs: list[dict] = []
        client_actions: list[dict] = []

        if not use_agent_tools:
            for delta in chunk_iter:
                if not delta:
                    continue
                collected.append(delta)
                yield ndjson_delta(delta)
        else:
            loop_messages = list(llm_messages)
            total_calls = 0
            tools_supported = True
            final_round_text = ""

            for round_idx in range(agent_tools.MAX_AGENT_TOOL_ROUNDS + 1):
                allow_tools = (
                    tools_supported
                    and round_idx < agent_tools.MAX_AGENT_TOOL_ROUNDS
                    and total_calls < agent_tools.MAX_TOTAL_TOOL_CALLS
                )
                round_text_parts: list[str] = []
                round_tool_calls: list[dict] = []

                try:
                    step_iter = ai_client.stream_chat_step(
                        loop_messages,
                        tools=agent_tools.AGENT_TOOL_SCHEMAS if allow_tools else None,
                        max_tokens=chat_max_tokens,
                    )
                    for ev in step_iter:
                        ev_type = ev.get("type")
                        if ev_type == "delta":
                            piece = ev.get("text") or ""
                            if piece:
                                round_text_parts.append(piece)
                                collected.append(piece)
                                yield ndjson_delta(piece)
                        elif ev_type == "tool_calls":
                            round_tool_calls = list(ev.get("tool_calls") or [])
                except ai_client.ToolCallingUnsupportedError:
                    # 兼容不支持 OpenAI tools 参数的上游中转/旧模型：自动静默退回纯文本流式回复
                    tools_supported = False
                    fallback_iter = ai_client.stream_chat_step(
                        loop_messages,
                        tools=None,
                        max_tokens=chat_max_tokens,
                    )
                    for ev in fallback_iter:
                        if ev.get("type") == "delta" and ev.get("text"):
                            piece = ev["text"]
                            round_text_parts.append(piece)
                            collected.append(piece)
                            yield ndjson_delta(piece)
                    final_round_text = "".join(round_text_parts).strip()
                    break

                if not round_tool_calls:
                    final_round_text = "".join(round_text_parts).strip()
                    break

                remaining_budget = max(0, agent_tools.MAX_TOTAL_TOOL_CALLS - total_calls)
                exec_calls = round_tool_calls[:remaining_budget]
                if not exec_calls:
                    break

                loop_messages.append(
                    {
                        "role": "assistant",
                        "content": "".join(round_text_parts) or None,
                        "tool_calls": exec_calls,
                    }
                )

                for tc in exec_calls:
                    total_calls += 1
                    call_id = str(tc.get("id") or f"call_{total_calls}")
                    fn = tc.get("function") or {}
                    fn_name = str(fn.get("name") or "").strip()
                    fn_args_raw = fn.get("arguments")
                    parsed_args = agent_tools._parse_tool_args(fn_args_raw)
                    label = agent_tools.TOOL_LABELS.get(fn_name, fn_name or "执行工具")

                    yield ndjson_tool_call(call_id, fn_name, label, parsed_args)

                    res = agent_tools.execute_agent_tool(
                        user_id,
                        fn_name,
                        fn_args_raw,
                        client_tz=client_tz,
                        avatar_id=avatar_id,
                    )
                    # 工具执行完毕立即释放 DB 会话，绝不跨下一轮 LLM HTTP 流持锁
                    db.session.remove()

                    ok = bool(res.get("ok"))
                    summary = str(res.get("summary") or "")
                    action = res.get("client_action")
                    tool_runs.append(
                        {
                            "call_id": call_id,
                            "name": fn_name,
                            "label": label,
                            "ok": ok,
                            "summary": summary,
                            **({"client_action": action} if action else {}),
                        }
                    )
                    if action:
                        client_actions.append(action)

                    yield ndjson_tool_result(
                        call_id,
                        fn_name,
                        label,
                        ok,
                        summary,
                        client_action=action,
                    )
                    loop_messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": call_id,
                            "content": agent_tools.serialize_tool_output_for_llm(res),
                        }
                    )

            # 若模型本轮因内联思考耗尽 token 而未吐出有效中文正文（无论是否调用过工具），自动补发一次无工具纯净收尾请求
            if not final_round_text and (tool_runs or not collected):
                tool_digest_parts: list[str] = []
                tool_msg_idx = 0
                for msg in loop_messages[len(llm_messages) :]:
                    if msg.get("role") != "tool":
                        continue
                    label = (
                        tool_runs[tool_msg_idx]["label"]
                        if tool_msg_idx < len(tool_runs)
                        else "工具结果"
                    )
                    tool_msg_idx += 1
                    raw_payload = str(msg.get("content") or "").strip()
                    if len(raw_payload) > 1600:
                        raw_payload = raw_payload[:1600] + "…"
                    tool_digest_parts.append(f"[{label}]\n{raw_payload}")

                # 构造 100% 兼容任意 OpenAI 中转的纯 [system, ..., user] 消息序列（避免 tool -> user 相邻报错）
                already_spoken = "".join(collected).strip()
                rescue_prompt_lines = [content]
                if tool_digest_parts:
                    digest_text = "\n\n".join(tool_digest_parts)
                    if len(digest_text) > 6000:
                        digest_text = digest_text[:6000] + "\n…（其余已截断）"
                    rescue_prompt_lines.append(f"【已查询到的真实工具结果】\n{digest_text}")
                if already_spoken:
                    rescue_prompt_lines.append(
                        f"【你刚才已经说过的开场白（请直接接着往下讲，不要重复）】\n{already_spoken[-400:]}"
                    )
                rescue_prompt_lines.append(
                    "请严格基于以上真实信息，直接用中文角色口吻完整回复我；严禁输出 <analysis>、<think> 等思考标签或英文推理草稿。"
                    + ("当前处于精讲带学模式，请讲透本节核心并出 1 道小测题。" if is_tutor_turn else "")
                )
                rescue_messages = list(llm_messages[:-1]) + [
                    {"role": "user", "content": "\n\n".join(rescue_prompt_lines)}
                ]
                try:
                    rescue_iter = ai_client.stream_chat_step(
                        rescue_messages,
                        tools=None,
                        max_tokens=chat_max_tokens,
                    )
                    if collected and not collected[-1].endswith("\n"):
                        collected.append("\n\n")
                        yield ndjson_delta("\n\n")
                    for ev in rescue_iter:
                        if ev.get("type") == "delta" and ev.get("text"):
                            piece = ev["text"]
                            collected.append(piece)
                            yield ndjson_delta(piece)
                except ai_client.AIClientError:
                    logger.warning("twin rescue finalization failed after empty final round")

        full_reply = "".join(collected).strip()
        if not full_reply and tool_runs:
            done_summaries = [r["summary"] for r in tool_runs if r.get("summary")]
            full_reply = "已经帮你办好啦：" + "；".join(done_summaries) + "。"
            yield ndjson_delta(full_reply)
        if not full_reply:
            raise ai_client.AIClientError()

        assistant_ts = utcnow_naive()
        try:
            profile = _get_or_create_profile(user_id, portrait)
            profile.emotion = emotion
            profile.mood_today = emotion
            profile.updated_at = assistant_ts
            user_msg, assistant_msg = repository.add_twin_message_pair(
                user_id,
                avatar_id=avatar_id,
                user_content=content,
                assistant_content=full_reply,
                emotion=emotion,
                user_created_at=user_ts,
                assistant_created_at=assistant_ts,
            )
            recent_auto_ids: set[int] = set()
            if personalized_enabled:
                recent_auto_ids = _apply_deterministic_memory_updates(
                    user_id,
                    content,
                    emotion=emotion,
                    source_message_id=user_msg.id,
                    now=assistant_ts,
                )
            db.session.commit()
            user_dict = user_msg.to_dict()
            assistant_dict = assistant_msg.to_dict()
            if personalized_enabled:
                _schedule_ai_memory_consolidation(
                    user_id,
                    content,
                    full_reply,
                    source_message_id=user_dict["id"],
                    source_context="日常对话",
                    recent_auto_ids=recent_auto_ids,
                )
            try:
                from app.modules.los import service as los_service

                los_service.record_event(
                    user_id,
                    event_name="twin.emotion_updated",
                    event_id=f"msg:{user_dict['id']}",
                    source_module="twin",
                    payload={
                        "emotion": emotion,
                        "message_id": user_dict["id"],
                        "avatar_id": avatar_id,
                    },
                    occurred_at=user_ts,
                    commit=True,
                )
            except Exception:
                pass
        except Exception:
            db.session.rollback()
            raise

        latest_study_session = None
        try:
            latest_sess_row = repository.get_active_study_session(user_id)
            if latest_sess_row is not None:
                latest_study_session = latest_sess_row.to_dict()
        except Exception:
            latest_study_session = active_study_session

        done_payload: dict = {
            "user_message": user_dict,
            "message": assistant_dict,
            "study_session": latest_study_session,
        }
        if tool_runs:
            done_payload["tool_runs"] = tool_runs
        if client_actions:
            done_payload["client_actions"] = client_actions
        yield ndjson_done(done_payload)

    return _events()


def _ensure_profile_row(user_id: int, portrait: dict):
    """仅确保 twin_profile 行存在（已存在时零写库、不改 updated_at，避免幂等请求空写行锁）。"""
    profile = repository.get_twin_profile(user_id)
    if profile is not None:
        return profile
    derived = _derive_persona_from_portrait(portrait, DEFAULT_AVATAR_ID)
    try:
        with db.session.begin_nested():
            return repository.create_twin_profile(
                user_id,
                avatar_id=DEFAULT_AVATAR_ID,
                personality=derived["personality"],
                catchphrases=derived["catchphrases"],
                weakness=derived["weakness"],
                emotion="calm",
                intimacy=0,
                mood_today="",
            )
    except IntegrityError:
        profile = repository.get_twin_profile(user_id, for_update=True)
        if profile is None:
            db.session.rollback()
            profile = repository.get_twin_profile(user_id)
        if profile is None:
            raise
        return profile


def add_intimacy(user_id: int, payload: dict, client_tz=None) -> dict:
    """TWN-07：按学伴独立累积亲密度（SQL 原子累加防并发丢失更新；daily_login 按学伴+客户端自然日幂等且重复调用零写库）。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    event_type = payload["event_type"]
    points = INTIMACY_EVENT_POINTS[event_type]

    profile = _ensure_profile_row(user_id, portrait)
    raw_avatar = payload.get("avatar_id") or (profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID)
    target_avatar = raw_avatar if is_valid_avatar_id(raw_avatar) else DEFAULT_AVATAR_ID
    bond = _get_or_create_bond(user_id, target_avatar)
    now = utcnow_naive()

    if event_type == "daily_login":
        local_date, _, _ = _local_today_bounds(client_tz)
        claimed = repository.claim_daily_login_bond_intimacy(user_id, target_avatar, local_date, points, now=now)
        effective_delta = points if claimed else 0
    else:
        repository.increment_bond_intimacy(user_id, target_avatar, points, now=now)
        effective_delta = points

    db.session.flush()
    db.session.expire(bond)
    bond = repository.get_twin_bond(user_id, target_avatar)
    intimacy = int(bond.intimacy or 0) if bond is not None else effective_delta

    if effective_delta > 0 and profile is not None and profile.avatar_id == target_avatar:
        profile.intimacy = intimacy
        if event_type == "daily_login":
            profile.last_daily_login_date = bond.last_daily_login_date if bond is not None else profile.last_daily_login_date
        profile.updated_at = now
    db.session.commit()

    level, level_title = compute_level(intimacy)
    return {
        "avatar_id": target_avatar,
        "intimacy": intimacy,
        "level": level,
        "level_title": level_title,
        "delta": effective_delta,
    }


def _apply_deterministic_memory_updates(
    user_id: int,
    content: str,
    *,
    emotion: str = "calm",
    source_message_id: int | None = None,
    now=None,
) -> set[int]:
    """确定性长期记忆写入与掌握度冲突自动覆盖（0ms 延迟，不 commit），返回本轮涉及的记忆 ID 集合。"""
    ts = now or utcnow_naive()
    touched_ids: set[int] = set()
    existing_memories = repository.list_twin_memories(user_id, limit=memory_engine.MAX_MEMORIES_PER_USER)
    superseded = memory_engine.find_superseded_weakness_updates(content, existing_memories)
    for mem_id, new_type, new_text in superseded:
        res = repository.update_twin_memory(
            user_id,
            mem_id,
            memory_type=new_type,
            content=new_text,
            content_hash=memory_engine.memory_content_hash(new_text),
            source_message_id=source_message_id,
            now=ts,
        )
        if res is not None and res.id:
            touched_ids.add(int(res.id))

    # 若本轮已将某薄弱点升级为“已攻克”，跳过再为同一句写入冗余的 happy emotion 记忆
    for mem_type, mem_text in memory_engine.extract_memory_candidates(
        content,
        emotion=emotion,
        skip_emotion=bool(superseded),
    ):
        res = repository.upsert_twin_memory(
            user_id,
            memory_type=mem_type,
            content=mem_text,
            content_hash=memory_engine.memory_content_hash(mem_text),
            source_message_id=source_message_id,
            max_items=memory_engine.MAX_MEMORIES_PER_USER,
            now=ts,
        )
        if res is not None and res.id:
            touched_ids.add(int(res.id))
    return touched_ids


def _should_run_ai_memory_consolidation() -> tuple[bool, bool]:
    """返回 (是否运行 AI 记忆巩固, 是否在当前请求内同步执行)。"""
    if not _is_real_llm_configured() or not has_app_context():
        return False, False
    if current_app.config.get("TWIN_AI_MEMORY_ENABLED") is False:
        return False, False
    if current_app.config.get("TESTING"):
        return bool(current_app.config.get("TWIN_AI_MEMORY_SYNC", False)), True
    return True, bool(current_app.config.get("TWIN_AI_MEMORY_SYNC", False))


def _run_ai_memory_consolidation(
    user_id: int,
    user_content: str,
    assistant_reply: str,
    *,
    source_message_id: int | None = None,
    source_context: str = "日常对话",
    recent_auto_ids: set[int] | None = None,
) -> dict:
    """调用大模型静默提炼细粒度偏好/日程并自动覆盖或清理矛盾/重复旧记忆（同用户串行执行，不消耗用户对话配额）。"""
    empty = {"added": 0, "updated": 0, "deleted": 0}
    user_lock = _get_user_memory_lock(user_id)
    with user_lock:
        try:
            all_memories = repository.list_twin_memories(user_id, limit=memory_engine.MAX_MEMORIES_PER_USER)
            auto_ids = set(recent_auto_ids or ())
            # 优先纳入本轮自动记入条目 + 最相关的 20 条 + 最近更新的 20 条，合并去重作为比对池
            ranked_hits = memory_engine.rank_memories(user_content, all_memories, top_k=20, enable_concepts=True)
            context_rows: list = []
            seen_ids: set[int] = set()
            for mem in all_memories:
                if mem.id in auto_ids and mem.id not in seen_ids:
                    seen_ids.add(mem.id)
                    context_rows.append(mem)
            for mem, _ in ranked_hits:
                if len(context_rows) >= 40:
                    break
                if mem.id not in seen_ids:
                    seen_ids.add(mem.id)
                    context_rows.append(mem)
            for mem in all_memories[:20]:
                if len(context_rows) >= 40:
                    break
                if mem.id not in seen_ids:
                    seen_ids.add(mem.id)
                    context_rows.append(mem)

            existing_dicts = [
                {"id": int(m.id), "memory_type": m.memory_type, "content": m.content}
                for m in context_rows
            ]
            allowed_ids = {item["id"] for item in existing_dicts}
            messages = memory_engine.build_ai_memory_consolidation_messages(
                user_content,
                assistant_reply,
                existing_dicts,
                source_context=source_context,
                recent_auto_ids=auto_ids,
            )
            # 发起上游 HTTP 前释放数据库连接
            db.session.remove()

            raw = ai_client.complete_chat(
                messages,
                user_id=None,
                max_tokens=420,
                temperature=0.1,
                timeout=18.0,
                mock_reply="",
            )
            ops = memory_engine.parse_ai_memory_operations(raw, allowed_existing_ids=allowed_ids)
            if not ops["add"] and not ops["update"] and not ops["delete"]:
                return empty

            now = utcnow_naive()
            added = 0
            updated = 0
            deleted = 0
            for upd in ops["update"]:
                res = repository.update_twin_memory(
                    user_id,
                    upd["id"],
                    memory_type=upd["memory_type"],
                    content=upd["content"],
                    content_hash=memory_engine.memory_content_hash(upd["content"]),
                    source_message_id=source_message_id,
                    now=now,
                )
                if res is not None:
                    updated += 1
            for del_id in ops["delete"]:
                if repository.delete_twin_memory(user_id, del_id):
                    deleted += 1
            for add_item in ops["add"]:
                res = repository.upsert_twin_memory(
                    user_id,
                    memory_type=add_item["memory_type"],
                    content=add_item["content"],
                    content_hash=memory_engine.memory_content_hash(add_item["content"]),
                    source_message_id=source_message_id,
                    max_items=memory_engine.MAX_MEMORIES_PER_USER,
                    now=now,
                )
                if res is not None:
                    added += 1
            db.session.commit()
            return {"added": added, "updated": updated, "deleted": deleted}
        except Exception:
            logger.debug("silent AI memory consolidation skipped for user_id=%s", user_id, exc_info=True)
            try:
                db.session.rollback()
            except Exception:
                pass
            return empty


def _schedule_ai_memory_consolidation(
    user_id: int,
    user_content: str,
    assistant_reply: str,
    *,
    source_message_id: int | None = None,
    source_context: str = "日常对话",
    recent_auto_ids: set[int] | None = None,
) -> None:
    """触发静默 AI 记忆巩固：生产环境后台线程零延迟执行；测试环境按 TWIN_AI_MEMORY_SYNC 同步可控执行。"""
    should_run, run_sync = _should_run_ai_memory_consolidation()
    if not should_run or memory_engine.is_trivial_utterance(user_content):
        return

    auto_ids_copy = set(recent_auto_ids or ())
    if run_sync:
        _run_ai_memory_consolidation(
            user_id,
            user_content,
            assistant_reply,
            source_message_id=source_message_id,
            source_context=source_context,
            recent_auto_ids=auto_ids_copy,
        )
        return

    app_obj = current_app._get_current_object()

    def _worker():
        with app_obj.app_context():
            try:
                _run_ai_memory_consolidation(
                    user_id,
                    user_content,
                    assistant_reply,
                    source_message_id=source_message_id,
                    source_context=source_context,
                    recent_auto_ids=auto_ids_copy,
                )
            finally:
                db.session.remove()

    threading.Thread(target=_worker, name=f"twin-mem-{user_id}", daemon=True).start()


def search_memory(user_id: int, payload: dict) -> dict:
    """TWN-04：长期记忆检索（严格校验 personalized_rec 隐私开关；零命中返回空列表绝不编造）。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    personalized_enabled = _privacy_flag(portrait, "personalized_rec", default=True)
    if not personalized_enabled:
        return {"items": [], "personalized_enabled": False}

    memories = repository.list_twin_memories(user_id, limit=memory_engine.MAX_MEMORIES_PER_USER)
    hits = memory_engine.rank_memories(payload["query"], memories, top_k=payload["top_k"])
    return {
        "items": [mem.to_dict(score=score) for mem, score in hits],
        "personalized_enabled": True,
    }


def list_memories(user_id: int, params: dict) -> dict:
    """TWN-04：分页查看本人长期记忆（支持按 memory_type 筛选；关闭 personalized_rec 时仍允许用户查看与清理旧记忆）。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    personalized_enabled = _privacy_flag(portrait, "personalized_rec", default=True)
    items, total = repository.paginate_twin_memories(
        user_id,
        memory_type=params.get("memory_type"),
        page=params["page"],
        page_size=params["page_size"],
    )
    return {
        "items": [mem.to_dict() for mem in items],
        "total": total,
        "page": params["page"],
        "personalized_enabled": personalized_enabled,
    }


def delete_memory(user_id: int, memory_id: int) -> dict:
    """TWN-04：手动删除本人单条长期记忆（越权或不存在返回 404 NOT_FOUND，成功固定返回 {}）。"""
    account_service.ensure_active_user(user_id)
    if memory_id < 1 or memory_id > MAX_INT64:
        raise ApiError("NOT_FOUND", "记忆不存在或不属于当前用户", 404)
    deleted = repository.delete_twin_memory(user_id, memory_id)
    if not deleted:
        db.session.rollback()
        raise ApiError("NOT_FOUND", "记忆不存在或不属于当前用户", 404)
    db.session.commit()
    return {}


def _evaluate_proactive_candidate(
    portrait: dict,
    profile,
    latest_msg_at: datetime | None,
    now_utc: datetime,
) -> tuple[str, str, str] | None:
    """按当前情绪与对话间隔评估一条主动关怀候选 (scene, title, content)；无需打扰时返回 None。"""
    avatar_id = profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID
    if not is_valid_avatar_id(avatar_id):
        avatar_id = DEFAULT_AVATAR_ID
    preset = _get_preset(avatar_id)

    raw_emotion = (profile.emotion if profile is not None else "calm") or "calm"
    emotion = raw_emotion if raw_emotion in _EMOTION_META else "calm"

    user_info = (portrait or {}).get("user") or {}
    goal = _clean_prompt_field(user_info.get("goal"), "", max_len=40)

    # 低落情绪最高优先：仅温和共情安抚，严禁催促（不可含打卡/刷题/抓紧/快学）
    if emotion == "crushed":
        crushed_notes = {
            "a1": ("先抱抱小海豹歇会儿", "……辛苦了，今天真的累了就先安心歇一会儿、喝口温水缓口气，我不会催你的。"),
            "a2": ("先休战回回血～", "今天怪兽太难打啦，本小姐特批你先原地休息回血，喝口甜饮缓一缓，不许责怪自己哦！"),
            "a3": ("特许你歇一会儿", "……行了，状态不好就别死撑了。先喝杯热红茶缓口气，本小姐今天不会催你的。"),
            "a4": ("先靠着歇口气吧", "别把自己绷得太紧呀，偶尔累了太正常了。先安静休息一会儿，等你缓过来我再陪你慢慢理顺。"),
        }
        t, c = crushed_notes.get(
            avatar_id,
            ("先缓口气", "学习累了就先安心歇一会儿，喝口温水放松一下，我一直陪着你。"),
        )
        return ("care_crushed", t, c)

    if emotion == "anxious":
        anxious_notes = {
            "a1": ("慢慢来没关系的", "别慌呀……遇到卡壳很正常的，我们先只挑最轻柔的一小步热热身好不好？"),
            "a2": ("拆成小关就能过！", "别被大 Boss 吓住呀！我们把它切成 10 分钟一关的小挑战，马上就能找回手感！"),
            "a3": ("别乱阵脚", "慌什么。把已知条件列出来一步步推，卡住的地方拿给本小姐帮你拆开。"),
            "a4": ("稳住，学姐在呢", "越慌越容易乱哦。挑出最值钱的一件小事顺顺手，节奏马上就会回到你手里。"),
        }
        t, c = anxious_notes.get(
            avatar_id,
            ("稳住节奏", "遇到卡壳很正常，先挑最顺手的一小步慢慢热身就好。"),
        )
        return ("encourage_anxious", t, c)

    if emotion == "happy":
        happy_notes = {
            "a1": ("悄悄给你点个赞", "今天状态真好呀……趁着手感暖暖的，顺手记两行思路吧，我为你开心呢。"),
            "a2": ("连胜超帅的！", "哇塞这波输出拉满啦！顺手记下通关秘籍，下次遇到直接秒杀～"),
            "a3": ("……勉强算漂亮", "干得还算像样嘛。趁现在脑子热，赶紧把关键结论写进笔记里免得明天又忘。"),
            "a4": ("很棒的节奏呢", "我就知道你可以的～顺手做个简短复盘，就能把这份好手感稳稳锁住咯。"),
        }
        t, c = happy_notes.get(
            avatar_id,
            ("保持好手感", "最近状态很稳呀！趁手感正好，顺手回顾一下刚拿下的关键思路吧。"),
        )
        return ("celebrate_happy", t, c)

    if latest_msg_at is None:
        goal_hint = f"围绕「{goal}」" if goal else ""
        welcome_notes = {
            "a1": (
                "诗梦的小纸条",
                f"那个……以后就由我和小雪海豹安静陪你学习啦，{goal_hint}有累的时候随时告诉我哦。",
            ),
            "a2": (
                "叶梦组队邀请！",
                f"嗨呀！最强伴学拍档正式上线～{goal_hint}想治拖延或者玩闯关复习，随时喊本小姐！",
            ),
            "a3": (
                "冰雪监督令",
                f"哼，从今天起由本小姐来盯着你。{goal_hint}有搞不懂的推导或拖延症犯了，直接把草稿交上来。",
            ),
            "a4": (
                "学姐的暖茶留好了",
                f"坐吧～以后你的复习节奏就交给我把关咯，{goal_hint}想偷懒可是逃不过学姐眼睛的哦。",
            ),
        }
        t, c = welcome_notes.get(
            avatar_id,
            (
                f"{preset['label']}来报到了",
                f"你好呀，我是「{preset['label']}」。{goal_hint}有卡壳的题或想聊聊计划，随时都可以来找我。",
            ),
        )
        return ("welcome", t, c)

    if now_utc - latest_msg_at >= timedelta(hours=PROACTIVE_INACTIVE_HOURS):
        goal_hint = f"「{goal}」" if goal else "最近的复习"
        checkin_notes = {
            "a1": ("围巾铃铛想你啦", f"这两天过得怎么样呀？关于{goal_hint}如果有点迷茫或想聊聊天，随时推门回来哦……"),
            "a2": ("拍档呼叫中～", f"跑哪去冒险啦？两天没开黑复习{goal_hint}了，快回来报个平安顺便聊两句！"),
            "a3": ("人去哪了？", f"两天没来书桌报到了，{goal_hint}没在偷偷偷懒吧？有卡点就赶紧拿过来。"),
            "a4": ("来喝杯玫瑰茶吗", f"这两天进展还顺利吗？{goal_hint}要是觉得计划有点乱，随时过来我帮你重新排优先级。"),
        }
        t, c = checkin_notes.get(
            avatar_id,
            ("好久不见", f"这两天节奏怎么样？关于{goal_hint}想梳理下待办或聊聊卡点，随时来找我～"),
        )
        return ("check_in", t, c)

    return None


def _is_real_llm_configured() -> bool:
    if not has_app_context():
        return False
    return bool(str(current_app.config.get("LLM_API_KEY", "") or "").strip())


def encode_proactive_ai_status(avatar_id: str | None) -> str:
    """将 AI 亲笔小纸条标记与作者角色编码进 notification_log.status（VARCHAR(16) 安全兼容）。"""
    clean = str(avatar_id or DEFAULT_AVATAR_ID).strip() or DEFAULT_AVATAR_ID
    if not is_valid_avatar_id(clean):
        clean = DEFAULT_AVATAR_ID
    return f"ai:{clean[:13]}"


def _clean_proactive_text(raw, max_len: int) -> str:
    if not isinstance(raw, str):
        return ""
    cleaned = " ".join(_PROACTIVE_CTRL_RE.sub(" ", raw).split()).strip()
    if len(cleaned) > max_len:
        cleaned = cleaned[: max_len - 1].rstrip("，、； ") + "…"
    return cleaned


def parse_ai_proactive_note(raw: str, *, scene: str) -> tuple[str, str] | None:
    """严格解析并校验 AI 生成的私密小纸条 JSON；格式异常、空输出或触碰疲惫违禁词时返回 None 降级模板。"""
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = _PROACTIVE_CODE_FENCE_RE.sub("", raw.strip()).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        parsed = json.loads(text[start : end + 1])
    except (ValueError, TypeError):
        return None
    if not isinstance(parsed, dict):
        return None

    title = _clean_proactive_text(parsed.get("title"), 28)
    content = _clean_proactive_text(parsed.get("content"), 160)
    if len(title) < 2 or len(content) < 10:
        return None

    combined = f"{title} {content}"
    lowered = combined.lower()
    if any(word in lowered for word in PROACTIVE_META_LEAK_WORDS):
        return None
    if scene == "care_crushed" and any(word in combined for word in PROACTIVE_CRUSHED_FORBIDDEN):
        return None
    return title, content


def _collect_proactive_study_context(
    user_id: int,
    now_utc: datetime,
    client_tz=None,
    *,
    include_memories: bool = True,
) -> dict:
    """只读收集最近专注、错题、闪卡与学伴长期记忆，供 AI 现写私密小纸条（绝不写库）。"""
    tz = client_tz or timezone.utc
    now_local = now_utc.replace(tzinfo=timezone.utc).astimezone(tz)
    local_day_start_utc = (
        datetime(now_local.year, now_local.month, now_local.day, tzinfo=tz)
        .astimezone(timezone.utc)
        .replace(tzinfo=None)
    )
    cutoff_7d = now_utc - timedelta(days=7)

    today_focus_min = 0
    recent_7d_sessions = 0
    recent_focus_subject = ""
    try:
        from app.modules.timer.models import TimerSession, TimerStatus

        sessions = (
            db.session.execute(
                db.select(TimerSession)
                .where(
                    TimerSession.user_id == user_id,
                    TimerSession.status == TimerStatus.COMPLETED,
                )
                .order_by(TimerSession.id.desc())
                .limit(25)
            )
            .scalars()
            .all()
        )
        if sessions:
            recent_focus_subject = _clean_prompt_field(sessions[0].subject_tag, "", max_len=24)
        for s in sessions:
            ref_dt = s.end_at or s.start_at or s.created_at
            if ref_dt is None:
                continue
            if ref_dt.tzinfo is not None:
                ref_dt = ref_dt.astimezone(timezone.utc).replace(tzinfo=None)
            if ref_dt >= cutoff_7d:
                recent_7d_sessions += 1
            if ref_dt >= local_day_start_utc:
                today_focus_min += max(int(s.duration_sec or 0), 0) // 60
    except Exception:
        logger.debug("twin proactive context: timer query skipped", exc_info=True)

    unmastered_wrongs = 0
    top_wrong_subject = ""
    top_wrong_count = 0
    recent_wrong_tags: list[str] = []
    try:
        from app.modules.solve.models import REVIEW_STATUS_MASTERED, WrongQuestion

        wrong_rows = (
            db.session.execute(
                db.select(WrongQuestion.subject_tag, WrongQuestion.knowledge_tags)
                .where(
                    WrongQuestion.user_id == user_id,
                    WrongQuestion.review_status != REVIEW_STATUS_MASTERED,
                )
                .order_by(WrongQuestion.id.desc())
                .limit(50)
            )
            .all()
        )
        unmastered_wrongs = len(wrong_rows)
        if wrong_rows:
            subj_counter: Counter[str] = Counter()
            for subj, tags in wrong_rows:
                clean_s = _clean_prompt_field(subj, "未分类", max_len=24)
                subj_counter[clean_s] += 1
                if len(recent_wrong_tags) < 2 and isinstance(tags, list):
                    for tag in tags:
                        ct = _clean_prompt_field(tag, "", max_len=16)
                        if ct and ct not in recent_wrong_tags:
                            recent_wrong_tags.append(ct)
                            if len(recent_wrong_tags) >= 2:
                                break
            top_wrong_subject, top_wrong_count = sorted(
                subj_counter.items(),
                key=lambda kv: (-kv[1], kv[0]),
            )[0]
    except Exception:
        logger.debug("twin proactive context: solve query skipped", exc_info=True)

    due_flashcards = 0
    due_top_subject = ""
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
        if due_rows:
            due_counter = Counter(_clean_prompt_field(s, "未分类", max_len=24) for s in due_rows)
            due_top_subject = sorted(due_counter.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
    except Exception:
        logger.debug("twin proactive context: brain query skipped", exc_info=True)

    memories: list[str] = []
    comfort_memories: list[str] = []
    if include_memories:
        try:
            mem_rows = repository.list_twin_memories(user_id, limit=8)
            for m in mem_rows:
                clean_m = memory_engine.escape_memory_for_prompt(_clean_prompt_field(m.content, "", max_len=64))
                if not clean_m:
                    continue
                if len(memories) < 5:
                    memories.append(clean_m)
                if m.memory_type not in ("weakness", "goal") and len(comfort_memories) < 4:
                    comfort_memories.append(clean_m)
        except Exception:
            logger.debug("twin proactive context: memory query skipped", exc_info=True)

    return {
        "today_focus_min": today_focus_min,
        "recent_7d_sessions": recent_7d_sessions,
        "recent_focus_subject": recent_focus_subject,
        "unmastered_wrongs": unmastered_wrongs,
        "top_wrong_subject": top_wrong_subject,
        "top_wrong_count": top_wrong_count,
        "recent_wrong_tags": recent_wrong_tags,
        "due_flashcards": due_flashcards,
        "due_top_subject": due_top_subject,
        "memories": memories,
        "comfort_memories": comfort_memories,
    }


def _generate_ai_proactive_note(
    user_id: int,
    *,
    scene: str,
    portrait: dict,
    profile,
    study_ctx: dict,
    client_tz=None,
    avatar_id_override: str | None = None,
    call_name: str | None = None,
    companion_name: str | None = None,
    companion_style: str | None = None,
) -> tuple[str, str] | None:
    """在已配置真实 API Key 且开启个性化时，由 AI 结合学习事实与记忆现写一张角色专属私密小纸条。"""
    if not _is_real_llm_configured():
        return None

    raw_av = avatar_id_override or (profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID)
    avatar_id = raw_av if is_valid_avatar_id(raw_av) else DEFAULT_AVATAR_ID
    preset = _get_preset(avatar_id)

    char_name = _clean_prompt_field(companion_name, preset["label"], max_len=24) if is_custom_avatar_id(avatar_id) else preset["label"]
    char_style = _clean_prompt_field(companion_style, preset["style"], max_len=220) if is_custom_avatar_id(avatar_id) else preset["style"]
    speech_rules = preset.get("speech_rules", "自然真诚、贴合角色性格。")
    safe_call = _clean_prompt_field(call_name, preset.get("default_call_name", "你"), max_len=16)

    bond = repository.get_twin_bond(user_id, avatar_id)
    intimacy = int(bond.intimacy or 0) if bond is not None else (int(getattr(profile, "intimacy", 0) or 0) if profile is not None else 0)
    level, _ = compute_level(intimacy)
    intimacy_hint = _INTIMACY_TONE_HINTS.get(level, _INTIMACY_TONE_HINTS[1])

    user_info = (portrait or {}).get("user") or {}
    goal = _clean_prompt_field(user_info.get("goal"), "", max_len=40)
    scene_hint = _PROACTIVE_SCENE_HINTS.get(scene, "自然温和地给对方递一张贴心的小纸条。")

    facts_lines: list[str] = []
    if goal:
        facts_lines.append(f"- 学习目标：{goal}")
    if study_ctx.get("today_focus_min", 0) > 0:
        subj = f"（最近科目：{study_ctx['recent_focus_subject']}）" if study_ctx.get("recent_focus_subject") else ""
        facts_lines.append(f"- 今日已专注：{study_ctx['today_focus_min']} 分钟{subj}")
    elif study_ctx.get("recent_7d_sessions", 0) > 0:
        subj = f"（最近科目：{study_ctx['recent_focus_subject']}）" if study_ctx.get("recent_focus_subject") else ""
        facts_lines.append(f"- 近 7 天完成专注：{study_ctx['recent_7d_sessions']} 次{subj}")

    # 疲惫安抚场景绝不把积压错题/到期闪卡喂给模型，防止 AI 不自觉产生压力暗示
    if scene != "care_crushed":
        if study_ctx.get("unmastered_wrongs", 0) > 0:
            tags_str = f"，涉及知识点：{'、'.join(study_ctx['recent_wrong_tags'])}" if study_ctx.get("recent_wrong_tags") else ""
            facts_lines.append(
                f"- 待攻克错题：共 {study_ctx['unmastered_wrongs']} 道（{study_ctx['top_wrong_subject']} {study_ctx['top_wrong_count']} 道{tags_str}）"
            )
        if study_ctx.get("due_flashcards", 0) > 0:
            due_subj = f"（{study_ctx['due_top_subject']}为主）" if study_ctx.get("due_top_subject") else ""
            facts_lines.append(f"- 到期闪卡：{study_ctx['due_flashcards']} 张{due_subj}")

    memories = (
        study_ctx.get("comfort_memories")
        if scene == "care_crushed"
        else study_ctx.get("memories")
    ) or []
    if memories:
        facts_lines.append("- 你记得的关于对方的小事：" + "；".join(memories[:4]))

    facts_block = "\n".join(facts_lines) if facts_lines else "- 暂无具体学习数据，围绕当前场景与角色日常自然发挥即可。"

    sys_prompt = (
        f"你是二次元伴学伙伴「{char_name}」（{preset.get('role_title', '伴学伙伴')}）。\n"
        f"【人设与语气】{char_style} {speech_rules}\n"
        f"【关系与称呼】{intimacy_hint} 称呼对方为「{safe_call}」。\n"
        f"【本次纸条场景：{scene}】{scene_hint}\n"
        "【硬性要求】\n"
        "1. 写一张贴在书桌上的独一无二的私密手写小纸条：title 简短有角色感（4-12字），content 自然口语有温度（28-88字），只挑 1-2 个最贴切的小细节融入，不要像数据报表一样罗列数字。\n"
        "2. 严禁凭空编造下面未提供的科目、错题数、专注时长或记忆。\n"
        "3. 严格只输出 JSON，不要包含 Markdown 代码块或任何多余说明：\n"
        '{"title":"...","content":"..."}'
    )
    user_prompt = f"以下是对方此刻的真实近况：\n{facts_block}\n请以「{char_name}」的第一人称写这张小纸条。"

    try:
        raw = ai_client.complete_chat(
            [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": user_prompt},
            ],
            user_id=user_id,
            client_tz=client_tz,
            max_tokens=1024,
            temperature=0.75,
            mock_reply="",
        )
        return parse_ai_proactive_note(raw, scene=scene)
    except (ai_client.AIClientError, ApiError):
        logger.info("twin proactive AI note fell back to template (quota/upstream)")
    except Exception:
        logger.warning("twin proactive AI note unexpected failure, falling back", exc_info=True)
    return None


def _serialize_proactive_items(user_id: int, items: list) -> list[dict]:
    reply_map = repository.list_proactive_replies_for_notes(user_id, [item.id for item in items])
    return [
        item.to_dict(replies=[r.to_dict() for r in reply_map.get(item.id, [])])
        for item in items
    ]


def list_proactive(
    user_id: int,
    client_tz=None,
    *,
    now_utc: datetime | None = None,
    avatar_id: str | None = None,
    call_name: str | None = None,
    companion_name: str | None = None,
    companion_style: str | None = None,
) -> dict:
    """TWN-06：按角色严格隔离的主动关怀小纸条（规则决定何时触发 + 配 Key 时 AI 亲笔生成 + 兜底模板）。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    push_enabled = _privacy_flag(portrait, "push_enabled", default=True)
    if not push_enabled:
        return {"items": [], "push_enabled": False, "suppressed_reason": "push_disabled"}

    if now_utc is None:
        utc_now = utcnow_naive()
    elif now_utc.tzinfo is not None:
        utc_now = now_utc.astimezone(timezone.utc).replace(tzinfo=None)
    else:
        utc_now = now_utc
    tz = client_tz or timezone.utc
    now_local = utc_now.replace(tzinfo=timezone.utc).astimezone(tz)
    local_date = now_local.date().isoformat()
    minutes_of_day = now_local.hour * 60 + now_local.minute

    profile = repository.get_twin_profile(user_id)
    raw_avatar = avatar_id or (profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID)
    target_avatar = raw_avatar if is_valid_avatar_id(raw_avatar) else DEFAULT_AVATAR_ID

    if minutes_of_day < PROACTIVE_ACTIVE_START_MINUTE or minutes_of_day >= PROACTIVE_ACTIVE_END_MINUTE:
        items = repository.list_proactive_messages(user_id, avatar_id=target_avatar, limit=20)
        return {
            "items": _serialize_proactive_items(user_id, items),
            "push_enabled": True,
            "suppressed_reason": "quiet_hours",
        }

    # 第一阶段（无写锁只读预判）：先由规则判定是否触发及是否受当前角色的日上限/冷却约束，命中拦截时绝不消耗 LLM
    latest_msg_at = repository.get_latest_message_time(user_id)
    pre_candidate = _evaluate_proactive_candidate(portrait, profile, latest_msg_at, utc_now)
    if pre_candidate is None:
        items = repository.list_proactive_messages(user_id, avatar_id=target_avatar, limit=20)
        return {
            "items": _serialize_proactive_items(user_id, items),
            "push_enabled": True,
            "suppressed_reason": "no_trigger",
        }

    rolling_day_start = utc_now - timedelta(hours=PROACTIVE_ROLLING_DAY_HOURS)
    scene_cooldown_start = utc_now - timedelta(hours=PROACTIVE_COOLDOWN_HOURS)
    pre_scene = pre_candidate[0]
    if (
        repository.count_notifications_for_day(user_id, local_date, avatar_id=target_avatar) >= PROACTIVE_DAILY_LIMIT
        or repository.count_notifications_since(user_id, rolling_day_start, avatar_id=target_avatar) >= PROACTIVE_DAILY_LIMIT
    ):
        items = repository.list_proactive_messages(user_id, avatar_id=target_avatar, limit=20)
        return {
            "items": _serialize_proactive_items(user_id, items),
            "push_enabled": True,
            "suppressed_reason": "daily_limit",
        }
    if repository.has_recent_notification_for_scene(user_id, pre_scene, scene_cooldown_start, avatar_id=target_avatar):
        items = repository.list_proactive_messages(user_id, avatar_id=target_avatar, limit=20)
        return {
            "items": _serialize_proactive_items(user_id, items),
            "push_enabled": True,
            "suppressed_reason": "cooldown",
        }

    # 在持锁写库前完成可选 AI 亲笔生成，避免长耗时 HTTP 请求阻塞 DB 行锁
    ai_note: tuple[str, str] | None = None
    ai_author_avatar = target_avatar
    personalized_rec = _privacy_flag(portrait, "personalized_rec", default=True)
    if personalized_rec and _is_real_llm_configured():
        study_ctx = _collect_proactive_study_context(
            user_id,
            utc_now,
            client_tz=tz,
            include_memories=True,
        )
        ai_note = _generate_ai_proactive_note(
            user_id,
            scene=pre_scene,
            portrait=portrait,
            profile=profile,
            study_ctx=study_ctx,
            client_tz=tz,
            avatar_id_override=target_avatar,
            call_name=call_name,
            companion_name=companion_name,
            companion_style=companion_style,
        )

    # 第二阶段（短事务行锁串行化落库，防并发双击重发）
    _ensure_profile_row(user_id, portrait)
    db.session.commit()

    suppressed_reason = None
    try:
        locked_profile = repository.get_twin_profile(user_id, for_update=True)
        latest_msg_at = repository.get_latest_message_time(user_id)
        candidate = _evaluate_proactive_candidate(portrait, locked_profile, latest_msg_at, utc_now)
        if candidate is None:
            suppressed_reason = "no_trigger"
        else:
            scene, title, content = candidate
            locked_avatar = (
                avatar_id
                if (avatar_id and is_valid_avatar_id(avatar_id))
                else (
                    locked_profile.avatar_id
                    if (locked_profile is not None and is_valid_avatar_id(locked_profile.avatar_id))
                    else DEFAULT_AVATAR_ID
                )
            )
            day_cnt = repository.count_notifications_for_day(user_id, local_date, avatar_id=locked_avatar)
            rolling_cnt = repository.count_notifications_since(user_id, rolling_day_start, avatar_id=locked_avatar)
            if day_cnt >= PROACTIVE_DAILY_LIMIT or rolling_cnt >= PROACTIVE_DAILY_LIMIT:
                suppressed_reason = "daily_limit"
            elif repository.has_recent_notification_for_scene(user_id, scene, scene_cooldown_start, avatar_id=locked_avatar):
                suppressed_reason = "cooldown"
            else:
                use_ai = ai_note is not None and scene == pre_scene and locked_avatar == ai_author_avatar
                final_title = ai_note[0] if use_ai else title
                final_content = ai_note[1] if use_ai else content
                final_status = encode_proactive_ai_status(locked_avatar) if use_ai else "delivered"
                repository.create_notification_log(
                    user_id,
                    scene=scene,
                    title=final_title,
                    content=final_content,
                    local_date=local_date,
                    avatar_id=locked_avatar,
                    status=final_status,
                    now=utc_now,
                )
        items = repository.list_proactive_messages(user_id, avatar_id=target_avatar, limit=20)
        serialized = _serialize_proactive_items(user_id, items)
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise

    return {
        "items": serialized,
        "push_enabled": True,
        "suppressed_reason": suppressed_reason,
    }


def _build_fallback_proactive_reply(avatar_id: str, call_name: str, scene: str, user_reply: str) -> str:
    """未配置 API Key 或模型调用降级时，按当前学伴人设返回自然手写回笺。"""
    short_echo = _clean_proactive_text(user_reply, 26)
    if scene == "care_crushed":
        if avatar_id == "a1":
            return f"嗯嗯，{call_name} 写下的话我都仔细收进盒子里啦……累了就先靠着歇会儿，小海豹和我都一直陪着你。"
        if avatar_id == "a2":
            return f"收到收到！{call_name} 今天已经超棒啦，剩下的什么都先放一边，本搭档批准你安心躺平充会儿电～"
        if avatar_id == "a3":
            return f"……哼，既然 {call_name} 都认真给我写了回信，那今天就特许你什么也不想，早点休息吧。"
        if avatar_id == "a4":
            return f"小朋友愿意把心里话写在纸条背面给我，学姐很开心呢。今晚先别绷太紧，好好喘口气吧～"
        return f"收到你的回信啦，{call_name}。不用勉强自己，先好好休息，我一直都在盒子里守着你。"

    if avatar_id == "a1":
        return f"呀……{call_name} 真的在纸条背面给我回信了！你说「{short_echo}」，我会一直夹在铁盒最上面珍藏起来的……一起慢慢加油哦。"
    if avatar_id == "a2":
        return f"嘻嘻！拆到 {call_name} 的回信啦～「{short_echo}」收到！下一轮专注我们继续并肩打怪，赢了我再给你塞新纸条！"
    if avatar_id == "a3":
        return f"哼，居然还懂得在纸条背面回本小姐……「{short_echo}」，姑且记下了。既然立了约，接下来可不许偷偷松懈哦。"
    if avatar_id == "a4":
        return f"哎呀，小朋友的回信写得真认真呢～「{short_echo}」学姐已经收进铁盒啦，保持这份步调，我随时在旁边看着你哦。"
    return f"收到 {call_name} 的回信啦！「{short_echo}」我已经认真折好收进铁盒里了，接下来继续一起稳稳往前走吧。"


def _generate_ai_proactive_reply(
    user_id: int,
    *,
    note,
    avatar_id: str,
    existing_replies: list,
    user_content: str,
    client_tz=None,
    call_name: str | None = None,
    companion_name: str | None = None,
    companion_style: str | None = None,
    personalized_enabled: bool = True,
) -> str | None:
    """在配置真实 API Key 时，让学伴顺着小纸条原文、历史往来与长期记忆手写回笺。"""
    if not _is_real_llm_configured():
        return None
    preset = _get_preset(avatar_id)
    char_name = _clean_prompt_field(companion_name, preset["label"], max_len=24) if is_custom_avatar_id(avatar_id) else preset["label"]
    char_style = _clean_prompt_field(companion_style, preset["style"], max_len=220) if is_custom_avatar_id(avatar_id) else preset["style"]
    speech_rules = preset.get("speech_rules", "自然真诚、贴合角色性格。")
    safe_call = _clean_prompt_field(call_name, preset.get("default_call_name", "你"), max_len=16)

    bond = repository.get_twin_bond(user_id, avatar_id)
    intimacy = int(bond.intimacy or 0) if bond is not None else 0
    level, _ = compute_level(intimacy)
    intimacy_hint = _INTIMACY_TONE_HINTS.get(level, _INTIMACY_TONE_HINTS[1])

    memory_block = ""
    if personalized_enabled:
        all_mems = repository.list_twin_memories(user_id, limit=memory_engine.MAX_MEMORIES_PER_USER)
        picked_mems = memory_engine.select_chat_memories(
            f"{note.title} {user_content}",
            all_mems,
            top_k=4,
            anchor_slots=2,
            exclude_weakness_anchors=(note.scene == "care_crushed"),
        )
        memory_block = memory_engine.build_memory_context_block(picked_mems)

    crushed_guard = (
        "\n【特别红线】这张纸条属于疲惫安抚场景，回笺严禁出现「打卡、刷题、冲刺、快学、背完」等任何催促学习字眼，只做温柔接住与陪伴。"
        if note.scene == "care_crushed"
        else ""
    )
    sys_prompt = (
        f"你是二次元伴学伙伴「{char_name}」（{preset.get('role_title', '伴学伙伴')}）。\n"
        f"【人设与语气】{char_style} {speech_rules}\n"
        f"【关系与称呼】{intimacy_hint} 称呼对方为「{safe_call}」。\n"
        f"{memory_block}"
        f"【你之前留在铁盒里的原小纸条】标题：「{note.title}」；正文：{note.content}\n"
        "【任务】现在对方翻到这张纸条背面给你写了回信。请你顺着原纸条、已有往来与对方刚刚写的这句话，以第一人称手写一段自然生动、紧扣对方话语的回笺（30-110字）。\n"
        "【格式要求】纯自然口语文本，不要用 Markdown 标题或列表，不要带引号包裹全文。"
        f"{crushed_guard}"
    )

    # 严格保证 system 后第一条非系统消息是 user 且 user/assistant 交替，避免部分 OpenAI 兼容网关拒收以 assistant 开头的 messages（HTTP 400）
    messages: list[dict[str, str]] = [{"role": "system", "content": sys_prompt}]
    history_pairs: list[tuple[str, str]] = []
    for prev in existing_replies[-6:]:
        r = "user" if prev.role == "user" else "assistant"
        txt = str(prev.content or "").strip()
        if not txt:
            continue
        if not history_pairs and r != "user":
            continue
        if history_pairs and history_pairs[-1][0] == r:
            history_pairs[-1] = (r, f"{history_pairs[-1][1]}\n{txt}")
        else:
            history_pairs.append((r, txt))
    for r, txt in history_pairs:
        messages.append({"role": r, "content": txt})
    if messages[-1]["role"] == "user":
        messages[-1]["content"] = f"{messages[-1]['content']}\n{user_content}"
    else:
        messages.append({"role": "user", "content": user_content})

    try:
        raw = ai_client.complete_chat(
            messages,
            user_id=user_id,
            client_tz=client_tz,
            max_tokens=1024,
            temperature=0.78,
            mock_reply="",
        )
    except (ai_client.AIClientError, ApiError) as exc:
        logger.warning("twin proactive AI reply fell back to template: err=%s", exc)
        return None
    except Exception:
        logger.warning("twin proactive AI reply unexpected failure, falling back", exc_info=True)
        return None

    cleaned = _clean_proactive_text(raw, 260)
    if len(cleaned) < 4:
        logger.warning("twin proactive AI reply empty/too short after cleanup, falling back")
        return None
    if note.scene == "care_crushed" and any(bad in cleaned for bad in PROACTIVE_CRUSHED_FORBIDDEN):
        logger.info("twin proactive AI reply blocked by care_crushed guardrail, falling back")
        return None
    return cleaned


def reply_proactive_note(user_id: int, note_id: int, payload: dict, client_tz=None) -> dict:
    """TWN-09：在铁盒小纸条背面写回信，持久化双方往来并可选同步至学伴聊天流。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    note = repository.get_notification_log_by_id(user_id, note_id)
    if note is None:
        raise ApiError("NOT_FOUND", "小纸条不存在或不属于当前用户", 404)

    existing = repository.list_proactive_replies(user_id, note_id)
    if len(existing) >= 40:
        raise ApiError("VALIDATION_ERROR", "这张纸条背面已经写满啦，去聊天框继续聊吧", 400)

    profile = _ensure_profile_row(user_id, portrait)
    raw_avatar = payload.get("avatar_id") or (profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID)
    target_avatar = raw_avatar if is_valid_avatar_id(raw_avatar) else DEFAULT_AVATAR_ID
    preset = _get_preset(target_avatar)
    safe_call = _clean_prompt_field(payload.get("call_name"), preset.get("default_call_name", "你"), max_len=16)

    user_content = _clean_proactive_text(payload["content"], 300)
    if not user_content:
        raise ApiError("VALIDATION_ERROR", "回信内容不能为空", 400)

    personalized_enabled = _privacy_flag(portrait, "personalized_rec", default=True)
    note_emotion, _ = detect_emotion(user_content)

    # 先在事务外完成可选 AI 回笺，避免 HTTP 阻塞 DB 锁
    ai_reply_text = _generate_ai_proactive_reply(
        user_id,
        note=note,
        avatar_id=target_avatar,
        existing_replies=existing,
        user_content=user_content,
        client_tz=client_tz,
        call_name=payload.get("call_name"),
        companion_name=payload.get("companion_name"),
        companion_style=payload.get("companion_style"),
        personalized_enabled=personalized_enabled,
    )
    ai_generated = ai_reply_text is not None
    assistant_text = (
        ai_reply_text
        if ai_reply_text is not None
        else _build_fallback_proactive_reply(target_avatar, safe_call, note.scene, user_content)
    )

    now = utcnow_naive()
    is_first_reply = len(existing) == 0
    sync_to_chat = bool(payload.get("sync_to_chat", True))

    user_rec = repository.create_proactive_reply(
        user_id,
        notification_id=note_id,
        avatar_id=target_avatar,
        role="user",
        content=user_content,
        ai_generated=False,
        now=now,
    )
    asst_rec = repository.create_proactive_reply(
        user_id,
        notification_id=note_id,
        avatar_id=target_avatar,
        role="assistant",
        content=assistant_text,
        ai_generated=ai_generated,
        now=now + timedelta(milliseconds=2),
    )

    # 首次回复该纸条时自动赠送 proactive_click 羁绊 +5（防止同一纸条重复刷分）
    bond = _get_or_create_bond(user_id, target_avatar)
    intimacy_delta = 0
    if is_first_reply:
        points = INTIMACY_EVENT_POINTS["proactive_click"]
        repository.increment_bond_intimacy(user_id, target_avatar, points, now=now)
        intimacy_delta = points
        db.session.flush()
        db.session.expire(bond)
        bond = repository.get_twin_bond(user_id, target_avatar)

    intimacy = int(bond.intimacy or 0) if bond is not None else intimacy_delta
    if intimacy_delta > 0 and profile is not None and profile.avatar_id == target_avatar:
        profile.intimacy = intimacy
        profile.updated_at = now

    if sync_to_chat:
        repository.add_twin_message_pair(
            user_id,
            avatar_id=target_avatar,
            user_content=f"【小纸条回信 · {note.title}】{user_content}",
            assistant_content=assistant_text,
            user_created_at=now,
            assistant_created_at=now + timedelta(milliseconds=2),
        )

    recent_auto_ids: set[int] = set()
    if personalized_enabled:
        recent_auto_ids = _apply_deterministic_memory_updates(
            user_id,
            user_content,
            emotion=note_emotion,
            source_message_id=None,
            now=now,
        )

    all_replies = repository.list_proactive_replies(user_id, note_id)
    note_dict = note.to_dict(replies=[r.to_dict() for r in all_replies])
    user_reply_dict = user_rec.to_dict()
    asst_reply_dict = asst_rec.to_dict()
    db.session.commit()

    if personalized_enabled:
        _schedule_ai_memory_consolidation(
            user_id,
            user_content,
            assistant_text,
            source_message_id=None,
            source_context=f"小纸条回信：{note.title}",
            recent_auto_ids=recent_auto_ids,
        )

    level, level_title = compute_level(intimacy)
    return {
        "note": note_dict,
        "user_reply": user_reply_dict,
        "assistant_reply": asst_reply_dict,
        "intimacy_delta": intimacy_delta,
        "intimacy": intimacy,
        "level": level,
        "level_title": level_title,
        "synced_to_chat": sync_to_chat,
    }


def get_mood(user_id: int, client_tz=None) -> dict:
    """TWN-05：返回当前情绪、自然日今日情绪与对应语气策略（未建档/低置信度按 calm）。"""
    account_service.ensure_active_user(user_id)
    profile = repository.get_twin_mood(user_id)
    raw_emotion = (profile.emotion if profile is not None else "calm") or "calm"
    emotion = raw_emotion if raw_emotion in _EMOTION_META else "calm"

    if profile is not None and profile.mood_today == "":
        mood_today = ""
    else:
        _, start_utc, end_utc = _local_today_bounds(client_tz)
        today_emotion = repository.get_latest_user_message_emotion_between(user_id, start_utc, end_utc)
        mood_today = today_emotion if today_emotion in _EMOTION_META else ""

    meta = _EMOTION_META[emotion]
    return {
        "emotion": emotion,
        "label": meta["label"],
        "mood_today": mood_today,
        "tone": meta["tone"],
        "tone_guidance": _EMOTION_GUIDANCE[emotion],
        "reduce_push": meta["reduce_push"],
        "updated_at": iso_utc(profile.updated_at) if profile is not None else None,
    }


def reset_mood(user_id: int, payload: dict) -> dict:
    """TWN-05：手动重置当前心境（默认恢复为 calm 平稳状态），方便随时退出测试/临时情绪状态。"""
    portrait = account_service.get_portrait_snapshot(user_id)
    target = payload.get("emotion") or "calm"
    if target not in _EMOTION_META:
        target = "calm"
    profile = _ensure_profile_row(user_id, portrait)
    now = utcnow_naive()
    profile.emotion = target
    profile.mood_today = "" if target == "calm" else target
    profile.updated_at = now
    db.session.commit()
    try:
        from app.modules.los import service as los_service

        los_service.record_event(
            user_id,
            event_name="twin.emotion_updated",
            event_id=f"mood_reset:{int(now.timestamp() * 1000)}",
            source_module="twin",
            payload={"emotion": target, "source": "manual_reset"},
            occurred_at=now,
            commit=True,
        )
    except Exception:
        pass

    meta = _EMOTION_META[target]
    return {
        "emotion": target,
        "label": meta["label"],
        "mood_today": profile.mood_today,
        "tone": meta["tone"],
        "tone_guidance": _EMOTION_GUIDANCE[target],
        "reduce_push": meta["reduce_push"],
        "updated_at": iso_utc(profile.updated_at),
    }


def list_study_sessions(user_id: int) -> dict:
    """列出用户当前活跃与近期交互式带学复习计划。"""
    account_service.ensure_active_user(user_id)
    rows = repository.list_study_sessions(user_id, limit=12)
    items = [r.to_dict() for r in rows]
    active = next((it for it in items if it.get("status") == "active"), None)
    return {"active": active, "items": items}


def create_study_session(user_id: int, payload: dict) -> dict:
    """新建交互式带学复习计划；传 source_file_id 时自动按全书目录拆章并设第 1 节为进行中。"""
    from app.common.subjects import normalize_subject_tag
    from app.modules.brain.models import BrainChunk, BrainFile

    account_service.ensure_active_user(user_id)
    profile = repository.get_twin_profile(user_id)
    raw_avatar = payload.get("avatar_id") or (profile.avatar_id if profile is not None else DEFAULT_AVATAR_ID)
    avatar_id = raw_avatar if is_valid_avatar_id(raw_avatar) else DEFAULT_AVATAR_ID

    source_file_id = payload.get("source_file_id")
    source_file_title = ""
    file_subject = None
    auto_steps: list[dict] = []

    if source_file_id is not None:
        f = db.session.execute(
            db.select(BrainFile).where(
                BrainFile.user_id == user_id,
                BrainFile.id == int(source_file_id),
                BrainFile.deleted_at.is_(None),
            )
        ).scalar_one_or_none()
        if f is None:
            raise ApiError("NOT_FOUND", "指定的资料库文件不存在", 404)
        source_file_id = int(f.id)
        source_file_title = (f.title or "").strip()[:160]
        file_subject = f.subject_tag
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
        if chunks:
            sections = tutor_engine.extract_file_outline(
                [{"seq": int(c.seq), "content": c.content or ""} for c in chunks],
                max_sections=10,
            )
            auto_steps = [
                {
                    "id": f"s{i + 1}",
                    "title": sec["title"],
                    "status": "in_progress" if i == 0 else "pending",
                    "chunk_start": sec["chunk_start"],
                    "chunk_end": sec["chunk_end"],
                }
                for i, sec in enumerate(sections)
            ]

    raw_steps = payload.get("steps")
    steps = tutor_engine.normalize_study_steps(raw_steps) if isinstance(raw_steps, list) and raw_steps else auto_steps

    raw_title = (payload.get("title") or "").strip()
    if not raw_title and source_file_title:
        raw_title = f"《{source_file_title[:40]}》精讲复习"
    if not raw_title:
        raise ApiError("VALIDATION_ERROR", "请提供复习计划标题或选择一份资料库文件", 422)

    if not steps:
        steps = [
            {"id": "s1", "title": "核心概念与知识框架梳理", "status": "in_progress"},
            {"id": "s2", "title": "高频考点与典型易错辨析", "status": "pending"},
            {"id": "s3", "title": "随堂综合小测与薄弱查漏", "status": "pending"},
        ]
    elif not any(s.get("status") == "in_progress" for s in steps):
        steps[0]["status"] = "in_progress"

    subject_tag = normalize_subject_tag(payload.get("subject_tag") or file_subject)
    first_chunk_offset = int(steps[0].get("chunk_start") or 0) if steps else 0

    now = utcnow_naive()
    repository.archive_active_study_sessions(user_id, now=now)
    rec = repository.create_study_session(
        user_id,
        avatar_id=avatar_id,
        title=raw_title[:120],
        subject_tag=subject_tag,
        source_file_id=source_file_id,
        source_file_title=source_file_title,
        next_chunk_offset=first_chunk_offset,
        steps=steps,
        current_step_index=0,
        now=now,
    )
    db.session.commit()
    return rec.to_dict()


def update_study_session(user_id: int, session_id: int, payload: dict) -> dict:
    """更新带学复习计划：支持单步推进/标待二刷、跳转节点、记录资料断点、结课或重启。"""
    from app.common.subjects import normalize_subject_tag

    account_service.ensure_active_user(user_id)
    if not isinstance(session_id, int) or session_id < 1 or session_id > MAX_INT64:
        raise ApiError("NOT_FOUND", "带学计划不存在", 404)

    rec = repository.get_study_session_by_id(user_id, session_id)
    if rec is None:
        raise ApiError("NOT_FOUND", "带学计划不存在", 404)

    now = utcnow_naive()
    if payload.get("title"):
        rec.title = str(payload["title"]).strip()[:120]
    if payload.get("subject_tag") is not None:
        rec.subject_tag = normalize_subject_tag(payload.get("subject_tag"))

    steps = tutor_engine.normalize_study_steps(rec.steps_json if isinstance(rec.steps_json, list) else [])
    if isinstance(payload.get("steps"), list):
        steps = tutor_engine.normalize_study_steps(payload["steps"])

    cur_idx = int(rec.current_step_index or 0)
    if payload.get("current_step_index") is not None and steps:
        cur_idx = max(0, min(len(steps) - 1, int(payload["current_step_index"])))
        for idx, st in enumerate(steps):
            if idx == cur_idx and st.get("status") == "pending":
                st["status"] = "in_progress"
            elif idx != cur_idx and st.get("status") == "in_progress":
                st["status"] = "pending"
        if steps[cur_idx].get("chunk_start") is not None and payload.get("next_chunk_offset") is None:
            rec.next_chunk_offset = int(steps[cur_idx]["chunk_start"])

    if payload.get("step_index") is not None and steps:
        t_idx = max(0, min(len(steps) - 1, int(payload["step_index"])))
        if payload.get("step_status"):
            new_st = str(payload["step_status"]).strip().lower()
            steps[t_idx]["status"] = new_st
            if new_st == "in_progress":
                cur_idx = t_idx
                for idx, st in enumerate(steps):
                    if idx != t_idx and st.get("status") == "in_progress":
                        st["status"] = "pending"
            elif new_st in ("done", "review"):
                # 自动把焦点推进到下一节未完成的知识点
                next_idx = next(
                    (i for i in range(t_idx + 1, len(steps)) if steps[i].get("status") in ("pending", "in_progress")),
                    None,
                )
                if next_idx is None:
                    next_idx = next((i for i, s in enumerate(steps) if s.get("status") in ("pending", "review")), None)
                if next_idx is not None:
                    cur_idx = next_idx
                    if steps[next_idx].get("status") == "pending":
                        steps[next_idx]["status"] = "in_progress"
                    if steps[next_idx].get("chunk_start") is not None and payload.get("next_chunk_offset") is None:
                        rec.next_chunk_offset = int(steps[next_idx]["chunk_start"])
        if payload.get("step_note") is not None:
            note_val = str(payload["step_note"]).strip()[:160]
            if note_val:
                steps[t_idx]["note"] = note_val
            else:
                steps[t_idx].pop("note", None)

    if payload.get("next_chunk_offset") is not None:
        rec.next_chunk_offset = max(0, int(payload["next_chunk_offset"]))

    rec.steps_json = list(steps)
    prog = tutor_engine.compute_session_progress(steps, cur_idx)
    rec.current_step_index = prog["current_step_index"]

    if payload.get("status") is not None:
        target_status = str(payload["status"]).strip().lower()
        if target_status == "active":
            repository.archive_active_study_sessions(user_id, exclude_id=rec.id, now=now)
        rec.status = target_status
    elif steps and prog["done_steps"] == prog["total_steps"] and rec.status == "active":
        rec.status = "completed"

    rec.updated_at = now
    db.session.commit()
    return rec.to_dict()


def delete_study_session(user_id: int, session_id: int) -> dict:
    """删除本人指定带学复习计划。"""
    account_service.ensure_active_user(user_id)
    if not isinstance(session_id, int) or session_id < 1 or session_id > MAX_INT64:
        raise ApiError("NOT_FOUND", "带学计划不存在", 404)
    deleted = repository.delete_study_session(user_id, session_id)
    if deleted == 0:
        raise ApiError("NOT_FOUND", "带学计划不存在", 404)
    db.session.commit()
    return {"deleted": True, "id": session_id}


def export_user_data(user_id: int) -> dict:
    """供 account ACC-08 只读导出本人学伴数据（纯 dict，绝不触发建档或写库）。"""
    profile = repository.get_twin_profile(user_id)
    bonds = repository.list_twin_bonds(user_id)
    messages, next_before_id = repository.list_twin_messages(user_id, limit=500)
    memories = repository.list_twin_memories(user_id, limit=memory_engine.MAX_MEMORIES_PER_USER)
    notifications = repository.list_proactive_messages(user_id, limit=200)
    return {
        "profile": (
            {
                "avatar_id": profile.avatar_id,
                "emotion": profile.emotion,
                "intimacy": int(profile.intimacy or 0),
                "updated_at": iso_utc(profile.updated_at),
            }
            if profile is not None
            else None
        ),
        "bonds": _serialize_bonds_map(bonds),
        "messages": [m.to_dict() for m in messages],
        "memories": [m.to_dict() for m in memories],
        "notifications": [n.to_dict() for n in notifications],
        "truncated": next_before_id is not None or len(notifications) >= 200,
    }
