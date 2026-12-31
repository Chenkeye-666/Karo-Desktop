"""交互式带学导师全闭环测试：章节拆解、持久化进度断点、精讲 Prompt 策略与 SM-2/错题本闭环工具。"""

from __future__ import annotations

import json

from app.extensions import db
from app.modules.brain.models import BrainChunk, BrainFile, BrainFlashcard
from app.modules.solve.models import REVIEW_STATUS_MASTERED, REVIEW_STATUS_NEW, WrongQuestion
from app.modules.twin import agent_tools
from app.modules.twin import service as twin_service
from app.modules.twin import tutor as tutor_engine


def _register_and_login(client, phone="13900001111"):
    headers = {"X-Client-Timezone": "Asia/Shanghai"}
    r = client.post("/api/v1/account/otp/send", json={"phone": phone}, headers=headers)
    assert r.status_code == 200
    code = r.get_json()["data"]["dev_code"]
    r2 = client.post(
        "/api/v1/account/login",
        json={"phone": phone, "code": code, "device_id": f"dev-{phone}"},
        headers=headers,
    )
    assert r2.status_code == 200
    data = r2.get_json()["data"]
    return data["user"]["id"], {
        "Authorization": f"Bearer {data['access_token']}",
        "X-Client-Timezone": "Asia/Shanghai",
    }


def _seed_brain_file(user_id: int, title: str, subject_tag: str, chunk_texts: list[str]) -> BrainFile:
    bf = BrainFile(
        user_id=user_id,
        title=title,
        subject_tag=subject_tag,
        file_type="txt",
        oss_url=f"local/{title}",
        hash=f"hash_{user_id}_{title}",
        parse_status="ready",
        summary=chunk_texts[0][:80] if chunk_texts else "",
    )
    db.session.add(bf)
    db.session.flush()
    for idx, txt in enumerate(chunk_texts):
        db.session.add(
            BrainChunk(
                user_id=user_id,
                source_type="file",
                source_id=bf.id,
                seq=idx,
                content=txt,
            )
        )
    db.session.commit()
    return bf


def test_extract_file_outline_markdown_and_headingless_fallback():
    # 1. Markdown 标题精准拆章 + 区间计算
    md_chunks = [
        {"seq": 0, "content": "# 第一章 静电场与库仑定律\n点电荷之间作用力与距离平方成反比。"},
        {"seq": 1, "content": "补充例题：对称带电圆环轴线上的电场强度推导。"},
        {"seq": 2, "content": "# 第二章 高斯定理\n穿过任意闭合曲面的电通量正比于内部净电荷。"},
        {"seq": 3, "content": "## 2.1 球对称与柱对称应用\n选取高斯面的关键是让 E 与法向平行或垂直。"},
        {"seq": 4, "content": "# 第三章 电势与电势能\n静电场环路积分为零，引入保守力势能。"},
    ]
    sections = tutor_engine.extract_file_outline(md_chunks, max_sections=8)
    assert len(sections) == 4
    assert sections[0]["title"] == "第一章 静电场与库仑定律"
    assert (sections[0]["chunk_start"], sections[0]["chunk_end"]) == (0, 1)
    assert sections[1]["title"] == "第二章 高斯定理"
    assert (sections[1]["chunk_start"], sections[1]["chunk_end"]) == (2, 2)
    assert sections[3]["chunk_end"] == 4

    # 2. 反例：完全无标题的纯连续文本也能均匀分组并提取干净节名
    plain_chunks = [
        {"seq": i, "content": f"这是第 {i + 1} 段关于电磁感应与楞次定律的连续正文内容，没有任何标题符号。"}
        for i in range(10)
    ]
    fallback = tutor_engine.extract_file_outline(plain_chunks, max_sections=6)
    assert 3 <= len(fallback) <= 6
    assert fallback[0]["chunk_start"] == 0
    assert fallback[-1]["chunk_end"] == 9
    assert all(sec["title"] for sec in fallback)


def test_study_session_rest_lifecycle_and_auto_outline(app, client):
    user_id, headers = _register_and_login(client, "13900001122")
    other_id, other_headers = _register_and_login(client, "13900001123")

    with app.app_context():
        bf = _seed_brain_file(
            user_id,
            "大学物理电磁学讲义.md",
            "大学物理",
            [
                "# 第一章 静电场\n库仑定律与叠加原理。",
                "# 第二章 高斯定理\n闭合曲面的电通量计算。",
                "# 第三章 稳恒磁场\n毕奥萨伐尔定律与安培环路定理。",
            ],
        )
        file_id = bf.id

    # 1. 按资料一键拆章创建带学计划
    r = client.post(
        "/api/v1/twin/study-sessions",
        json={"source_file_id": file_id},
        headers=headers,
    )
    assert r.status_code == 201
    sess = r.get_json()["data"]
    assert sess["status"] == "active"
    assert sess["subject_tag"] == "大学物理"
    assert sess["total_steps"] == 3
    assert sess["steps"][0]["status"] == "in_progress"
    assert sess["steps"][0]["chunk_start"] == 0

    # 2. 越权校验：他人不能读取或创建他人资料的计划
    r_other = client.post(
        "/api/v1/twin/study-sessions",
        json={"source_file_id": file_id},
        headers=other_headers,
    )
    assert r_other.status_code == 404
    r_patch_other = client.patch(
        f"/api/v1/twin/study-sessions/{sess['id']}",
        json={"step_index": 0, "step_status": "done"},
        headers=other_headers,
    )
    assert r_patch_other.status_code == 404

    # 3. 逐节推进：第 1 节通关后焦点与断点自动跳到第 2 节
    r2 = client.patch(
        f"/api/v1/twin/study-sessions/{sess['id']}",
        json={"step_index": 0, "step_status": "done", "step_note": "库仑定律掌握扎实"},
        headers=headers,
    )
    assert r2.status_code == 200
    s2 = r2.get_json()["data"]
    assert s2["done_steps"] == 1
    assert s2["current_step_index"] == 1
    assert s2["next_chunk_offset"] == 1
    assert s2["steps"][1]["status"] == "in_progress"

    # 4. 全部通关后自动标 completed
    client.patch(
        f"/api/v1/twin/study-sessions/{sess['id']}",
        json={"step_index": 1, "step_status": "done"},
        headers=headers,
    )
    r_done = client.patch(
        f"/api/v1/twin/study-sessions/{sess['id']}",
        json={"step_index": 2, "step_status": "done"},
        headers=headers,
    )
    assert r_done.status_code == 200
    s_done = r_done.get_json()["data"]
    assert s_done["status"] == "completed"
    assert s_done["progress_pct"] == 100

    # 5. 列表与删除
    r_list = client.get("/api/v1/twin/study-sessions", headers=headers)
    assert r_list.status_code == 200
    assert r_list.get_json()["data"]["active"] is None
    assert len(r_list.get_json()["data"]["items"]) == 1

    r_del = client.delete(f"/api/v1/twin/study-sessions/{sess['id']}", headers=headers)
    assert r_del.status_code == 200
    assert r_del.get_json()["data"]["deleted"] is True


def test_tutor_prompt_mode_and_comfort_guardrail():
    portrait = {"user": {"goal": "15天期末冲刺"}, "tags": {"habits": [], "weakness": ["电磁学"]}}
    active_sess = {
        "id": 7,
        "title": "《大学物理》精讲复习",
        "subject_tag": "大学物理",
        "source_file_id": 12,
        "source_file_title": "大学物理.md",
        "next_chunk_offset": 3,
        "status": "active",
        "current_step_index": 1,
        "total_steps": 3,
        "done_steps": 1,
        "steps": [
            {"id": "s1", "title": "静电场", "status": "done", "chunk_start": 0, "chunk_end": 2},
            {"id": "s2", "title": "高斯定理", "status": "in_progress", "chunk_start": 3, "chunk_end": 5},
            {"id": "s3", "title": "电势", "status": "pending", "chunk_start": 6, "chunk_end": 8},
        ],
    }

    # 1. 带学模式：注入持久化断点，放开篇幅并要求小步精讲 + 1 题小测
    msgs_tutor = twin_service._build_llm_messages(
        portrait,
        "a3",
        "calm",
        "正常节奏",
        [],
        "继续讲下一节吧",
        quick_scene="tutor",
        active_study_session=active_sess,
    )
    sys_tutor = msgs_tutor[0]["content"]
    assert "精讲带学模式已激活" in sys_tutor
    assert "next_chunk_offset=3" in sys_tutor
    assert "👉 2. [in_progress] 高斯定理" in sys_tutor
    assert "避免长篇大论" not in sys_tutor

    # 2. 反例：即便有活跃带学计划，用户点求安慰(comfort)或崩溃(crushed)时绝不强推说教小测
    msgs_comfort = twin_service._build_llm_messages(
        portrait,
        "a1",
        "crushed",
        "温柔安抚",
        [],
        "今天真的学不动了好累",
        quick_scene="comfort",
        active_study_session=active_sess,
    )
    sys_comfort = msgs_comfort[0]["content"]
    assert "精讲带学模式已激活" not in sys_comfort
    assert "篇幅自然精炼" in sys_comfort


def test_agent_tutor_and_review_closure_tools(app, client):
    user_id, _ = _register_and_login(client, "13900001133")
    other_id, _ = _register_and_login(client, "13900001134")

    with app.app_context():
        bf = _seed_brain_file(
            user_id,
            "数字逻辑笔记.md",
            "数字逻辑",
            [
                "# 一、卡诺图化简\n相邻最小项合并消去互补变量。",
                "# 二、组合逻辑冒险\n增加冗余项消除静态 1 冒险。",
            ],
        )
        card = BrainFlashcard(
            user_id=user_id,
            subject_tag="数字逻辑",
            front="如何用卡诺图消除静态 1 冒险？",
            back="在相切的两个卡诺圈之间补充一个覆盖公共边界的冗余圈。",
        )
        db.session.add(card)
        db.session.commit()
        file_id = bf.id
        card_id = card.id

        # 1. get_file_outline 正常拆章 & 跨用户越权拒绝
        out_res = agent_tools.execute_agent_tool(user_id, "get_file_outline", {"file_id": file_id})
        assert out_res["ok"] is True
        assert len(out_res["data"]["sections"]) == 2

        out_denied = agent_tools.execute_agent_tool(other_id, "get_file_outline", {"file_id": file_id})
        assert out_denied["ok"] is False

        # 2. manage_study_session: 未建计划就 advance 优雅返回 ok=False
        adv_empty = agent_tools.execute_agent_tool(user_id, "manage_study_session", {"action": "advance"})
        assert adv_empty["ok"] is False

        # 3. manage_study_session: start -> advance -> complete 全闭环
        st_res = agent_tools.execute_agent_tool(
            user_id,
            "manage_study_session",
            {"action": "start", "source_file_id": file_id},
            avatar_id="a3",
        )
        assert st_res["ok"] is True
        assert st_res["data"]["session"]["total_steps"] == 2

        adv_res = agent_tools.execute_agent_tool(
            user_id,
            "manage_study_session",
            {"action": "advance", "step_status": "done", "next_chunk_offset": 1, "note": "画圈熟练"},
        )
        assert adv_res["ok"] is True
        assert adv_res["data"]["session"]["done_steps"] == 1
        assert adv_res["data"]["session"]["next_chunk_offset"] == 1

        # 4. review_flashcard 真更新 SM-2 状态，且拒绝 bool/越界 quality
        bad_bool = agent_tools.execute_agent_tool(
            user_id, "review_flashcard", {"card_id": card_id, "quality": True}
        )
        assert bad_bool["ok"] is False
        bad_range = agent_tools.execute_agent_tool(
            user_id, "review_flashcard", {"card_id": card_id, "quality": 9}
        )
        assert bad_range["ok"] is False

        rev_ok = agent_tools.execute_agent_tool(
            user_id, "review_flashcard", {"card_id": card_id, "quality": 4}
        )
        assert rev_ok["ok"] is True
        assert rev_ok["data"]["repetitions"] == 1
        assert rev_ok["data"]["interval_days"] == 1

        # 5. record_wrong_question 收录新盲区 + 重复收录幂等不崩流 + update_wrong_status 标掌握
        rec1 = agent_tools.execute_agent_tool(
            user_id,
            "record_wrong_question",
            {
                "question_text": "为什么 F = AB + A'C 在 B=C=1 时会产生静态 1 冒险？",
                "answer": "A 从 1 变 0 经反相器有延迟，瞬间两项同时为 0，加冗余项 BC 消除。",
                "subject_tag": "数字逻辑",
                "wrong_reason": "忘记检查两圈相切处",
                "knowledge_tags": ["卡诺图", "竞争冒险"],
            },
        )
        assert rec1["ok"] is True
        assert rec1["data"]["duplicate"] is False
        wrong_id = rec1["data"]["wrong_id"]

        rec_dup = agent_tools.execute_agent_tool(
            user_id,
            "record_wrong_question",
            {
                "question_text": "为什么 F = AB + A'C 在 B=C=1 时会产生静态 1 冒险？",
                "answer": "加冗余项 BC 消除。",
                "subject_tag": "数字逻辑",
                "wrong_reason": "再次提醒：相切卡诺圈需补冗余项",
            },
        )
        assert rec_dup["ok"] is True
        assert rec_dup["data"]["duplicate"] is True
        assert rec_dup["data"]["wrong_id"] == wrong_id

        upd_res = agent_tools.execute_agent_tool(
            user_id,
            "update_wrong_status",
            {"wrong_id": wrong_id, "review_status": "mastered"},
        )
        assert upd_res["ok"] is True
        w_row = db.session.get(WrongQuestion, wrong_id)
        assert w_row is not None
        assert w_row.review_status == REVIEW_STATUS_MASTERED
        assert w_row.reviewed_at is not None


def test_proactive_note_reply_message_role_order_and_crushed_guard(app, client, monkeypatch):
    """小纸条回信发给 LLM 时必须以 user 为首条非 system 消息、足额 max_tokens，且不误杀温柔口癖。"""
    from app.common import ai_client
    from app.modules.twin.models import NotificationLog

    user_id, headers = _register_and_login(client, "13900001155")
    with app.app_context():
        note = NotificationLog(
            user_id=user_id,
            scene="care_crushed",
            title="特许你歇一会儿",
            content="今天累了就别硬扛，先盖好被子歇一会儿。",
            local_date="2026-12-30",
            status="delivered",
        )
        db.session.add(note)
        db.session.commit()
        note_id = note.id

    captured = {}

    def _fake_complete_chat(messages, **kwargs):
        captured["messages"] = messages
        captured["max_tokens"] = kwargs.get("max_tokens")
        # 含日常温柔/傲娇口癖「必须」「赶紧」，不应被 care_crushed 误杀
        return "（耳尖一下子红透，别过脸小声哼了一声）谁、谁说今天必须给你亲亲了！小笨蛋赶紧早点睡，明天精神好了再说！"

    monkeypatch.setattr(twin_service, "_is_real_llm_configured", lambda: True)
    monkeypatch.setattr(ai_client, "complete_chat", _fake_complete_chat)

    r = client.post(
        f"/api/v1/twin/proactive/{note_id}/reply",
        json={"content": "为什么没有亲亲", "avatar_id": "a3", "call_name": "小笨蛋"},
        headers=headers,
    )
    assert r.status_code == 200
    data = r.get_json()["data"]
    assert data["assistant_reply"]["ai_generated"] is True
    assert "早点睡" in data["assistant_reply"]["content"]
    # 校验 messages 协议：system 后第一条必为 user，绝不以 assistant 开头，且 max_tokens 足够推理模型输出
    msgs = captured["messages"]
    assert msgs[0]["role"] == "system"
    assert msgs[1]["role"] == "user"
    assert "特许你歇一会儿" in msgs[0]["content"]
    assert captured["max_tokens"] >= 1024

    # 反例：若在 care_crushed 真的输出了高压催学词「刷题」「冲刺」，仍应被拦截降级
    monkeypatch.setattr(ai_client, "complete_chat", lambda *a, **kw: "别歇了，快起来刷题冲刺！")
    r2 = client.post(
        f"/api/v1/twin/proactive/{note_id}/reply",
        json={"content": "那我继续躺会儿", "avatar_id": "a3"},
        headers=headers,
    )
    assert r2.status_code == 200
    assert r2.get_json()["data"]["assistant_reply"]["ai_generated"] is False


def test_proactive_notes_isolated_per_avatar(app, client):
    """不同学伴的小纸条盒、限频与冷却严格按 avatar_id 隔离，绝不串台。"""
    from datetime import datetime
    from zoneinfo import ZoneInfo

    user_id, headers = _register_and_login(client, "13900001166")
    shanghai = ZoneInfo("Asia/Shanghai")
    t_day = datetime(2026, 12, 30, 2, 0, 0)  # 上海 10:00

    with app.app_context():
        # a1 领取自己的第一张纸条
        res_a1 = twin_service.list_proactive(user_id, client_tz=shanghai, now_utc=t_day, avatar_id="a1")
        assert len(res_a1["items"]) == 1
        assert res_a1["items"][0]["avatar_id"] == "a1"
        a1_note_id = res_a1["items"][0]["id"]

        # 切换到 a3（斯卡蕾特）：独立生成 a3 自己的纸条，看不到 a1 的纸条，也不受 a1 同类冷却拦截
        res_a3 = twin_service.list_proactive(user_id, client_tz=shanghai, now_utc=t_day, avatar_id="a3")
        assert len(res_a3["items"]) == 1
        assert res_a3["items"][0]["avatar_id"] == "a3"
        assert res_a3["items"][0]["id"] != a1_note_id

        # 再切回 a1 查接口：只看到 a1 的纸条，看不到 a3 的纸条
        res_a1_again = twin_service.list_proactive(user_id, client_tz=shanghai, now_utc=t_day, avatar_id="a1")
        assert [it["id"] for it in res_a1_again["items"]] == [a1_note_id]

    # HTTP 接口带 ?avatar_id=a3 同样严格隔离：所有返回均为 a3 纸条且绝不混入 a1 的纸条
    r_http = client.get("/api/v1/twin/proactive?avatar_id=a3", headers=headers)
    assert r_http.status_code == 200
    items = r_http.get_json()["data"]["items"]
    assert len(items) >= 1
    assert all(it["avatar_id"] == "a3" for it in items)
    assert a1_note_id not in [it["id"] for it in items]


def test_inline_thought_filter_streaming_and_math_safety(monkeypatch):
    """InlineThoughtFilter 流式剥离跨片/未闭合 <analysis>/<think> 及乱码符，同时 100% 保护数学不等式。"""
    import io
    import urllib.request
    from app.common import ai_client

    # 1. 跨 SSE 切片拆开的 <analysis>...</analysis> 与孤立 </think>
    f1 = ai_client.InlineThoughtFilter()
    pieces = [
        "先看重点：\n",
        "<anal",
        "ysis>\nLet me chronologically work through chunks...\n</anal",
        "ysis>\n\n",
        "高斯定理核心是闭合曲面电通量。",
        "</thi",
        "nk>\n继续出题。",
    ]
    out1 = "".join(f1.feed(p) for p in pieces) + f1.flush()
    assert out1 == "先看重点：\n高斯定理核心是闭合曲面电通量。继续出题。"
    assert f1.saw_thought is True

    # 2. 反例：思考块在 max_tokens 耗尽处被腰斩（未闭合且尾部含 UTF-8 截断符 \ufffd）
    f2 = ai_client.InlineThoughtFilter()
    out2 = f2.feed("前文。\n<analysis>\nChunk 3: U=q/(4πε\ufffd") + f2.flush()
    assert out2 == "前文。\n"
    assert "\ufffd" not in out2
    assert "analysis" not in out2

    # 3. 数学不等式与普通尖括号 100% 保留（包括逐字符极端切分）
    math_text = "当 $r < R$ 时 $E=0$；若 $r<t$ 且 $a<b$，<div>ok</div> 末尾<"
    f3 = ai_client.InlineThoughtFilter()
    out3 = "".join(f3.feed(ch) for ch in math_text) + f3.flush()
    assert out3 == math_text
    assert f3.saw_thought is False

    # 4. 非流式 strip_inline_thoughts 清理
    assert ai_client.strip_inline_thoughts("<THINK>secret</THINK>\n答案是 $x<1$\ufffd") == "答案是 $x<1$"

    # 5. _iter_openai_sse_step 端到端剥离 SSE 中的 <analysis> 同时保留合法 tool_calls 与可见增量
    sse_lines = [
        'data: {"choices":[{"delta":{"content":"<anal"}}]}\n',
        'data: {"choices":[{"delta":{"content":"ysis>plan tool call</analysis>好的，"}}]}\n',
        'data: {"choices":[{"delta":{"content":"先看 $r < R$。"}}]}\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"get_file_outline","arguments":"{\\"file_id\\":12}"}}]}}]}\n',
        "data: [DONE]\n",
    ]
    raw_bytes = "".join(sse_lines).encode("utf-8")

    class _FakeResp(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *args):
            self.close()

    monkeypatch.setattr(urllib.request, "urlopen", lambda req, timeout=30: _FakeResp(raw_bytes))
    events = list(
        ai_client._iter_openai_sse_step(
            "https://example.test/v1/chat/completions",
            "sk-test",
            {"model": "test", "messages": []},
            10.0,
            30.0,
            has_tools=True,
        )
    )
    deltas = "".join(ev["text"] for ev in events if ev["type"] == "delta")
    tool_events = [ev["tool_calls"] for ev in events if ev["type"] == "tool_calls"]
    assert deltas == "好的，先看 $r < R$。"
    assert len(tool_events) == 1
    assert tool_events[0][0]["function"]["name"] == "get_file_outline"


def test_extract_file_outline_handles_rag_overlap_and_split_headings():
    """兼容 rag.py 切片伪影：粘连引用、折行编号标题、相邻切片重叠悬挂标题与正文编号列表干扰。"""
    chunks = [
        {
            "seq": 0,
            "content": "# 大学物理期末复习清单> 根据录音整理。---\n## 一、试卷结构\n总分 100 分。",
        },
        {
            "seq": 1,
            "content": "## 二、电学部分\n### 1. 电场强度\n1. 建立坐标系\n2. 选取电荷元\n### 2.\n场强叠加与高斯定理\n正文说明超过六十个字，确保该标题在切片 1 已拥有完整正文不会被当成悬挂尾标题，继续补充高斯面选取原则与对称性分析步骤。",
        },
        {
            "seq": 2,
            "content": "### 2.\n场强叠加与高斯定理\n（80 字重叠回声）\n- 球对称分布\n## 三、磁学部分",
        },
        {
            "seq": 3,
            "content": "- 球对称分布\n---\n## 三、磁学部分\n### 1. 毕奥萨伐尔定律\n无限长直导线磁场公式。",
        },
        {
            "seq": 4,
            "content": "### 2. 安培环路定理\n右手螺旋定则判断正负号。\n## 四、电磁感应部分",
        },
        {
            "seq": 5,
            "content": "右手螺旋定则判断正负号。\n---\n## 四、电磁感应部分\n法拉第电磁感应定律与楞次定律。",
        },
    ]

    # 1. max_sections=4 时优先选出 4 个 ## 大章，且悬挂尾标题（三、四）精准归属到正文开始的下一片（3 与 5）
    sections = tutor_engine.extract_file_outline(chunks, max_sections=4)
    assert [s["title"] for s in sections] == [
        "一、试卷结构",
        "二、电学部分",
        "三、磁学部分",
        "四、电磁感应部分",
    ]
    assert [(s["chunk_start"], s["chunk_end"]) for s in sections] == [
        (0, 0),
        (1, 2),
        (3, 4),
        (5, 5),
    ]

    # 2. max_sections=12 时 L3 折行标题正常拼接、正文「1. 建立坐标系」绝不混入、重叠回声绝不重复
    detailed = tutor_engine.extract_file_outline(chunks, max_sections=12)
    titles = [s["title"] for s in detailed]
    assert "1. 建立坐标系" not in titles
    assert "2. 选取电荷元" not in titles
    assert titles.count("三、磁学部分") == 1
    assert titles.count("四、电磁感应部分") == 1
    # 切片 1 已含长正文的「2. 场强叠加与高斯定理」保留在 chunk 1（而非重复到 chunk 2）
    assert titles.count("2. 场强叠加与高斯定理") <= 1


def test_twin_stream_rescue_finalization_after_thought_only_round(app, client, monkeypatch):
    """当多步工具后的收尾轮因模型思考耗尽而输出为空时，自动补发纯 [system,...,user] 收尾请求并采用精讲 4096 额度。"""
    from app.common import ai_client

    user_id, headers = _register_and_login(client, "13900001177")
    with app.app_context():
        bf = _seed_brain_file(
            user_id,
            "大学物理清单.md",
            "大学物理",
            [
                "## 一、电学部分\n静电场与高斯定理。",
                "## 二、磁学部分\n安培环路定理与洛伦兹力。",
            ],
        )
        file_id = bf.id

    calls: list[dict] = []

    def _fake_stream_chat_step(messages, *, tools=None, max_tokens=None, **kwargs):
        call_idx = len(calls)
        calls.append({"messages": list(messages), "tools": tools, "max_tokens": max_tokens})
        if call_idx == 0:
            yield {"type": "delta", "text": "（翻出你的清单）"}
            yield {
                "type": "tool_calls",
                "tool_calls": [
                    {
                        "id": "call_outline_1",
                        "type": "function",
                        "function": {
                            "name": "get_file_outline",
                            "arguments": json.dumps({"file_id": file_id}),
                        },
                    }
                ],
            }
            return
        if call_idx == 1:
            # 模拟思考块耗尽被 InlineThoughtFilter 完全剥离，本轮无可见 delta 且无工具调用
            return
        # 第 2 次（rescue 收尾）：返回完整中文精讲与小测
        yield {"type": "delta", "text": "第一节先攻克电学部分的高斯定理，小测：真空中闭合球面内无电荷时电通量是多少？"}

    monkeypatch.setattr(twin_service, "_is_real_llm_configured", lambda: True)
    monkeypatch.setattr(ai_client, "stream_chat_step", _fake_stream_chat_step)

    r = client.post(
        "/api/v1/twin/messages",
        json={
            "content": "照着我的资料按节硬核精讲并出题验收",
            "avatar_id": "a3",
            "quick_scene": "tutor",
        },
        headers=headers,
    )
    assert r.status_code == 200
    body = r.get_data(as_text=True)
    events = [json.loads(line) for line in body.splitlines() if line.strip()]
    done_ev = next(ev for ev in events if ev.get("type") == "done")
    assert "高斯定理" in done_ev["data"]["message"]["content"]
    assert "电通量是多少" in done_ev["data"]["message"]["content"]
    assert len(calls) == 3

    # 校验精讲模式启用了 TWIN_TUTOR_MAX_TOKENS (4096)
    assert calls[0]["max_tokens"] == twin_service.TWIN_TUTOR_MAX_TOKENS == 4096
    # 校验 rescue 请求使用 tools=None 且消息角色严格纯洁（不含 role='tool' / tool_calls，100% 兼容任意中转）
    rescue_call = calls[2]
    assert rescue_call["tools"] is None
    assert rescue_call["max_tokens"] == 4096
    assert all(m.get("role") in ("system", "user", "assistant") for m in rescue_call["messages"])
    assert all("tool_calls" not in m for m in rescue_call["messages"])
    assert rescue_call["messages"][-1]["role"] == "user"
    assert "电学部分" in rescue_call["messages"][-1]["content"]

    # 补测：无工具普通对话若首轮思考耗尽为空，同样自动触发纯净 rescue 收尾而不报 STREAM_INTERRUPTED
    plain_calls: list[dict] = []

    def _fake_plain_rescue(messages, *, tools=None, max_tokens=None, **kwargs):
        idx = len(plain_calls)
        plain_calls.append({"messages": list(messages), "tools": tools, "max_tokens": max_tokens})
        if idx == 0:
            return
        yield {"type": "delta", "text": "哼，高斯定理记住闭合曲面内净电荷就行了。"}

    monkeypatch.setattr(ai_client, "stream_chat_step", _fake_plain_rescue)
    r2 = client.post(
        "/api/v1/twin/messages",
        json={"content": "一句话总结高斯定理", "avatar_id": "a3"},
        headers=headers,
    )
    assert r2.status_code == 200
    events2 = [json.loads(line) for line in r2.get_data(as_text=True).splitlines() if line.strip()]
    done_ev2 = next(ev for ev in events2 if ev.get("type") == "done")
    assert "闭合曲面内净电荷" in done_ev2["data"]["message"]["content"]
    assert len(plain_calls) == 2
    assert plain_calls[0]["max_tokens"] == twin_service.TWIN_CHAT_MAX_TOKENS == 3072
    assert plain_calls[1]["tools"] is None


def test_delete_single_message_ownership_and_alternating_history(app, client):
    """单条消息删除严格校验归属与边界，且删后短期上下文自动归一为严格交替 [system, user, assistant, ..., user]。"""
    from app.modules.twin import repository as twin_repo

    user_id, headers = _register_and_login(client, "13900001188")
    _, other_headers = _register_and_login(client, "13900001189")

    with app.app_context():
        u1, a1 = twin_repo.add_twin_message_pair(
            user_id,
            avatar_id="a3",
            user_content="第一问：高斯定理",
            assistant_content="第一答：闭合曲面电通量",
        )
        u2, a2 = twin_repo.add_twin_message_pair(
            user_id,
            avatar_id="a3",
            user_content="第二问：按节精讲",
            assistant_content="乱码回复 <analysis>",
        )
        db.session.commit()
        ids = (u1.id, a1.id, u2.id, a2.id)

    # 1. 他人越权删除 / 不存在 / 非法 ID 统一 404 NOT_FOUND
    r_other = client.delete(f"/api/v1/twin/messages/{ids[3]}", headers=other_headers)
    assert r_other.status_code == 404
    assert r_other.get_json()["error"]["code"] == "NOT_FOUND"
    assert client.delete("/api/v1/twin/messages/0", headers=headers).status_code == 404
    assert client.delete("/api/v1/twin/messages/999999999", headers=headers).status_code == 404

    # 2. 本人精准删除乱码回复 a2，其余 3 条完好保留；重复删除返回 404
    r_del = client.delete(f"/api/v1/twin/messages/{ids[3]}", headers=headers)
    assert r_del.status_code == 200
    assert r_del.get_json()["data"] == {"deleted": True, "id": ids[3]}
    assert client.delete(f"/api/v1/twin/messages/{ids[3]}", headers=headers).status_code == 404

    r_list = client.get("/api/v1/twin/messages?avatar_id=a3", headers=headers)
    assert r_list.status_code == 200
    remaining_ids = [item["id"] for item in r_list.get_json()["data"]["items"]]
    assert ids[3] not in remaining_ids
    assert set(remaining_ids) == {ids[0], ids[1], ids[2]}

    # 3. 删后上下文归一化压力测试：开头孤立 assistant + 连续 assistant + 连续 user 全部归一为严格交替角色
    portrait = {"user": {"goal": "期末复习"}, "tags": {"habits": [], "weakness": []}}
    messy_history = [
        {"role": "assistant", "content": "开头孤立的旧回复（原提问已删）"},
        {"role": "user", "content": "第一问"},
        {"role": "assistant", "content": "第一答前半"},
        {"role": "assistant", "content": "第二答（中间提问已删）"},
        {"role": "user", "content": "第二问（对应乱码回复已删）"},
    ]
    built = twin_service._build_llm_messages(
        portrait,
        "a3",
        "calm",
        "正常",
        messy_history,
        "重新给我讲一遍",
    )
    roles = [m["role"] for m in built]
    assert roles == ["system", "user", "assistant", "user"]
    assert "开头孤立" not in built[1]["content"]
    assert "第一答前半" in built[2]["content"] and "第二答" in built[2]["content"]
    assert "第二问" in built[3]["content"] and "重新给我讲一遍" in built[3]["content"]



