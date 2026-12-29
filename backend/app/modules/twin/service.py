"""twin 服务层：全部 10 个端点（TWN-01~08，含 V0.3 长期记忆检索/管理与主动关怀）已实现。"""

from datetime import datetime, timedelta, timezone
import re

from sqlalchemy.exc import IntegrityError

from app.common import ai_client
from app.common.errors import ApiError
from app.common.response import iso_utc
from app.common.streaming import ndjson_delta, ndjson_done
from app.extensions import db
from app.modules.account import service as account_service
from app.modules.twin import memory as memory_engine
from app.modules.twin import repository
from app.modules.twin.models import utcnow_naive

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
TWIN_CHAT_MAX_TOKENS = 2048
TWIN_MEMORY_CHAT_TOP_K = 5
PROACTIVE_DAILY_LIMIT = 2
PROACTIVE_COOLDOWN_HOURS = 24
PROACTIVE_INACTIVE_HOURS = 24
PROACTIVE_ACTIVE_START_MINUTE = 7 * 60 + 30   # 07:30
PROACTIVE_ACTIVE_END_MINUTE = 22 * 60 + 30    # 22:30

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
    "chat": "【情景：轻松闲聊】像真正的二次元挚友一样自然聊几句，放松紧绷的神经。",
}

_INTIMACY_TONE_HINTS = {
    1: "你们刚认识不久，语气保持自然礼貌与角色鲜明特征，带有一点初识的青涩距离感。",
    2: "你们已经是默契学习搭子，语气熟稔轻松，会自然提起彼此的小习惯。",
    3: "你们是并肩作战的亲密伙伴，话语里藏着明显的偏爱与默契，会主动关心对方的状态。",
    4: "你们已达成最高羁绊「星夜共约」，彼此无比信任，说话温柔笃定又带着独一份的专属亲近感。",
}

INTIMACY_EVENT_POINTS = {
    "chat": 2,
    "daily_login": 3,
    "proactive_click": 5,
}

INTIMACY_LEVELS = (
    (120, 4, "灵魂学伴"),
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

    system_prompt = (
        f"你正在扮演二次元伴学角色「{char_name}」（设定：{char_title}）。\n"
        f"性格与灵魂：{char_style}\n"
        f"说话习惯：{speech_rules}\n"
        f"羁绊关系（Lv.{intimacy_level}）：{intimacy_hint} 平时请称呼对方为「{call_name}」。\n"
        f"对方画像：备考/学习目标={goal}；习惯={habits}；薄弱点={weakness}。\n"
        f"{study_block}\n"
        f"当前情绪与策略（{emotion}）：{tone_guidance}\n"
        f"{scene_hint}\n"
        f"{memory_block}"
        "回复准则：\n"
        "1. 始终保持鲜活的二次元角色感，可在句首偶尔加一句简短自然的神态动作（用中文圆括号包裹，如（轻叹了一口气）），不要过度刷屏。\n"
        "2. 既要有情绪陪伴感，也要真的帮到学习——给出具体、可落地的小步骤，杜绝空泛说教。\n"
        "3. 篇幅自然精炼，避免长篇大论。"
    )
    messages = [{"role": "system", "content": system_prompt}]
    for item in history_items:
        role = item.get("role")
        text = item.get("content")
        if role in ("user", "assistant") and text:
            messages.append({"role": role, "content": text})
    messages.append({"role": "user", "content": content})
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

    # TWN-04：仅在 personalized_rec 开启时召回相关长期记忆，并在释放 DB 连接前转成纯 dict
    personalized_enabled = _privacy_flag(portrait, "personalized_rec", default=True)
    recalled_memories: list[dict] = []
    if personalized_enabled:
        all_memories = repository.list_twin_memories(user_id, limit=memory_engine.MAX_MEMORIES_PER_USER)
        hits = memory_engine.rank_memories(content, all_memories, top_k=TWIN_MEMORY_CHAT_TOP_K)
        recalled_memories = [
            {"memory_type": mem.memory_type, "content": mem.content}
            for mem, _ in hits
        ]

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

    # 立即触发单用户日额度校验（超限抛 429，在流开始前返回标准 HTTP 429）
    user_ts = utcnow_naive()
    chunk_iter = ai_client.stream_chat(
        llm_messages,
        user_id=user_id,
        client_tz=client_tz,
        mock_reply=mock_reply,
        max_tokens=TWIN_CHAT_MAX_TOKENS,
    )

    def _events():
        collected = []
        for delta in chunk_iter:
            if not delta:
                continue
            collected.append(delta)
            yield ndjson_delta(delta)

        full_reply = "".join(collected).strip()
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
            if personalized_enabled:
                for mem_type, mem_text in memory_engine.extract_memory_candidates(content, emotion=emotion):
                    repository.upsert_twin_memory(
                        user_id,
                        memory_type=mem_type,
                        content=mem_text,
                        content_hash=memory_engine.memory_content_hash(mem_text),
                        source_message_id=user_msg.id,
                        max_items=memory_engine.MAX_MEMORIES_PER_USER,
                        now=assistant_ts,
                    )
            db.session.commit()
            user_dict = user_msg.to_dict()
            assistant_dict = assistant_msg.to_dict()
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

        yield ndjson_done(
            {
                "user_message": user_dict,
                "message": assistant_dict,
            }
        )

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


def list_proactive(user_id: int, client_tz=None, *, now_utc: datetime | None = None) -> dict:
    """TWN-06：主动关怀消息列表（懒评估 + push_enabled 开关 + 本地 07:30-22:30 静默 + 日上限 2 条 + 同类 24h 冷却）。"""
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

    if minutes_of_day < PROACTIVE_ACTIVE_START_MINUTE or minutes_of_day >= PROACTIVE_ACTIVE_END_MINUTE:
        items = repository.list_proactive_messages(user_id, limit=20)
        return {
            "items": [item.to_dict() for item in items],
            "push_enabled": True,
            "suppressed_reason": "quiet_hours",
        }

    profile = repository.get_twin_profile(user_id)
    latest_msg_at = repository.get_latest_message_time(user_id)
    if _evaluate_proactive_candidate(portrait, profile, latest_msg_at, utc_now) is None:
        items = repository.list_proactive_messages(user_id, limit=20)
        return {
            "items": [item.to_dict() for item in items],
            "push_enabled": True,
            "suppressed_reason": "no_trigger",
        }

    # 确保 twin_profile 存在并开启新事务加行锁串行化同用户并发拉取，在锁内重读最新状态防过期或双击重发
    _ensure_profile_row(user_id, portrait)
    db.session.commit()

    suppressed_reason = None
    window_start = utc_now - timedelta(hours=PROACTIVE_COOLDOWN_HOURS)
    try:
        locked_profile = repository.get_twin_profile(user_id, for_update=True)
        latest_msg_at = repository.get_latest_message_time(user_id)
        candidate = _evaluate_proactive_candidate(portrait, locked_profile, latest_msg_at, utc_now)
        if candidate is None:
            suppressed_reason = "no_trigger"
        else:
            scene, title, content = candidate
            day_cnt = repository.count_notifications_for_day(user_id, local_date)
            rolling_cnt = repository.count_notifications_since(user_id, window_start)
            if day_cnt >= PROACTIVE_DAILY_LIMIT or rolling_cnt >= PROACTIVE_DAILY_LIMIT:
                suppressed_reason = "daily_limit"
            elif repository.has_recent_notification_for_scene(user_id, scene, window_start):
                suppressed_reason = "cooldown"
            else:
                repository.create_notification_log(
                    user_id,
                    scene=scene,
                    title=title,
                    content=content,
                    local_date=local_date,
                    status="delivered",
                    now=utc_now,
                )
        items = repository.list_proactive_messages(user_id, limit=20)
        serialized = [item.to_dict() for item in items]
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise

    return {
        "items": serialized,
        "push_enabled": True,
        "suppressed_reason": suppressed_reason,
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
