"""LOS-03 / LOS-04 / LOS-07 纯 Python 规则引擎、防打扰护栏常量与 AI 增强结果严格校验器。

架构约束：
- 本文件零数据库副作用，所有规则与解析均可纯单测覆验证；
- 护栏策略（经桌面端确认）：疲惫护栏最高优先级开启 + 不限夜间静默 + 日上限 5 条 + 忽略冷却 12h + 稍后/采纳冷却 2h；
- AI 增强严格限定在规则产出的合法候选项集合内，绝不凭空编造规则编码、数字或突破情绪保护词库。
"""

import json
import re

LOS_SIGNAL_MODULES = ("timer", "twin", "brain", "solve", "palace")
LOS_FEEDBACK_ACTIONS = ("accepted", "snoozed", "dismissed")

DAILY_SIGNAL_LIMIT = 10
DISMISS_COOLDOWN_HOURS = 12
SNOOZE_COOLDOWN_HOURS = 2
ACCEPT_COOLDOWN_HOURS = 2
SIGNAL_TTL_HOURS = 24
QUIET_HOURS_ENABLED = False

STALE_PALACE_DAYS = 3
CHAT_GAP_HOURS = 48
ADOPTION_WINDOW_DAYS = 30
CRUSHED_STALENESS_HOURS = 48

HIGH_PRESSURE_RULES = frozenset(
    {
        "flashcards_due",
        "wrongs_backlog",
        "focus_interrupt_high",
        "palace_stale_review",
    }
)

# 处于疲惫保护（crushed）状态时，AI 文案绝对不允许夹带的高压催促词
CRUSHED_FORBIDDEN_WORDS = (
    "刷题",
    "刷错题",
    "打卡",
    "抓紧",
    "赶紧",
    "必须",
    "拖延",
    "偷懒",
    "快学",
    "冲刺",
    "欠账",
    "硬扛",
    "别歇",
)

_CONTROL_CHAR_RE = re.compile(r"[\r\n\t\x00-\x1f\x7f]+")
_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)


def _clean_text(raw, max_len: int) -> str:
    if not isinstance(raw, str):
        return ""
    cleaned = " ".join(_CONTROL_CHAR_RE.sub(" ", raw).split()).strip()
    if len(cleaned) > max_len:
        cleaned = cleaned[: max_len - 1].rstrip("，、； ") + "…"
    return cleaned


def _contains_crushed_forbidden(text: str) -> bool:
    return any(word in text for word in CRUSHED_FORBIDDEN_WORDS)


_SHORT_COMPANION_NAMES = {
    "柳木诗梦": "诗梦",
    "柳木叶梦": "叶梦",
    "鸿纱由美": "由美",
    "斯卡蕾特": "斯卡蕾特",
}


def _short_companion_name(name: str) -> str:
    cleaned = _clean_text(name, 12)
    if not cleaned:
        return "学伴"
    if cleaned in _SHORT_COMPANION_NAMES:
        return _SHORT_COMPANION_NAMES[cleaned]
    return cleaned[:4]


_RULE_LABEL_MAP = {
    "flashcards_due": "闪卡复习",
    "wrongs_backlog": "错题攻克",
    "focus_interrupt_high": "短番茄调整",
    "palace_stale_review": "宫殿巡礼",
    "twin_anxious_checkin": "学伴拆任务",
    "twin_rhythm_checkin": "学伴排节奏",
    "emotion_care_chat": "疲惫安抚",
    "emotion_light_warmup": "轻热身番茄",
}

PREFERENCE_MIN_FOCUS_SAMPLES = 3
PREFERENCE_WEIGHT_PRIOR = 2.0
PREFERENCE_WEIGHT_SCALE = 22.0
PREFERENCE_WEIGHT_CLAMP = 16


def compute_preference_profile(
    feedback_by_rule: dict[str, dict[str, int]] | None,
    focus_sessions_30d: list[dict] | None,
    *,
    enabled: bool = True,
) -> dict:
    """偏好权重自学习引擎（纯函数）：
    1. 基于近 30 天各规则的 accepted / snoozed / dismissed 历史，采用拉普拉斯平滑计算每条规则的优先级偏移 [-16, +16]；
    2. 基于近 30 天番茄钟完成率与中断情况，自动学习用户最稳的理想专注时长（preferred_focus_min）；
    3. 关闭 personalized_rec 时自动归零停用，绝不强行记忆偏好。
    """
    if not enabled:
        return {
            "active": False,
            "rule_weights": {},
            "preferred_focus_min": None,
            "preferred_rules": [],
            "avoided_rules": [],
            "sample_feedback": 0,
            "sample_focus": 0,
            "summary": "",
        }

    rule_weights: dict[str, int] = {}
    sample_feedback = 0
    for code, counts in (feedback_by_rule or {}).items():
        if not isinstance(counts, dict):
            continue
        acc = max(int(counts.get("accepted") or 0), 0)
        snz = max(int(counts.get("snoozed") or 0), 0)
        dis = max(int(counts.get("dismissed") or 0), 0)
        total = acc + snz + dis
        if total <= 0:
            continue
        sample_feedback += total
        net = acc * 1.0 - dis * 0.85 - snz * 0.2
        raw_delta = (net / (total + PREFERENCE_WEIGHT_PRIOR)) * PREFERENCE_WEIGHT_SCALE
        delta = int(round(max(-PREFERENCE_WEIGHT_CLAMP, min(PREFERENCE_WEIGHT_CLAMP, raw_delta))))
        if delta != 0:
            rule_weights[str(code)] = delta

    # 专注时长偏好学习：统计不同 planned_min 档位的顺畅完成得分
    bucket_scores: dict[int, float] = {}
    bucket_counts: dict[int, int] = {}
    completed_samples = 0
    for sess in focus_sessions_30d or []:
        if not isinstance(sess, dict):
            continue
        planned_min = int(sess.get("planned_min") or 0)
        if planned_min < 10 or planned_min > 60:
            continue
        snapped = max(10, min(60, int(round(planned_min / 5.0) * 5)))
        status = str(sess.get("status") or "").lower()
        interrupted = bool(sess.get("interrupted", False))
        if status == "completed":
            completed_samples += 1
            score = 0.5 if interrupted else 1.5
        elif status == "aborted":
            score = -0.8
        else:
            continue
        bucket_scores[snapped] = bucket_scores.get(snapped, 0.0) + score
        bucket_counts[snapped] = bucket_counts.get(snapped, 0) + 1

    preferred_focus_min: int | None = None
    if completed_samples >= PREFERENCE_MIN_FOCUS_SAMPLES and bucket_scores:
        best_min, best_score = max(
            bucket_scores.items(),
            key=lambda kv: (kv[1], bucket_counts.get(kv[0], 0), -abs(kv[0] - 25)),
        )
        if best_score > 0:
            preferred_focus_min = int(best_min)

    preferred_rules = [
        _RULE_LABEL_MAP.get(code, code)
        for code, delta in sorted(rule_weights.items(), key=lambda kv: (-kv[1], kv[0]))
        if delta >= 4
    ][:2]
    avoided_rules = [
        _RULE_LABEL_MAP.get(code, code)
        for code, delta in sorted(rule_weights.items(), key=lambda kv: (kv[1], kv[0]))
        if delta <= -4
    ][:2]

    summary_parts: list[str] = []
    if preferred_focus_min is not None:
        summary_parts.append(f"常稳 {preferred_focus_min} 分钟番茄")
    if preferred_rules:
        summary_parts.append(f"偏爱{'/'.join(preferred_rules)}")
    if avoided_rules and len(summary_parts) < 2:
        summary_parts.append(f"少推{'/'.join(avoided_rules)}")

    active = bool(rule_weights or preferred_focus_min is not None)
    return {
        "active": active,
        "rule_weights": rule_weights,
        "preferred_focus_min": preferred_focus_min,
        "preferred_rules": preferred_rules,
        "avoided_rules": avoided_rules,
        "sample_feedback": sample_feedback,
        "sample_focus": completed_samples,
        "summary": " · ".join(summary_parts),
    }


def evaluate_rules(facts: dict, *, preferences: dict | None = None) -> tuple[list[dict], dict]:
    """LOS-03 + LOS-07 规则评估引擎：基于只读跨模块事实与自学习偏好权重生成候选建议列表与护栏摘要。"""
    current_emotion = str(facts.get("current_emotion") or "calm").strip().lower()
    if current_emotion not in ("calm", "happy", "anxious", "crushed"):
        current_emotion = "calm"

    companion_short = _short_companion_name(str(facts.get("companion_name") or ""))

    due_flashcards = max(int(facts.get("due_flashcards") or 0), 0)
    due_top_subject = _clean_text(str(facts.get("due_flashcards_top_subject") or ""), 24)
    due_top_count = max(int(facts.get("due_flashcards_top_count") or 0), 0)

    total_wrongs = max(int(facts.get("total_unmastered_wrongs") or 0), 0)
    top_wrong_subject = _clean_text(str(facts.get("top_wrong_subject") or ""), 24) or "未分类"
    top_wrong_count = max(int(facts.get("top_wrong_count") or 0), 0)
    top_wrong_new = max(int(facts.get("top_wrong_new_count") or 0), 0)

    recent_focus_count = max(int(facts.get("recent_focus_count") or 0), 0)
    disrupted_focus_count = max(int(facts.get("disrupted_focus_count") or 0), 0)
    total_interrupts = max(int(facts.get("total_recent_interrupts") or 0), 0)
    latest_interrupts = max(int(facts.get("latest_session_interrupts") or 0), 0)
    avg_planned_min = max(int(facts.get("avg_planned_min") or 25), 5)
    recent_focus_subject = _clean_text(str(facts.get("recent_focus_subject") or ""), 24)

    stale_palace_count = max(int(facts.get("stale_palace_count") or 0), 0)
    stale_palace_days = max(int(facts.get("stale_palace_days") or 0), 0)
    stale_room_theme = _clean_text(str(facts.get("stale_palace_room_theme") or "library"), 32) or "library"
    stale_room_name = _clean_text(str(facts.get("stale_palace_room_name") or ""), 32)
    stale_item_id = facts.get("stale_palace_item_id")
    stale_item_name = _clean_text(str(facts.get("stale_palace_item_name") or ""), 32)

    has_study_activity = bool(facts.get("has_study_activity", False))
    hours_since_chat = facts.get("hours_since_last_chat")

    normal_candidates: list[dict] = []

    # 规则 1：到期闪卡积压 → 推智脑刷卡
    if due_flashcards >= 1:
        priority = 88 if due_flashcards >= 10 else (80 if due_flashcards >= 3 else 66)
        subj_note = f"（{due_top_subject}占 {due_top_count} 张）" if (due_top_subject and due_top_count > 0) else ""
        est_min = max(2, min(10, (due_flashcards + 1) // 2))
        normal_candidates.append(
            {
                "rule_code": "flashcards_due",
                "target_module": "brain",
                "priority": priority,
                "title": f"{due_flashcards} 张到期闪卡待巩固",
                "reason": f"智脑里有 {due_flashcards} 张 SM-2 闪卡已到复习窗口{subj_note}，花约 {est_min} 分钟快速过一遍记忆留存最高。",
                "action_label": "去智脑刷卡",
                "action_payload": {
                    "tab": "flashcards",
                    "due_only": True,
                    "due_count": due_flashcards,
                    "subject_tag": due_top_subject,
                },
            }
        )

    # 规则 2：某科未掌握错题积压 → 推解题室定向攻克
    if top_wrong_count >= 2 or total_wrongs >= 3:
        priority = 86 if top_wrong_count >= 5 else (78 if top_wrong_count >= 3 else 70)
        short_subj = top_wrong_subject[:8]
        status_hint = "待复习" if top_wrong_new > 0 else "未掌握"
        normal_candidates.append(
            {
                "rule_code": "wrongs_backlog",
                "target_module": "solve",
                "priority": priority,
                "title": f"{short_subj}有 {top_wrong_count} 道错题未吃透",
                "reason": f"错题本里「{top_wrong_subject}」积压了 {top_wrong_count} 道{status_hint}题（共 {total_wrongs} 道未掌握），挑 1–2 道走一遍变式复盘最提分。",
                "action_label": f"攻克{short_subj}错题"[:16],
                "action_payload": {
                    "tab": "wrongs",
                    "subject_tag": top_wrong_subject,
                    "review_status": "new" if top_wrong_new > 0 else "",
                    "unmastered_count": top_wrong_count,
                    "total_unmastered": total_wrongs,
                },
            }
        )

    # 规则 3：连续专注中断偏高 / 放弃偏多 → 推缩短番茄时长（结合偏好学习到的理想专注时长自适应）
    pref_focus_min = (
        int(preferences["preferred_focus_min"])
        if isinstance(preferences, dict) and preferences.get("active") and preferences.get("preferred_focus_min")
        else None
    )
    if (recent_focus_count >= 2 and (disrupted_focus_count >= 2 or total_interrupts >= 3)) or latest_interrupts >= 3:
        if pref_focus_min is not None and 10 <= pref_focus_min <= 25:
            suggested_min = pref_focus_min
            pref_hint = f"（结合你平时完成度最高的 {pref_focus_min} 分钟节奏）"
        else:
            suggested_min = 15 if avg_planned_min <= 25 else 20
            pref_hint = ""
        priority = 82 if (disrupted_focus_count >= 3 or total_interrupts >= 5) else 74
        subj_tip = f"（最近主攻 {recent_focus_subject}）" if recent_focus_subject else ""
        normal_candidates.append(
            {
                "rule_code": "focus_interrupt_high",
                "target_module": "timer",
                "priority": priority,
                "title": f"试试 {suggested_min} 分钟短番茄找回手感",
                "reason": f"近期专注中断/提前结束偏多（近 {max(recent_focus_count, 1)} 轮中断 {total_interrupts} 次、波动 {disrupted_focus_count} 次）{subj_tip}{pref_hint}，先缩短单轮时长更容易进入心流。",
                "action_label": f"预设 {suggested_min} 分钟番茄",
                "action_payload": {
                    "mode": "pomodoro",
                    "planned_min": suggested_min,
                    "subject_tag": recent_focus_subject,
                    "disrupted_sessions": disrupted_focus_count,
                    "total_interrupts": total_interrupts,
                },
            }
        )

    # 规则 4：宫殿藏书久未翻阅 → 推记忆宫殿漫步复习
    if stale_palace_count >= 1 and stale_palace_days >= STALE_PALACE_DAYS:
        priority = 72 if stale_palace_days >= 7 else 64
        loc_desc = f"「{stale_room_name}」里的「{stale_item_name}」" if (stale_room_name and stale_item_name) else "记忆宫殿藏书"
        normal_candidates.append(
            {
                "rule_code": "palace_stale_review",
                "target_module": "palace",
                "priority": priority,
                "title": f"宫殿有 {stale_palace_count} 处藏书逾 {stale_palace_days} 天未翻阅",
                "reason": f"{loc_desc}已经 {stale_palace_days} 天没回访了，沿着空间路线轻扫一圈能迅速唤醒长时记忆锚点。",
                "action_label": "漫步记忆宫殿",
                "action_payload": {
                    "action": "tour",
                    "room_theme": stale_room_theme,
                    "item_id": stale_item_id,
                    "item_name": stale_item_name,
                    "stale_count": stale_palace_count,
                    "stale_days": stale_palace_days,
                },
            }
        )

    # 规则 5：学伴状态联动（焦虑稳心拆任务 / 久未沟通复盘进度）
    if current_emotion == "anxious":
        normal_candidates.append(
            {
                "rule_code": "twin_anxious_checkin",
                "target_module": "twin",
                "priority": 84,
                "title": f"让{companion_short}帮你把任务拆轻一点",
                "reason": "近期状态略感焦虑，与其盯着大目标发愁，不如先找学伴把接下来最值钱的 2 小步理顺。",
                "action_label": f"找{companion_short}拆任务"[:16],
                "action_payload": {
                    "quick_scene": "plan",
                    "prefill": "最近有点焦虑卡壳，帮我把接下来最值得做的 2 件小事拆轻松点吧。",
                },
            }
        )
    elif has_study_activity and (hours_since_chat is None or float(hours_since_chat) >= CHAT_GAP_HOURS):
        gap_txt = f"已经 {int(hours_since_chat // 24)} 天没和{companion_short}复盘了" if hours_since_chat is not None else f"还没和{companion_short}同步过近期学习节奏"
        normal_candidates.append(
            {
                "rule_code": "twin_rhythm_checkin",
                "target_module": "twin",
                "priority": 58,
                "title": f"和{companion_short}对齐一下今日优先级",
                "reason": f"{gap_txt}，花两分钟聊一聊当下最想推进的一科，让学伴帮你排个顺手节奏。",
                "action_label": f"和{companion_short}聊节奏"[:16],
                "action_payload": {
                    "quick_scene": "plan",
                    "prefill": "结合我最近的学习进度，帮我梳理一下今天最顺手的复习优先级吧。",
                },
            }
        )

    # 最高优先级护栏：疲惫/崩溃保护（crushed）—— 抑制高压催促，改推温和安抚 + 15 分钟无压力轻热身
    if current_emotion == "crushed":
        suppressed_count = sum(1 for c in normal_candidates if c["rule_code"] in HIGH_PRESSURE_RULES)
        gentle_candidates = [
            {
                "rule_code": "emotion_care_chat",
                "target_module": "twin",
                "priority": 100,
                "title": f"先歇口气，和{companion_short}聊 2 分钟",
                "reason": "感受到你最近有点疲惫，已自动收起高压复习提醒；不用勉强自己，先找学伴说两句话缓一缓就好。",
                "action_label": f"找{companion_short}聊 2 分钟"[:16],
                "action_payload": {
                    "quick_scene": "comfort",
                    "prefill": "今天感觉有点累，不想硬撑了，陪我轻轻松松聊两分钟吧…",
                    "gentle": True,
                },
            },
            {
                "rule_code": "emotion_light_warmup",
                "target_module": "timer",
                "priority": 92,
                "title": "15 分钟无压力轻热身",
                "reason": "如果缓过来后还想随便翻翻书，用一个 15 分钟短番茄当轻热身就好，随时可以停下休息。",
                "action_label": "预设 15 分钟轻热身",
                "action_payload": {
                    "mode": "pomodoro",
                    "planned_min": 15,
                    "subject_tag": recent_focus_subject,
                    "gentle": True,
                },
            },
        ]
        return gentle_candidates, {
            "emotion_guard_active": True,
            "suppressed_count": suppressed_count,
        }

    # 偏好权重自学习调权（严禁突破疲惫保护，只调整正常候选相对优先级并安全夹紧至 [10, 99]）
    rule_weights = (
        preferences.get("rule_weights")
        if isinstance(preferences, dict) and preferences.get("active") and isinstance(preferences.get("rule_weights"), dict)
        else {}
    )
    if rule_weights:
        for cand in normal_candidates:
            delta = int(rule_weights.get(cand["rule_code"]) or 0)
            if delta != 0:
                cand["priority"] = max(10, min(99, int(cand["priority"]) + delta))
                cand["action_payload"] = {
                    **dict(cand.get("action_payload") or {}),
                    "preference_delta": delta,
                }

    normal_candidates.sort(key=lambda item: (-int(item["priority"]), item["rule_code"]))
    return normal_candidates, {
        "emotion_guard_active": False,
        "suppressed_count": 0,
    }


def parse_ai_signal_enhancement(
    raw_text: str,
    candidates: list[dict],
    *,
    emotion_guard_active: bool = False,
) -> list[dict] | None:
    """严格解析 LOS-04 AI 排序与文案增强输出；格式损坏/幻觉编码/违背疲惫护栏时局部或全局安全降级。"""
    if not isinstance(raw_text, str) or not raw_text.strip() or not candidates:
        return None

    cleaned = _CODE_FENCE_RE.sub("", raw_text.strip()).strip()
    start_idx = cleaned.find("{")
    end_idx = cleaned.rfind("}")
    if start_idx < 0 or end_idx <= start_idx:
        return None

    try:
        parsed = json.loads(cleaned[start_idx : end_idx + 1])
    except (ValueError, TypeError):
        return None

    if not isinstance(parsed, dict):
        return None

    by_code = {c["rule_code"]: dict(c) for c in candidates}
    raw_items = parsed.get("items")
    if not isinstance(raw_items, list) or not raw_items:
        return None

    enhanced_map: dict[str, dict] = {}
    order_from_items: list[str] = []

    for entry in raw_items:
        if not isinstance(entry, dict):
            continue
        code = str(entry.get("rule_code") or "").strip()
        if code not in by_code or code in enhanced_map:
            continue
        title = _clean_text(entry.get("title"), 48)
        reason = _clean_text(entry.get("reason"), 200)
        if len(title) < 4 or len(reason) < 10:
            continue
        if emotion_guard_active and (_contains_crushed_forbidden(title) or _contains_crushed_forbidden(reason)):
            # 疲惫护栏下严禁 AI 注入高压催促词，丢弃该条 AI 改写并保留规则安全文案
            continue
        enhanced_map[code] = {"title": title, "reason": reason}
        order_from_items.append(code)

    if not enhanced_map:
        return None

    # 解析排序（仅接受真实存在的 rule_code，缺失项按原优先级补齐）
    raw_ranked = parsed.get("ranked_codes")
    ordered_codes: list[str] = []
    if isinstance(raw_ranked, list):
        for rc in raw_ranked:
            code = str(rc or "").strip()
            if code in by_code and code not in ordered_codes:
                ordered_codes.append(code)
    for code in order_from_items:
        if code not in ordered_codes:
            ordered_codes.append(code)
    for c in candidates:
        if c["rule_code"] not in ordered_codes:
            ordered_codes.append(c["rule_code"])

    # 疲惫保护模式下，情绪安抚永远排在第一位
    if emotion_guard_active and "emotion_care_chat" in ordered_codes:
        ordered_codes.remove("emotion_care_chat")
        ordered_codes.insert(0, "emotion_care_chat")

    result: list[dict] = []
    base_top = max(int(c["priority"]) for c in candidates)
    for idx, code in enumerate(ordered_codes):
        item = dict(by_code[code])
        if code in enhanced_map:
            item["title"] = enhanced_map[code]["title"]
            item["reason"] = enhanced_map[code]["reason"]
            item["ai_enhanced"] = True
        else:
            item["ai_enhanced"] = False
        # 温和调整优先级以体现 AI 排序结果，同时保持在合法整数区间 [50, 100]
        item["priority"] = max(50, min(100, base_top - idx * 4))
        result.append(item)

    return result
