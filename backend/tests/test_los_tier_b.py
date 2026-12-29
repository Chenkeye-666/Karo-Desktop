"""LOS 档位 B 集成与边界测试：5 模块实时事件接入、历史数据幂等回填、AI 心境点评与降级兜底。"""

from datetime import datetime, timedelta, timezone
import json

import pytest

from app.common import ai_client
from app.extensions import db
from app.modules.account import repository as acc_repo
from app.modules.brain.models import BrainFlashcard, BrainNote
from app.modules.palace.models import PalaceItem, PalaceRoom
from app.modules.solve.models import SolveSession, WrongQuestion
from app.modules.timer.models import TimerMode, TimerSession, TimerStatus
from app.modules.twin.models import TwinMessage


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
    r_code = client.post("/api/v1/account/otp/send", json={"phone": phone}, headers={"X-Client-Timezone": "Asia/Shanghai"})
    assert r_code.status_code == 200
    code = r_code.get_json()["data"]["dev_code"]
    r_login = client.post(
        "/api/v1/account/login",
        json={"phone": phone, "code": code, "device_id": f"dev-{phone}", "platform": "ios"},
        headers={"X-Client-Timezone": "Asia/Shanghai"},
    )
    assert r_login.status_code == 200
    data = r_login.get_json()["data"]
    return data["access_token"], data["user"]["id"]


def test_live_hooks_and_idempotent_backfill_no_double_counting(client):
    """5 模块真实操作自动记录 los_event，随后多次 rebuild 不重复计数。"""
    tok, _ = _login(client, "13900138801")
    h = _auth(tok)

    # 1. 完成一轮专注（自定义科目「数据结构」）
    r_start = client.post("/api/v1/timer/sessions", json={"mode": "focus", "subject_tag": "数据结构"}, headers=h)
    assert r_start.status_code == 201
    sid = r_start.get_json()["data"]["session"]["id"]
    r_done = client.post(f"/api/v1/timer/sessions/{sid}/complete", json={}, headers=h)
    assert r_done.status_code == 200

    # 2. 解题 → 收入错题 → 标记掌握
    r_solve = client.post(
        "/api/v1/solve/sessions",
        json={"source": "manual", "question_text": "手写二分查找边界条件", "subject_tag": "数据结构"},
        headers=h,
    )
    assert r_solve.status_code == 200
    solve_id = [json.loads(x) for x in r_solve.get_data(as_text=True).splitlines() if x.strip()][-1]["data"]["session_id"]
    r_wrong = client.post("/api/v1/solve/wrongs", json={"session_id": solve_id, "wrong_reason": "右边界越界"}, headers=h)
    assert r_wrong.status_code == 201
    wrong_id = r_wrong.get_json()["data"]["wrong"]["id"]
    assert client.patch(f"/api/v1/solve/wrongs/{wrong_id}", json={"review_status": "mastered"}, headers=h).status_code == 200

    # 3. 与学伴对话触发情绪识别（anxious）
    r_chat = client.post(
        "/api/v1/twin/messages",
        json={"content": "最近复习进度有点焦虑，总感觉时间不够用", "avatar_id": "a1"},
        headers=h,
    )
    assert r_chat.status_code == 200
    _ = r_chat.get_data(as_text=True)

    # 4. 创建并复习 1 张闪卡
    r_fc = client.post(
        "/api/v1/brain/flashcards",
        json={"front": "红黑树性质", "back": "根黑叶黑不连红，黑高一致", "subject_tag": "数据结构"},
        headers=h,
    )
    assert r_fc.status_code == 201
    fc_id = r_fc.get_json()["data"]["id"]
    assert client.post(f"/api/v1/brain/flashcards/{fc_id}/review", json={"quality": 5}, headers=h).status_code == 200

    # 5. 创建笔记并挂到记忆宫殿物品上复习 1 次
    r_note = client.post("/api/v1/brain/notes", json={"title": "树与图总结", "content_md": "BFS/DFS", "tags": ["数据结构"]}, headers=h)
    assert r_note.status_code == 201
    note_id = r_note.get_json()["data"]["id"]
    client.get("/api/v1/palace/room", headers=h)
    r_item = client.post("/api/v1/palace/items", json={"item_type": "bookshelf", "grid_x": 0, "grid_y": 0}, headers=h)
    assert r_item.status_code == 201
    item_id = r_item.get_json()["data"]["id"]
    assert client.post(f"/api/v1/palace/items/{item_id}/link", json={"link_type": "note", "link_id": note_id}, headers=h).status_code == 200
    assert client.post(f"/api/v1/palace/items/{item_id}/review", headers=h).status_code == 200

    # 第一次重建（含幂等回填）与第二次重建结果必须完全一致（绝不翻倍）
    p1 = client.post("/api/v1/los/profile/rebuild", json={"include_ai": False}, headers=h).get_json()["data"]
    p2 = client.post("/api/v1/los/profile/rebuild", json={"include_ai": False}, headers=h).get_json()["data"]

    assert p1["focus_summary"]["status"] == "ready"
    assert p1["focus_summary"]["total_sessions"] == 1
    assert "数据结构" in p1["focus_summary"]["by_subject"]

    assert p1["weakness_summary"]["status"] == "ready"
    assert p1["weakness_summary"]["wrong_added"] == 1
    assert p1["weakness_summary"]["wrong_mastered"] == 1

    assert p1["emotion_summary"]["status"] == "ready"
    assert p1["emotion_summary"]["latest_emotion"] == "anxious"

    assert p1["review_summary"]["status"] == "ready"
    assert p1["review_summary"]["flashcards_reviewed"] == 1
    assert p1["review_summary"]["palace_reviews"] == 1
    assert p1["review_summary"]["avg_quality"] == 5.0

    # 二次重建不重复计数
    assert p2["focus_summary"] == p1["focus_summary"]
    assert p2["weakness_summary"] == p1["weakness_summary"]
    assert p2["review_summary"] == p1["review_summary"]


def test_backfill_legacy_records_and_ai_mood_insight_with_fallback(app, client, monkeypatch):
    """存量未埋点数据自动回填；有密钥走真 AI 心境点评并持久化，无密钥/异常/空数据均安全降级。"""
    tok, uid = _login(client, "13900138802")
    h = _auth(tok)

    # 空账号触发 include_ai=True：不调用 LLM、不编造内容
    called = {"count": 0}

    def _spy_complete(*args, **kwargs):
        called["count"] += 1
        return "【心境标签】干劲十足\n【情绪基调】happy\n【状态点评】不应该在空账号时调用"

    monkeypatch.setattr(ai_client, "complete_chat", _spy_complete)
    app.config["LLM_API_KEY"] = "sk-test-fake"

    empty_res = client.post("/api/v1/los/profile/rebuild", json={"include_ai": True}, headers=h).get_json()["data"]
    assert called["count"] == 0
    assert empty_res["emotion_summary"] == {"status": "unknown"}

    # 直接往业务表写入存量历史数据（模拟老用户升级前的数据）
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    with app.app_context():
        db.session.add(
            TimerSession(
                user_id=uid,
                mode=TimerMode.POMODORO,
                planned_sec=1500,
                subject_tag="日语N1",
                status=TimerStatus.COMPLETED,
                start_at=now - timedelta(minutes=30),
                end_at=now - timedelta(minutes=5),
                duration_sec=1500,
            )
        )
        ss = SolveSession(
            user_id=uid,
            subject_tag="日语N1",
            source="manual",
            question_text="文法接续辨析",
            final_answer="选 B",
            status="solved",
        )
        db.session.add(ss)
        db.session.flush()
        db.session.add(
            WrongQuestion(
                user_id=uid,
                session_id=ss.id,
                subject_tag="日语N1",
                question_text="文法接续辨析",
                question_hash="hash-legacy-jp-1",
                answer="选 B",
                wrong_reason="易混接续",
                review_status="new",
            )
        )
        db.session.add(
            TwinMessage(
                user_id=uid,
                avatar_id="a1",
                role="user",
                content="今天把日语N1听力刷完了，虽然有点累但是成就感很强！",
                emotion="happy",
                created_at=now - timedelta(minutes=2),
            )
        )
        db.session.add(
            BrainFlashcard(
                user_id=uid,
                subject_tag="日语N1",
                front="〜にもかかわらず",
                back="尽管…却…",
                repetitions=2,
                last_review_at=now - timedelta(minutes=1),
            )
        )
        room = PalaceRoom(user_id=uid, theme="warm_study", is_active=True)
        db.session.add(room)
        db.session.flush()
        db.session.add(
            PalaceItem(
                room_id=room.id,
                user_id=uid,
                item_type="bookshelf",
                grid_x=0,
                grid_y=0,
                review_count=2,
                last_review_at=now,
            )
        )
        db.session.commit()

    # 1. 有 API Key + 正常三段 AI 输出
    def _mock_llm_ok(*args, **kwargs):
        called["count"] += 1
        return (
            "【心境标签】充实昂扬\n"
            "【情绪基调】happy\n"
            "【状态点评】你在日语N1上保持了很稳的投入，刷完听力虽稍显疲惫但正向反馈很足，明天先用 10 分钟复盘文法错题就刚刚好。"
        )

    monkeypatch.setattr(ai_client, "complete_chat", _mock_llm_ok)
    res_ai = client.post("/api/v1/los/profile/rebuild", json={"include_ai": True}, headers=h).get_json()["data"]
    assert called["count"] == 1
    assert res_ai["focus_summary"]["total_sessions"] == 1
    assert res_ai["focus_summary"]["by_subject"] == {"日语N1": 1500}
    assert res_ai["weakness_summary"]["wrong_added"] == 1
    assert res_ai["review_summary"]["flashcards_reviewed"] == 1
    assert res_ai["review_summary"]["palace_reviews"] == 2
    assert res_ai["emotion_summary"]["ai_powered"] is True
    assert res_ai["emotion_summary"]["mood_label"] == "充实昂扬"
    assert "日语N1" in res_ai["emotion_summary"]["ai_comment"]

    # 2. 后续不带 include_ai 的后台静默刷新保留既有 AI 点评
    res_keep = client.post("/api/v1/los/profile/rebuild", json={"include_ai": False}, headers=h).get_json()["data"]
    assert res_keep["emotion_summary"]["ai_powered"] is True
    assert res_keep["emotion_summary"]["mood_label"] == "充实昂扬"

    # 3. 上游 AI 报错或返回截断垃圾时，安全降级本地统计摘要，不报 500、不落脏数据
    def _mock_llm_fail(*args, **kwargs):
        raise ai_client.AIClientError("upstream timeout")

    monkeypatch.setattr(ai_client, "complete_chat", _mock_llm_fail)
    res_fb = client.post("/api/v1/los/profile/rebuild", json={"include_ai": True}, headers=h).get_json()["data"]
    assert res_fb["emotion_summary"]["ai_powered"] is False
    assert len(res_fb["emotion_summary"]["ai_comment"]) >= 12
    assert "日语N1" in res_fb["emotion_summary"]["ai_comment"]

    # 4. 无 API Key 时直接走本地摘要（不抛异常）
    app.config["LLM_API_KEY"] = ""
    res_nokey = client.post("/api/v1/los/profile/rebuild", json={"include_ai": True}, headers=h).get_json()["data"]
    assert res_nokey["emotion_summary"]["ai_powered"] is False
    assert res_nokey["emotion_summary"]["mood_label"] == "干劲十足"
