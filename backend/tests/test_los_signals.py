"""LOS-03 ~ LOS-07 完整集成与边界测试：5 大跨模块规则、AI 增强与降级、疲惫/冷却/日上限护栏、反馈采纳率与跨用户隔离。"""

from datetime import datetime, timedelta, timezone
import json
from zoneinfo import ZoneInfo

import pytest

from app.common import ai_client
from app.extensions import db
from app.modules.account import repository as acc_repo
from app.modules.brain.models import BrainFlashcard
from app.modules.los import engine as los_engine
from app.modules.los import service as los_service
from app.modules.los.models import LosSignal
from app.modules.palace.models import PalaceItem, PalaceRoom, PalaceShelfBook
from app.modules.solve.models import WrongQuestion
from app.modules.timer.models import TimerMode, TimerSession, TimerStatus
from app.modules.twin.models import TwinMessage, TwinProfile


@pytest.fixture(autouse=True)
def _clean_otp_and_quota():
    acc_repo.clear_otp_store()
    ai_client.clear_quota_store()
    yield
    acc_repo.clear_otp_store()
    ai_client.clear_quota_store()


def _auth(token: str) -> dict:
    return {
        "Authorization": f"Bearer {token}",
        "X-Client-Timezone": "Asia/Shanghai",
    }


def _login(client, phone: str) -> tuple[str, int]:
    r_code = client.post(
        "/api/v1/account/otp/send",
        json={"phone": phone},
        headers={"X-Client-Timezone": "Asia/Shanghai"},
    )
    assert r_code.status_code == 200
    code = r_code.get_json()["data"]["dev_code"]
    r_login = client.post(
        "/api/v1/account/login",
        json={"phone": phone, "code": code, "device_id": f"dev-{phone}", "platform": "desktop"},
        headers={"X-Client-Timezone": "Asia/Shanghai"},
    )
    assert r_login.status_code == 200
    data = r_login.get_json()["data"]
    return data["access_token"], data["user"]["id"]


def _seed_five_module_backlog(app, uid: int, *, now_utc: datetime | None = None):
    """造齐 5 大跨模块触发条件（闪卡到期、数学错题积压、近期专注高频中断、宫殿藏书 6 天未翻、学伴 72h 未沟通）。"""
    now = now_utc or datetime.now(timezone.utc).replace(tzinfo=None)
    aware_now = now.replace(tzinfo=timezone.utc)
    with app.app_context():
        # 1. Brain: 4 张到期闪卡（数学 3 + 英语 1）
        for idx, subj in enumerate(("数学", "数学", "数学", "英语")):
            db.session.add(
                BrainFlashcard(
                    user_id=uid,
                    subject_tag=subj,
                    front=f"卡片正面 {idx}",
                    back=f"卡片背面 {idx}",
                    due_at=now - timedelta(hours=2),
                )
            )
        # 2. Solve: 数学 3 道未掌握错题（2 new + 1 reviewed）
        for idx, st in enumerate(("new", "new", "reviewed")):
            db.session.add(
                WrongQuestion(
                    user_id=uid,
                    subject_tag="数学",
                    question_text=f"定积分换元题 {idx}",
                    question_hash=f"hash-los-math-{uid}-{idx}",
                    answer="答案",
                    wrong_reason="上下限漏换",
                    review_status=st,
                )
            )
        # 3. Timer: 近 3 轮专注中 2 轮高频中断/放弃
        db.session.add(
            TimerSession(
                user_id=uid,
                mode=TimerMode.POMODORO,
                planned_sec=1500,
                subject_tag="数学",
                status=TimerStatus.ABORTED,
                start_at=aware_now - timedelta(hours=5),
                end_at=aware_now - timedelta(hours=4, minutes=50),
                duration_sec=600,
                interrupted=True,
                interrupt_count=2,
            )
        )
        db.session.add(
            TimerSession(
                user_id=uid,
                mode=TimerMode.POMODORO,
                planned_sec=1500,
                subject_tag="数学",
                status=TimerStatus.COMPLETED,
                start_at=aware_now - timedelta(hours=3),
                end_at=aware_now - timedelta(hours=2, minutes=35),
                duration_sec=1500,
                interrupted=True,
                interrupt_count=2,
            )
        )
        # 4. Palace: 1 个书架藏书 6 天未翻阅（验证 aware UTCDateTime 兼容）
        room = PalaceRoom(user_id=uid, theme="library", name="考研数学馆", is_active=True)
        db.session.add(room)
        db.session.flush()
        item = PalaceItem(
            room_id=room.id,
            user_id=uid,
            item_type="bookshelf",
            grid_x=0,
            grid_y=0,
            name="高数书柜",
            link_type="note",
            link_id=101,
            review_count=1,
            last_review_at=aware_now - timedelta(days=6),
            created_at=aware_now - timedelta(days=10),
        )
        db.session.add(item)
        db.session.flush()
        db.session.add(
            PalaceShelfBook(
                user_id=uid,
                item_id=item.id,
                link_type="note",
                link_id=101,
                slot_index=0,
                spine_color="#2b6cb0",
                title="中值定理笔记",
            )
        )
        # 5. Twin: 72 小时前有过一次普通对话（触发学伴节奏联动）
        db.session.add(TwinProfile(user_id=uid, avatar_id="a1", emotion="calm"))
        db.session.add(
            TwinMessage(
                user_id=uid,
                avatar_id="a1",
                role="user",
                content="准备开始复习",
                emotion="calm",
                created_at=now - timedelta(hours=72),
            )
        )
        db.session.commit()


def test_engine_rules_and_ai_parser_counterexamples():
    """纯引擎单测：5 大规则正常产出、crushed 抑制高压、AI 畸形输出与违禁词安全兜底。"""
    base_facts = {
        "current_emotion": "calm",
        "companion_name": "柳木诗梦",
        "due_flashcards": 5,
        "due_flashcards_top_subject": "英语",
        "due_flashcards_top_count": 3,
        "total_unmastered_wrongs": 4,
        "top_wrong_subject": "数学",
        "top_wrong_count": 3,
        "top_wrong_new_count": 2,
        "recent_focus_count": 3,
        "disrupted_focus_count": 2,
        "total_recent_interrupts": 4,
        "latest_session_interrupts": 2,
        "avg_planned_min": 25,
        "recent_focus_subject": "数学",
        "stale_palace_count": 2,
        "stale_palace_days": 5,
        "stale_palace_room_theme": "warm_study",
        "stale_palace_room_name": "午后宣纸书斋",
        "stale_palace_item_id": 9,
        "stale_palace_item_name": "错题书架",
        "has_study_activity": True,
        "hours_since_last_chat": 60.0,
    }
    cands, guard = los_engine.evaluate_rules(base_facts)
    codes = {c["rule_code"] for c in cands}
    assert codes == {
        "flashcards_due",
        "wrongs_backlog",
        "focus_interrupt_high",
        "palace_stale_review",
        "twin_rhythm_checkin",
    }
    assert guard["emotion_guard_active"] is False
    assert guard["suppressed_count"] == 0

    # crushed 最高优先：抑制 4 条高压规则，改推 2 条温和建议，且不含任何催促词
    crushed_cands, crushed_guard = los_engine.evaluate_rules({**base_facts, "current_emotion": "crushed"})
    assert crushed_guard["emotion_guard_active"] is True
    assert crushed_guard["suppressed_count"] == 4
    assert [c["rule_code"] for c in crushed_cands] == ["emotion_care_chat", "emotion_light_warmup"]
    for c in crushed_cands:
        assert not any(w in (c["title"] + c["reason"]) for w in los_engine.CRUSHED_FORBIDDEN_WORDS)

    # AI 解析器反例：畸形文本 / 空文本 / 幻觉 rule_code -> 返回 None
    assert los_engine.parse_ai_signal_enhancement("not json at all", cands) is None
    assert (
        los_engine.parse_ai_signal_enhancement(
            json.dumps({"items": [{"rule_code": "hallucinated_rule", "title": "假建议标题", "reason": "这是一条不存在的规则建议原因"}]}),
            cands,
        )
        is None
    )

    # AI 解析器反例：crushed 状态下 AI 偷偷夹带「刷题/抓紧/必须」必须被护栏拦截
    bad_ai_crushed = json.dumps(
        {
            "ranked_codes": ["emotion_light_warmup", "emotion_care_chat"],
            "items": [
                {
                    "rule_code": "emotion_care_chat",
                    "title": "抓紧刷题别偷懒",
                    "reason": "必须立刻去刷错题打卡，不要歇着了！",
                },
                {
                    "rule_code": "emotion_light_warmup",
                    "title": "15 分钟温柔热身小番茄",
                    "reason": "如果喝完温水觉得舒服了一点，我们轻轻试一轮 15 分钟就停下哦。",
                },
            ],
        },
        ensure_ascii=False,
    )
    parsed_crushed = los_engine.parse_ai_signal_enhancement(bad_ai_crushed, crushed_cands, emotion_guard_active=True)
    assert parsed_crushed is not None
    # emotion_care_chat 必须稳居第一位且保留安全规则文案（未被污染）
    assert parsed_crushed[0]["rule_code"] == "emotion_care_chat"
    assert parsed_crushed[0]["ai_enhanced"] is False
    assert "抓紧" not in parsed_crushed[0]["title"]
    # 合法温和的第二条采用 AI 文案
    assert parsed_crushed[1]["rule_code"] == "emotion_light_warmup"
    assert parsed_crushed[1]["ai_enhanced"] is True


def test_los_signals_full_lifecycle_five_rules_idempotency_and_night_owl(app, client):
    """HTTP 全链路：5 大规则触发、重复评估不重复建行不扣日额度、凌晨 02:30 不限夜间静默、问题解决后自动过期。"""
    tok, uid = _login(client, "13900138901")
    h = _auth(tok)

    # 空账号只读 GET
    r_init = client.get("/api/v1/los/signals", headers=h)
    assert r_init.status_code == 200
    d_init = r_init.get_json()["data"]
    assert d_init["items"] == []
    assert d_init["guardrail_state"]["quiet_hours_enabled"] is False
    assert d_init["guardrail_state"]["daily_limit"] == 10
    assert d_init["guardrail_state"]["dismiss_cooldown_hours"] == 12
    assert d_init["adoption_stats"]["total_feedback"] == 0

    _seed_five_module_backlog(app, uid)

    # 1. 一次 evaluate(max_signals=5) 覆盖全部 5 大跨模块规则
    r_eval1 = client.post("/api/v1/los/signals/evaluate", json={"max_signals": 5, "use_ai": False}, headers=h)
    assert r_eval1.status_code == 200
    d1 = r_eval1.get_json()["data"]
    assert d1["ai_powered"] is False
    assert d1["created_count"] == 5
    assert len(d1["items"]) == 5
    assert {it["target_module"] for it in d1["items"]} == {"brain", "solve", "timer", "palace", "twin"}
    assert d1["guardrail_state"]["daily_generated"] == 5
    assert d1["guardrail_state"]["daily_remaining"] == 5

    # 核对各模块上下文 action_payload
    by_code = {it["rule_code"]: it for it in d1["items"]}
    assert by_code["flashcards_due"]["action_payload"]["due_count"] == 4
    assert by_code["flashcards_due"]["action_payload"]["tab"] == "flashcards"
    assert by_code["wrongs_backlog"]["action_payload"]["subject_tag"] == "数学"
    assert by_code["wrongs_backlog"]["action_payload"]["unmastered_count"] == 3
    assert by_code["focus_interrupt_high"]["action_payload"]["planned_min"] == 15
    assert by_code["palace_stale_review"]["action_payload"]["room_theme"] == "library"
    assert by_code["palace_stale_review"]["action_payload"]["stale_days"] >= 5
    assert by_code["twin_rhythm_checkin"]["action_payload"]["quick_scene"] == "plan"

    # 2. 立即重复 evaluate：幂等就地更新，created_count=0，updated_count=5，绝不翻倍建行
    r_eval2 = client.post("/api/v1/los/signals/evaluate", json={"max_signals": 5, "use_ai": False}, headers=h)
    assert r_eval2.status_code == 200
    d2 = r_eval2.get_json()["data"]
    assert d2["created_count"] == 0
    assert d2["updated_count"] == 5
    assert d2["guardrail_state"]["daily_generated"] == 5

    # 3. GET 按 target_module 精准过滤
    r_brain = client.get("/api/v1/los/signals?target_module=brain", headers=h)
    assert r_brain.status_code == 200
    brain_items = r_brain.get_json()["data"]["items"]
    assert len(brain_items) == 1 and brain_items[0]["rule_code"] == "flashcards_due"

    # 4. 凌晨 02:30（Asia/Shanghai）不限夜间静默：次日凌晨仍正常产出建议
    tz_sh = ZoneInfo("Asia/Shanghai")
    night_local = datetime(2026, 12, 31, 2, 30, 0, tzinfo=tz_sh)
    night_utc = night_local.astimezone(timezone.utc).replace(tzinfo=None)
    with app.app_context():
        # 清掉昨天的 pending，验证次日 02:30 凌晨新创建建议完全畅通
        db.session.query(LosSignal).filter(LosSignal.user_id == uid).delete()
        db.session.commit()
        night_res = los_service.evaluate_signals(uid, {"use_ai": False, "max_signals": 3}, client_tz=tz_sh, now_utc=night_utc)
        assert len(night_res["items"]) == 3
        assert night_res["guardrail_state"]["quiet_hours_enabled"] is False
        assert night_res["guardrail_state"]["quiet_hours_active"] is False

    # 5. 用户刷完所有到期闪卡后再次 evaluate：旧 flashcards_due 建议自动过期消失
    with app.app_context():
        cards = db.session.execute(db.select(BrainFlashcard).where(BrainFlashcard.user_id == uid)).scalars().all()
        for c in cards:
            c.due_at = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=5)
        db.session.commit()
    r_after_clear = client.post("/api/v1/los/signals/evaluate", json={"max_signals": 5, "use_ai": False}, headers=h)
    assert r_after_clear.status_code == 200
    remaining_codes = {it["rule_code"] for it in r_after_clear.get_json()["data"]["items"]}
    assert "flashcards_due" not in remaining_codes


def test_emotion_crushed_guardrail_suppresses_pressure_and_restores_on_reset(app, client):
    """疲惫护栏（最高优先级）：crushed 自动抑制高压建议并切安抚+15min轻热身；恢复 calm 后恢复正常建议。"""
    tok, uid = _login(client, "13900138902")
    h = _auth(tok)
    _seed_five_module_backlog(app, uid)

    # 先正常评估出高压建议（含闪卡与错题）
    r1 = client.post("/api/v1/los/signals/evaluate", json={"max_signals": 3, "use_ai": False}, headers=h)
    assert r1.status_code == 200
    assert any(it["rule_code"] in los_engine.HIGH_PRESSURE_RULES for it in r1.get_json()["data"]["items"])

    # 用户在学伴聊到“好崩溃撑不住了”触发 crushed 情绪
    r_chat = client.post(
        "/api/v1/twin/messages",
        json={"content": "今天太难了感觉好崩溃撑不住了", "avatar_id": "a1"},
        headers=h,
    )
    assert r_chat.status_code == 200
    _ = r_chat.get_data(as_text=True)

    # 即便在重新 evaluate 之前，只读 GET /los/signals 也会实时过滤高压建议不外泄
    r_get_guard = client.get("/api/v1/los/signals", headers=h)
    assert r_get_guard.status_code == 200
    dg = r_get_guard.get_json()["data"]
    assert dg["guardrail_state"]["emotion_guard_active"] is True
    assert all(it["rule_code"] not in los_engine.HIGH_PRESSURE_RULES for it in dg["items"])

    # 重新 evaluate：自动将旧高压建议置 suppressed，并产出温和安抚 + 15 分钟轻热身
    r_eval_crushed = client.post("/api/v1/los/signals/evaluate", json={"max_signals": 3, "use_ai": False}, headers=h)
    assert r_eval_crushed.status_code == 200
    dc = r_eval_crushed.get_json()["data"]
    assert dc["guardrail_state"]["emotion_guard_active"] is True
    assert dc["guardrail_state"]["suppressed_reason"] == "emotion_crushed"
    assert dc["guardrail_state"]["suppressed_count"] >= 1
    assert [it["rule_code"] for it in dc["items"]] == ["emotion_care_chat", "emotion_light_warmup"]
    assert dc["items"][1]["action_payload"]["planned_min"] == 15

    # 手动重置心境回 calm 后再评估：恢复正常学习建议
    assert client.post("/api/v1/twin/mood/reset", json={"emotion": "calm"}, headers=h).status_code == 200
    # 推进到次日避免受当天已用 5/5 额度限制
    tz_sh = ZoneInfo("Asia/Shanghai")
    next_day_utc = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=1)
    with app.app_context():
        res_calm = los_service.evaluate_signals(uid, {"use_ai": False, "max_signals": 3}, client_tz=tz_sh, now_utc=next_day_utc)
        assert res_calm["guardrail_state"]["emotion_guard_active"] is False
        assert any(it["rule_code"] in los_engine.HIGH_PRESSURE_RULES for it in res_calm["items"])


def test_feedback_12h_dismiss_cooldown_snooze_idempotency_and_daily_limit(app, client):
    """LOS-06/07：采纳/稍后/忽略反馈、双击幂等不翻倍、忽略冷却 12h、日上限 5 条与跨日恢复。"""
    tok, uid = _login(client, "13900138903")
    h = _auth(tok)
    base_now = datetime(2026, 12, 29, 4, 0, 0)  # Asia/Shanghai 12:00
    tz_sh = ZoneInfo("Asia/Shanghai")
    _seed_five_module_backlog(app, uid, now_utc=base_now)

    with app.app_context():
        # 先生成 3 条（占用 3/5 日额度）
        res1 = los_service.evaluate_signals(uid, {"use_ai": False, "max_signals": 3}, client_tz=tz_sh, now_utc=base_now)
        assert len(res1["items"]) == 3
        assert res1["guardrail_state"]["daily_generated"] == 3
        sig_dismiss = res1["items"][0]
        sig_accept = res1["items"][1]
        sig_snooze = res1["items"][2]

        # 1. 忽略第 1 条 -> 进入 12h 冷却
        fb1 = los_service.submit_signal_feedback(
            uid,
            sig_dismiss["id"],
            {"action": "dismissed", "note": "暂时不想做"},
            client_tz=tz_sh,
            now_utc=base_now + timedelta(minutes=5),
        )
        assert fb1["duplicate"] is False
        assert fb1["signal"]["status"] == "dismissed"
        assert sig_dismiss["rule_code"] in fb1["guardrail_state"]["active_cooldown_rules"]

        # 2. 采纳第 2 条 + 双击幂等不重复统计
        fb2 = los_service.submit_signal_feedback(
            uid,
            sig_accept["id"],
            {"action": "accepted"},
            client_tz=tz_sh,
            now_utc=base_now + timedelta(minutes=6),
        )
        fb2_dup = los_service.submit_signal_feedback(
            uid,
            sig_accept["id"],
            {"action": "accepted"},
            client_tz=tz_sh,
            now_utc=base_now + timedelta(minutes=6, seconds=2),
        )
        assert fb2["duplicate"] is False
        assert fb2_dup["duplicate"] is True
        assert fb2_dup["adoption_stats"]["accepted"] == 1
        assert fb2_dup["adoption_stats"]["dismissed"] == 1
        assert fb2_dup["adoption_stats"]["total_feedback"] == 2
        assert fb2_dup["adoption_stats"]["acceptance_rate"] == 0.5

        # 3. 稍后再说第 3 条（90 分钟）
        fb3 = los_service.submit_signal_feedback(
            uid,
            sig_snooze["id"],
            {"action": "snoozed", "snooze_minutes": 90},
            client_tz=tz_sh,
            now_utc=base_now + timedelta(minutes=7),
        )
        assert fb3["signal"]["status"] == "snoozed"
        assert fb3["adoption_stats"]["snoozed"] == 1

        assert los_engine._short_companion_name("柳木诗梦") == "诗梦"
        assert los_engine._short_companion_name("斯卡蕾特") == "斯卡蕾特"

        # 4. 6 小时后评估：被忽略的规则仍在 12h 冷却中不会重出；其余 4 条非冷却规则全数生成，日生成达 7/10
        res_6h = los_service.evaluate_signals(
            uid,
            {"use_ai": False, "max_signals": 5},
            client_tz=tz_sh,
            now_utc=base_now + timedelta(hours=6),
        )
        codes_6h = {it["rule_code"] for it in res_6h["items"]}
        assert sig_dismiss["rule_code"] not in codes_6h
        assert res_6h["guardrail_state"]["daily_generated"] == 7
        assert res_6h["guardrail_state"]["daily_remaining"] == 3

        # 5. 同日补足至 10/10 上限后再尝试触发新规则（切换焦虑情绪）：因今日已达 10 条上限被阻断
        from app.modules.los.models import LosSignal

        local_day = base_now.replace(tzinfo=timezone.utc).astimezone(tz_sh).date().isoformat()
        for k in range(3):
            db.session.add(
                LosSignal(
                    user_id=uid,
                    rule_code=f"extra_rule_{k}",
                    target_module="timer",
                    priority=50,
                    title=f"额外建议{k}",
                    reason="日上限验证",
                    action_label="去看看",
                    action_payload={},
                    status="dismissed",
                    local_date=local_day,
                    created_at=base_now + timedelta(hours=7, minutes=k),
                    updated_at=base_now + timedelta(hours=7, minutes=k),
                )
            )
        tprof = db.session.execute(db.select(TwinProfile).where(TwinProfile.user_id == uid)).scalar_one()
        tprof.emotion = "anxious"
        tprof.updated_at = base_now + timedelta(hours=10)
        db.session.commit()
        res_cap = los_service.evaluate_signals(
            uid,
            {"use_ai": False, "max_signals": 5},
            client_tz=tz_sh,
            now_utc=base_now + timedelta(hours=10),
        )
        assert "twin_anxious_checkin" not in {it["rule_code"] for it in res_cap["items"]}
        assert res_cap["guardrail_state"]["suppressed_reason"] == "daily_limit"

        # 6. 13 小时后（跨至次日且 12h 忽略冷却已过）：原被忽略规则重新允许生成
        res_13h = los_service.evaluate_signals(
            uid,
            {"use_ai": False, "max_signals": 5},
            client_tz=tz_sh,
            now_utc=base_now + timedelta(hours=13),
        )
        assert sig_dismiss["rule_code"] in {it["rule_code"] for it in res_13h["items"]}


def test_ai_enhancement_fallback_privacy_and_cross_user_isolation(app, client, monkeypatch):
    """LOS-04/07：有 Key 自动走 AI 排序与润色、失败/无 Key/关个性化自动降级、关推送静默、跨用户隔离与 422/404 校验。"""
    tok_a, uid_a = _login(client, "13900138904")
    tok_b, _ = _login(client, "13900138905")
    h_a = _auth(tok_a)
    h_b = _auth(tok_b)
    _seed_five_module_backlog(app, uid_a)

    called = {"count": 0}

    def _mock_ai_ok(*args, **kwargs):
        called["count"] += 1
        return json.dumps(
            {
                "ranked_codes": ["wrongs_backlog", "flashcards_due", "focus_interrupt_high"],
                "items": [
                    {
                        "rule_code": "wrongs_backlog",
                        "title": "诗梦提醒：先攻克数学 3 道错题",
                        "reason": "数学错题里上下限漏换反复出现，先花 8 分钟啃透两道，心里会踏实很多哦……",
                    },
                    {
                        "rule_code": "flashcards_due",
                        "title": "4 张闪卡刚到复习窗口",
                        "reason": "趁着印象还在，轻轻刷完这 4 张就能把记忆拉稳啦。",
                    },
                ],
            },
            ensure_ascii=False,
        )

    monkeypatch.setattr(ai_client, "complete_chat", _mock_ai_ok)
    app.config["LLM_API_KEY"] = "sk-test-los-ai"

    # 1. 有 Key -> 自动走 AI 增强排序与学伴文案
    r_ai = client.post("/api/v1/los/signals/evaluate", json={"max_signals": 3}, headers=h_a)
    assert r_ai.status_code == 200
    d_ai = r_ai.get_json()["data"]
    assert called["count"] == 1
    assert d_ai["ai_powered"] is True
    assert d_ai["items"][0]["rule_code"] == "wrongs_backlog"
    assert d_ai["items"][0]["ai_enhanced"] is True
    assert "诗梦" in d_ai["items"][0]["title"]

    sig_a_id = d_ai["items"][0]["id"]

    # 2. 上游报错 -> 静默降级规则，不报 500
    def _mock_ai_fail(*args, **kwargs):
        raise ai_client.AIClientError("timeout")

    monkeypatch.setattr(ai_client, "complete_chat", _mock_ai_fail)
    r_fb = client.post("/api/v1/los/signals/evaluate", json={"max_signals": 3}, headers=h_a)
    assert r_fb.status_code == 200
    d_fb = r_fb.get_json()["data"]
    assert d_fb["ai_powered"] is False
    assert len(d_fb["items"]) == 3
    assert all(it["ai_enhanced"] is False for it in d_fb["items"])

    # 3. 关闭 personalized_rec -> 不调 LLM，仍正常返回规则建议
    called["count"] = 0
    monkeypatch.setattr(ai_client, "complete_chat", _mock_ai_ok)
    assert client.put("/api/v1/account/privacy", json={"personalized_rec": False}, headers=h_a).status_code == 200
    r_no_pers = client.post("/api/v1/los/signals/evaluate", json={"max_signals": 3}, headers=h_a)
    assert r_no_pers.status_code == 200
    assert called["count"] == 0
    assert r_no_pers.get_json()["data"]["ai_powered"] is False

    # 4. 跨用户隔离 + 越权/溢出/非法入参校验
    assert client.get("/api/v1/los/signals", headers=h_b).get_json()["data"]["items"] == []
    r_b_fb = client.post(f"/api/v1/los/signals/{sig_a_id}/feedback", json={"action": "accepted"}, headers=h_b)
    assert r_b_fb.status_code == 404 and r_b_fb.get_json()["error"]["code"] == "NOT_FOUND"

    r_overflow = client.post(
        f"/api/v1/los/signals/{(1 << 63) + 10}/feedback",
        json={"action": "accepted"},
        headers=h_a,
    )
    assert r_overflow.status_code == 404
    assert client.post(f"/api/v1/los/signals/{sig_a_id}/feedback", json={"action": "hack"}, headers=h_a).status_code == 422
    assert (
        client.post(f"/api/v1/los/signals/{sig_a_id}/feedback", json={"action": "snoozed", "snooze_minutes": True}, headers=h_a).status_code
        == 422
    )
    assert client.get("/api/v1/los/signals?target_module=unknown", headers=h_a).status_code == 422
    assert client.post("/api/v1/los/signals/evaluate", json={"max_signals": True}, headers=h_a).status_code == 422

    # 5. 关闭 push_enabled -> 静默返回空列表且标 push_disabled
    assert client.put("/api/v1/account/privacy", json={"push_enabled": False}, headers=h_a).status_code == 200
    r_off_get = client.get("/api/v1/los/signals", headers=h_a).get_json()["data"]
    assert r_off_get["items"] == []
    assert r_off_get["guardrail_state"]["push_enabled"] is False
    assert r_off_get["guardrail_state"]["suppressed_reason"] == "push_disabled"

    r_off_eval = client.post("/api/v1/los/signals/evaluate", json={}, headers=h_a).get_json()["data"]
    assert r_off_eval["items"] == []
    assert r_off_eval["guardrail_state"]["suppressed_reason"] == "push_disabled"


def test_preference_weight_self_learning_reranks_and_adapts_focus_duration(app, client):
    """偏好权重自学习：高频采纳/忽略反馈反向调权排序、自动学习最稳番茄时长、尊重疲惫护栏与隐私开关。"""
    from app.modules.los.models import LosSignalFeedback

    # 1. 纯引擎单测：高频采纳 palace_stale_review + 高频忽略 flashcards_due -> 排序反转
    pref = los_engine.compute_preference_profile(
        {
            "palace_stale_review": {"accepted": 6, "snoozed": 0, "dismissed": 0},
            "flashcards_due": {"accepted": 0, "snoozed": 0, "dismissed": 5},
        },
        [
            {"planned_min": 20, "status": "completed", "interrupted": False},
            {"planned_min": 20, "status": "completed", "interrupted": False},
            {"planned_min": 20, "status": "completed", "interrupted": False},
            {"planned_min": 45, "status": "aborted", "interrupted": True},
        ],
        enabled=True,
    )
    assert pref["active"] is True
    assert pref["rule_weights"]["palace_stale_review"] > 10
    assert pref["rule_weights"]["flashcards_due"] < -10
    assert pref["preferred_focus_min"] == 20
    assert "20 分钟番茄" in pref["summary"]

    facts = {
        "current_emotion": "calm",
        "companion_name": "柳木诗梦",
        "due_flashcards": 3,
        "due_flashcards_top_subject": "英语",
        "due_flashcards_top_count": 3,
        "total_unmastered_wrongs": 0,
        "top_wrong_subject": "",
        "top_wrong_count": 0,
        "top_wrong_new_count": 0,
        "recent_focus_count": 3,
        "disrupted_focus_count": 2,
        "total_recent_interrupts": 4,
        "latest_session_interrupts": 2,
        "avg_planned_min": 25,
        "recent_focus_subject": "数学",
        "stale_palace_count": 2,
        "stale_palace_days": 8,
        "stale_palace_room_theme": "snow_cabin",
        "stale_palace_room_name": "雪夜木屋",
        "stale_palace_item_id": 1,
        "stale_palace_item_name": "书架",
        "has_study_activity": True,
        "hours_since_last_chat": 2.0,
    }
    base_cands, _ = los_engine.evaluate_rules(facts)
    learned_cands, _ = los_engine.evaluate_rules(facts, preferences=pref)
    base_order = [c["rule_code"] for c in base_cands]
    learned_order = [c["rule_code"] for c in learned_cands]
    assert base_order.index("flashcards_due") < base_order.index("palace_stale_review")
    assert learned_order.index("palace_stale_review") < learned_order.index("flashcards_due")
    # 番茄时长建议自动采纳学习到的 20 分钟节奏
    focus_cand = next(c for c in learned_cands if c["rule_code"] == "focus_interrupt_high")
    assert focus_cand["action_payload"]["planned_min"] == 20

    # 疲惫护栏永远高于偏好权重
    crushed_cands, crushed_guard = los_engine.evaluate_rules({**facts, "current_emotion": "crushed"}, preferences=pref)
    assert crushed_guard["emotion_guard_active"] is True
    assert crushed_cands[0]["rule_code"] == "emotion_care_chat"

    # 关闭 personalized_rec 时停用学习
    disabled_pref = los_engine.compute_preference_profile(
        {"palace_stale_review": {"accepted": 10, "snoozed": 0, "dismissed": 0}},
        [{"planned_min": 20, "status": "completed", "interrupted": False}] * 5,
        enabled=False,
    )
    assert disabled_pref["active"] is False and disabled_pref["rule_weights"] == {} and disabled_pref["preferred_focus_min"] is None

    # 2. 端到端 HTTP 闭环：注入历史反馈与番茄记录，evaluate 返回 preference_profile 且生效
    tok, uid = _login(client, "13900138909")
    h = _auth(tok)
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    _seed_five_module_backlog(app, uid, now_utc=now)
    with app.app_context():
        for i in range(5):
            db.session.add(
                LosSignalFeedback(
                    user_id=uid,
                    signal_id=100 + i,
                    rule_code="palace_stale_review",
                    action="accepted",
                    note="",
                    local_date=now.date().isoformat(),
                    created_at=now - timedelta(days=i + 1),
                )
            )
            db.session.add(
                LosSignalFeedback(
                    user_id=uid,
                    signal_id=200 + i,
                    rule_code="flashcards_due",
                    action="dismissed",
                    note="",
                    local_date=now.date().isoformat(),
                    created_at=now - timedelta(days=i + 1),
                )
            )
        for i in range(4):
            db.session.add(
                TimerSession(
                    user_id=uid,
                    mode=TimerMode.POMODORO,
                    planned_sec=1200,
                    subject_tag="数学",
                    status=TimerStatus.COMPLETED,
                    start_at=now - timedelta(days=i + 2, hours=1),
                    end_at=now - timedelta(days=i + 2),
                    duration_sec=1200,
                    interrupted=False,
                    interrupt_count=0,
                )
            )
        db.session.commit()

    resp = client.post("/api/v1/los/signals/evaluate", json={"use_ai": False, "max_signals": 5}, headers=h)
    assert resp.status_code == 200
    data = resp.get_json()["data"]
    assert data["preference_profile"]["active"] is True
    assert data["preference_profile"]["preferred_focus_min"] == 20
    assert data["preference_profile"]["rule_weights"]["palace_stale_review"] > 0
    assert data["preference_profile"]["rule_weights"]["flashcards_due"] < 0
    item_codes = [it["rule_code"] for it in data["items"]]
    assert item_codes.index("palace_stale_review") < item_codes.index("flashcards_due")


def test_los_weekly_report_aggregation_and_ai_letter(app, client, monkeypatch):
    """LOS-08：周报聚合 7 日专注趋势、上周增减、薄弱科目、SM-2 遗忘曲线与 AI 学伴鼓励信（含降级）。"""
    tok, uid = _login(client, "13900008808")
    h = _auth(tok)
    now_aware = datetime.now(timezone.utc)
    now_naive = now_aware.replace(tzinfo=None)

    with app.app_context():
        # 本周 2 次专注（共 75 分钟：数学 50m + 英语 25m）
        db.session.add(
            TimerSession(
                user_id=uid,
                mode=TimerMode.POMODORO,
                planned_sec=3000,
                subject_tag="数学",
                status=TimerStatus.COMPLETED,
                start_at=now_aware - timedelta(hours=2),
                end_at=now_aware - timedelta(hours=1),
                duration_sec=3000,
            )
        )
        db.session.add(
            TimerSession(
                user_id=uid,
                mode=TimerMode.POMODORO,
                planned_sec=1500,
                subject_tag="英语",
                status=TimerStatus.COMPLETED,
                start_at=now_aware - timedelta(minutes=40),
                end_at=now_aware - timedelta(minutes=15),
                duration_sec=1500,
            )
        )
        # 上周 1 次专注（50 分钟 -> 本周较上周 +50%）
        db.session.add(
            TimerSession(
                user_id=uid,
                mode=TimerMode.POMODORO,
                planned_sec=3000,
                subject_tag="数学",
                status=TimerStatus.COMPLETED,
                start_at=now_aware - timedelta(days=7, hours=2),
                end_at=now_aware - timedelta(days=7, hours=1),
                duration_sec=3000,
            )
        )
        # 2 道未掌握数学错题 + 1 道已掌握英语错题
        for idx in range(2):
            db.session.add(
                WrongQuestion(
                    user_id=uid,
                    subject_tag="数学",
                    question_text=f"周报测试错题 {idx}",
                    question_hash=f"weekly-wrong-{uid}-{idx}",
                    answer="答案",
                    wrong_reason="计算粗心",
                    review_status="new",
                )
            )
        db.session.add(
            WrongQuestion(
                user_id=uid,
                subject_tag="英语",
                question_text="已攻克长难句",
                question_hash=f"weekly-wrong-en-{uid}",
                answer="答案",
                wrong_reason="",
                review_status="mastered",
                reviewed_at=now_aware - timedelta(hours=1),
            )
        )
        # 2 张闪卡（1 张今日到期，1 张 2 天后到期）
        db.session.add(
            BrainFlashcard(
                user_id=uid,
                subject_tag="数学",
                front="泰勒公式",
                back="展开",
                ease_factor=250,
                interval_days=4,
                repetitions=2,
                due_at=now_naive - timedelta(hours=1),
                last_review_at=now_naive - timedelta(hours=3),
            )
        )
        db.session.add(
            BrainFlashcard(
                user_id=uid,
                subject_tag="英语",
                front="abandon",
                back="放弃",
                ease_factor=260,
                interval_days=6,
                repetitions=3,
                due_at=now_naive + timedelta(days=2),
                last_review_at=now_naive - timedelta(hours=2),
            )
        )
        db.session.commit()

    # 1. 默认模板模式
    r = client.get("/api/v1/los/weekly-report?week_offset=0&companion_name=柳木诗梦", headers=h)
    assert r.status_code == 200
    rep = r.get_json()["data"]
    assert len(rep["focus"]["daily_trend"]) == 7
    assert rep["focus"]["total_min"] == 75
    assert rep["focus"]["prev_week_min"] == 50
    assert rep["focus"]["delta_pct"] == 50
    assert rep["subjects"]["weak_subjects"][0]["subject"] == "数学"
    assert rep["subjects"]["weak_subjects"][0]["pending_wrongs"] == 2
    assert rep["flashcards"]["total_cards"] == 2
    assert rep["flashcards"]["due_now"] == 1
    assert rep["flashcards"]["reviewed_this_week"] == 2
    assert len(rep["flashcards"]["forgetting_curve"]) == 7
    assert rep["activity"]["wrongs_mastered"] == 1
    assert rep["companion_letter"]["ai_generated"] is False
    assert rep["companion_letter"]["companion_name"] == "诗梦"

    # 2. 开启 AI 鼓励信（配 Key 时）
    monkeypatch.setitem(app.config, "LLM_API_KEY", "test-key")
    monkeypatch.setattr(
        ai_client,
        "complete_chat",
        lambda msgs, **kw: "这周你稳稳拿下了 75 分钟专注，还攻克了 1 道英语错题！下周我们一起把数学那 2 道错题也拿下，我会在书房一直陪着你。",
    )
    r_ai = client.get("/api/v1/los/weekly-report?include_ai=1&companion_name=柳木诗梦", headers=h)
    assert r_ai.status_code == 200
    ai_letter = r_ai.get_json()["data"]["companion_letter"]
    assert ai_letter["ai_generated"] is True
    assert "75 分钟" in ai_letter["body"]

    # 3. 边界参数校验（week_offset > 0 拒绝）
    r_bad = client.get("/api/v1/los/weekly-report?week_offset=1", headers=h)
    assert r_bad.status_code == 422
