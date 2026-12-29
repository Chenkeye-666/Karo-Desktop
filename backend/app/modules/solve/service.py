"""solve 服务层：已实现 OCR 占位（SLV-01）、提交求解（SLV-03 POST）、详情读（SLV-03 GET）、
错题本（SLV-04/05）与跨模块归属校验；解题历史（SLV-06）、引导式求解（SLV-07）、变式题（SLV-08）
仍抛 NotImplementedError，由全局 handler 转 501。
"""

import hashlib
import re
from pathlib import Path

from sqlalchemy.exc import IntegrityError

from app.common import ai_client, storage
from app.common.errors import ApiError
from app.common.response import iso_utc
from app.common.streaming import ndjson_delta, ndjson_done
from app.common.subjects import (
    DEFAULT_SUBJECT_TAG,
    is_coding_subject,
    normalize_subject_filter,
    normalize_subject_tag,
)
from app.extensions import db
from app.modules.account import service as account_service
from app.modules.solve import repository
from app.modules.solve import settings as solve_settings
from app.modules.solve.models import (
    REVIEW_STATUS_MASTERED,
    REVIEW_STATUS_NEW,
    REVIEW_STATUS_REVIEWED,
    STATUS_SOLVED,
    _utcnow,
)

MAX_INT64 = (1 << 63) - 1

SOLVE_STEP_MARK = "【解题步骤】"
SOLVE_ANSWER_MARK = "【最终答案】"
SOLVE_TAGS_MARK = "【知识点】"
SOLVE_REVIEW_MARK = "【是否需核对】"
SOLVE_MAX_STEPS = 20
SOLVE_MAX_TAGS = 5
SUBJECT_UNCATEGORIZED = DEFAULT_SUBJECT_TAG
UNCERTAIN_WORDS = ("不确定", "无法确认", "信息不足")
OCR_ALLOWED_EXTS = (".png", ".jpg", ".jpeg")
OCR_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
OCR_JPEG_MAGIC = b"\xff\xd8\xff"
SOLVE_SYSTEM_PROMPT = (
    "你是一名全科备考辅导老师。请用中文讲解，严格按以下四段固定格式输出，"
    "四段标题必须逐字保留，不要输出 JSON、不要加代码块：\n"
    "【解题步骤】\n"
    "每行一步，行首用 1. 2. 3. 编号，只写思路与推导。\n"
    "【最终答案】\n"
    "只写最终结果一行。\n"
    "【知识点】\n"
    "用顿号分隔的 1-5 个知识点标签。\n"
    "【是否需核对】\n"
    "只写“是”或“否”；信息不足、题目有歧义或你不确定时必须写“是”。"
)
SOLVE_CODING_SYSTEM_PROMPT = (
    "你是一名资深软件工程与算法面试辅导导师。请用中文讲解，严格按以下四段固定格式输出，"
    "四段标题必须逐字保留，不要输出 JSON：\n"
    "【解题步骤】\n"
    "用 1. 2. 3. 4. 编号分步写清：① 问题抽象与核心思路；② 数据结构/算法选择与时间/空间复杂度分析；"
    "③ 常见边界用例与易踩坑（空输入、越界、溢出、并发/状态机边界等）；④ 关键实现要点与简洁核心代码。\n"
    "【最终答案】\n"
    "给出一句最精炼的结论/最优复杂度或核心修复方案。\n"
    "【知识点】\n"
    "用顿号分隔的 1-5 个计算机/算法知识点标签。\n"
    "【是否需核对】\n"
    "只写“是”或“否”；题干/报错上下文不足或存在多种语义时必须写“是”。"
)
SOLVE_MOCK_REPLY = (
    "【解题步骤】\n"
    "1. 读取题干中的已知条件与待求量。\n"
    "2. 选择对应公式或定理解开中间量。\n"
    "3. 代入计算并检查单位与量级。\n\n"
    "【最终答案】\n"
    "【占位答案】当前为本地降级模式，未接入真实模型，请核对题干后重试。\n\n"
    "【知识点】\n"
    "题干理解、公式代入\n\n"
    "【是否需核对】\n"
    "是\n"
)


def normalize_question(text: str) -> str:
    """定向全半角归一化：全角空格转半角、全角 ASCII 区间减 0xFEE0，其余原样。

    空白归一为单个空格后，删除「两侧至少一侧非字母数字」的空格（压掉符号/中文与字母数字
    之间的空格），但保留「两侧都是字母数字」的空格（区分 1 2/3 vs 12/3、every day vs everyday）。
    刻意不用 NFKC（避免 x² 与 x₂ 被兼容分解成 x2 而误判重复），也不做 lower。
    """
    result = []
    for ch in text:
        if ch == "　":
            result.append(" ")
        elif "！" <= ch <= "～":
            result.append(chr(ord(ch) - 0xFEE0))
        else:
            result.append(ch)
    s = "".join(result)
    s = re.sub(r"\s+", " ", s).strip()
    s = re.sub(r"(?<![A-Za-z0-9]) | (?![A-Za-z0-9])", "", s)
    return s


def question_hash(text: str) -> str:
    """题干去重指纹：恒 64 位小写 hex，绝不空串。"""
    return hashlib.sha256(normalize_question(text).encode("utf-8")).hexdigest()


_MARKS = (SOLVE_STEP_MARK, SOLVE_ANSWER_MARK, SOLVE_TAGS_MARK, SOLVE_REVIEW_MARK)
_STEP_PREFIX_RE = re.compile(r"^\s*(?:\d{1,2}\s*[.、)．]|[(（]\s*\d{1,2}\s*[)）])\s*")


def _extract_section(text: str, mark: str):
    """提取 mark 标题到下一标题之间的内容；返回 (body, anchored)。

    anchored=True 表示 mark 与结束边界都是行首匹配；False 表示头部或结束边界
    走了非行首的 text.find 回退（正文顺口复述标题，可能误切），调用方据此强制
    needs_review。
    无该 mark 时返回 (None, True)。
    """
    m = re.search(r"(?m)^\s*" + re.escape(mark), text)
    if m:
        start = m.end()
        anchored = True
    else:
        pos = text.find(mark)
        if pos < 0:
            return None, True
        start = pos + len(mark)
        anchored = False
    end = len(text)
    for other in _MARKS:
        if other == mark:
            continue
        rel = re.search(r"(?m)^\s*" + re.escape(other), text[start:])
        if rel:
            p = start + rel.start()
        else:
            p = text.find(other, start)
            if p >= 0:
                anchored = False
        if 0 <= p < end:
            end = p
    return text[start:end].strip(), anchored


def _fallback_steps(full: str) -> list[str]:
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", full) if p.strip()]
    if not paragraphs:
        return [full] if full else ["（模型未返回可解析的解题内容）"]
    if len(paragraphs) > SOLVE_MAX_STEPS:
        head = paragraphs[: SOLVE_MAX_STEPS - 1]
        tail = "\n".join(paragraphs[SOLVE_MAX_STEPS - 1 :])
        return head + [tail]
    return paragraphs


def _split_steps(body: str) -> list[str]:
    lines = [p.strip() for p in re.split(r"\n+", body) if p.strip()]
    cleaned = [_STEP_PREFIX_RE.sub("", p).strip() for p in lines]
    steps = [s for s in cleaned if s]
    return steps[:SOLVE_MAX_STEPS]


def _parse_review_flag(section: str) -> bool:
    body = section.strip()
    has_yes = "是" in body
    has_no = "否" in body
    if has_yes and not has_no:
        return True
    if has_no and not has_yes:
        return False
    return True


def _parse_solution(text: str, subject_tag: str) -> dict:
    """四段中文模板解析 + 强兜底：任何字段类型都不许漂移。"""
    full = (text or "").strip()
    fallback_used = False
    unanchored = False

    steps_section, anchored = _extract_section(full, SOLVE_STEP_MARK)
    if not anchored:
        unanchored = True
    steps = _split_steps(steps_section) if steps_section else []
    if not steps:
        steps = _fallback_steps(full)
        fallback_used = True

    answer_section, anchored = _extract_section(full, SOLVE_ANSWER_MARK)
    if not anchored:
        unanchored = True
    final_answer = answer_section or ""
    if not final_answer:
        if steps_section is not None:
            # 有步骤但无答案：禁止「最后一段」兜底（会含【解题步骤】原文）
            final_answer = "（解答生成未完整，请核对步骤或重新求解）"
            fallback_used = True
        else:
            paragraphs = [p.strip() for p in re.split(r"\n\s*\n", full) if p.strip()]
            final_answer = paragraphs[-1] if paragraphs else full
            fallback_used = True

    tags_section, anchored = _extract_section(full, SOLVE_TAGS_MARK)
    if not anchored:
        unanchored = True
    tags = []
    if tags_section:
        for part in re.split(r"[、,，;；\s]+", tags_section):
            p = part.strip()
            if p and p != SUBJECT_UNCATEGORIZED and p not in tags:
                tags.append(p)
    if not tags:
        fallback_tag = subject_tag if subject_tag and subject_tag != SUBJECT_UNCATEGORIZED else ""
        if fallback_tag:
            tags = [fallback_tag]
        fallback_used = True
    tags = tags[:SOLVE_MAX_TAGS]

    review_section, anchored = _extract_section(full, SOLVE_REVIEW_MARK)
    if not anchored:
        unanchored = True
    if review_section is None:
        needs_review = True
        fallback_used = True
    else:
        needs_review = _parse_review_flag(review_section)
        # 关键词只在段内兜底，不看全文
        if any(word in review_section for word in UNCERTAIN_WORDS):
            needs_review = True
    if fallback_used or unanchored:
        needs_review = True

    return {
        "solution_steps": steps,
        "final_answer": final_answer.strip(),
        "knowledge_tags": tags,
        "needs_review": bool(needs_review),
    }


def _build_solve_messages(question_text: str, subject_tag: str) -> list[dict]:
    hint = f"科目：{subject_tag}\n" if subject_tag and subject_tag != SUBJECT_UNCATEGORIZED else ""
    sys_prompt = SOLVE_CODING_SYSTEM_PROMPT if is_coding_subject(subject_tag) else SOLVE_SYSTEM_PROMPT
    return [
        {"role": "system", "content": sys_prompt},
        {"role": "user", "content": f"{hint}题目：{question_text}"},
    ]


def _format_size_limit(max_bytes: int) -> str:
    if max_bytes >= 1024 * 1024 and max_bytes % (1024 * 1024) == 0:
        return f"{max_bytes // (1024 * 1024)}MB"
    if max_bytes >= 1024 * 1024:
        return f"{max_bytes / (1024 * 1024):.1f}MB"
    return f"{max_bytes} 字节"


def _dump_session(rec) -> dict:
    """详情读 10 键：数组过滤非字符串元素，字符串兜底 or ""。"""
    return {
        "id": rec.id,
        "subject_tag": rec.subject_tag or "",
        "source": rec.source or "",
        "question_text": rec.question_text or "",
        "image_url": rec.image_url or "",
        "solution_steps": [x for x in (rec.solution_steps or []) if isinstance(x, str)],
        "final_answer": rec.final_answer or "",
        "knowledge_tags": [x for x in (rec.knowledge_tags or []) if isinstance(x, str)],
        "needs_review": bool(rec.needs_review),
        "created_at": iso_utc(rec.created_at),
    }


def _dump_wrong(rec) -> dict:
    """错题 10 键：session_id/reviewed_at 可 None，数组过滤，其余字符串同 _dump_session 一律 or ""。"""
    return {
        "id": rec.id,
        "session_id": rec.session_id,
        "question_text": rec.question_text or "",
        "subject_tag": rec.subject_tag or "",
        "answer": rec.answer or "",
        "knowledge_tags": [x for x in (rec.knowledge_tags or []) if isinstance(x, str)],
        "wrong_reason": rec.wrong_reason or "",
        "review_status": rec.review_status,
        "reviewed_at": iso_utc(rec.reviewed_at),
        "created_at": iso_utc(rec.created_at),
    }


def ocr(user_id, file_storage, payload):
    """SLV-01：拍照识题。校验顺序严格照 brain：
    ensure_active_user → 取 file（无/空文件名 422）→ 扩展名白名单（422）
    → read(max_bytes + 1) → 空文件 422 → 超限 413 FILE_TOO_LARGE
    → 验魔数 422 → OCR_PROVIDER 非 mock 直接 501（先判后写，不留孤儿文件）
    → save_bytes(namespace="solve") 落盘 → 返回占位题干。
    mock 阶段不写 solve_session、不扣 AI 额度。"""
    account_service.ensure_active_user(user_id)

    if file_storage is None or not getattr(file_storage, "filename", ""):
        raise ApiError("VALIDATION_ERROR", "请上传有效的 file 文件", 422)

    filename = file_storage.filename
    ext = Path(filename or "").suffix.lower()
    if ext not in OCR_ALLOWED_EXTS:
        raise ApiError("VALIDATION_ERROR", "仅支持 png、jpg、jpeg 格式", 422)

    max_bytes = solve_settings.solve_max_image_bytes()
    raw_bytes = file_storage.read(max_bytes + 1)
    if not raw_bytes:
        raise ApiError("VALIDATION_ERROR", "上传文件内容不能为空", 422)
    if len(raw_bytes) > max_bytes:
        raise ApiError("FILE_TOO_LARGE", f"文件大小不能超过 {_format_size_limit(max_bytes)}", 413)

    if ext == ".png" and not raw_bytes.startswith(OCR_PNG_MAGIC):
        raise ApiError("VALIDATION_ERROR", "无效的 PNG 图片文件头", 422)
    if ext in (".jpg", ".jpeg") and not raw_bytes.startswith(OCR_JPEG_MAGIC):
        raise ApiError("VALIDATION_ERROR", "无效的 JPEG 图片文件头", 422)

    provider = solve_settings.ocr_provider()
    if provider not in ("mock", "vision"):
        raise ApiError("NOT_IMPLEMENTED", "OCR 供应商尚未接入", 501)

    subject_tag = normalize_subject_tag(payload.get("subject_tag"))
    image_url = storage.save_bytes(user_id, filename, raw_bytes, namespace="solve")

    if provider == "vision":
        mime = "image/png" if ext == ".png" else "image/jpeg"
        ocr_prompt = (
            "请准确识别图片中的题目文本与数学/化学公式（公式请用 LaTeX $...$ 或 $$...$$ 表示）。\n"
            "严格按以下两段输出，看不清的地方用 [?] 标注，不要脑补：\n"
            "【识别题干】\n<完整题干>\n"
            "【存疑片段】\n<每行一条不确定的片段；若完全清晰则写“无”>"
        )
        try:
            raw_ocr = ai_client.vision_extract(
                raw_bytes,
                mime_type=mime,
                prompt=ocr_prompt,
                system_prompt="你是精准的学科题目 OCR 识别助手，忠实还原题干与公式，不解题。",
                user_id=user_id,
                mock_reply=f"【识别题干】\n请核对或补充题干后点击求解\n【存疑片段】\n未配置视觉密钥，当前返回占位文本",
            )
        except ai_client.AIClientError as exc:
            raise ApiError("STREAM_INTERRUPTED", str(exc) or "识图服务暂时不可用，请重试", 502) from None

        q_text = raw_ocr.strip()
        uncertain_list: list[str] = []
        m_q = re.search(r"【识别题干】\s*([\s\S]*?)(?:【存疑片段】|$)", raw_ocr)
        if m_q and m_q.group(1).strip():
            q_text = m_q.group(1).strip()
        m_u = re.search(r"【存疑片段】\s*([\s\S]*)$", raw_ocr)
        if m_u:
            for line in m_u.group(1).splitlines():
                cleaned = line.strip(" -•*·\t")
                if cleaned and cleaned not in ("无", "无。", "暂无", "None", "none"):
                    uncertain_list.append(cleaned)
        return {
            "question_text": q_text,
            "image_url": image_url,
            "uncertain_segments": uncertain_list,
        }

    label = f"【拍照识题占位 · {subject_tag}】" if subject_tag != SUBJECT_UNCATEGORIZED else "【拍照识题占位】"
    return {
        "question_text": f"{label}请核对或补充题干后点击求解",
        "image_url": image_url,
        "uncertain_segments": ["当前为占位识别，请手动补充或修改题干"],
    }


def create_session(user_id, payload, client_tz=None):
    """SLV-03：提交求解（流式）。账号/额度校验与 db.session.remove() 都在首帧前完成；
    流结束后才解析并单事务落库，断流不落库；commit 成功后发且仅发一次 done。"""
    account_service.ensure_active_user(user_id)
    question_text = payload["question_text"]
    subject_tag = normalize_subject_tag(payload.get("subject_tag"))
    source = payload["source"]
    image_url = payload.get("image_url") or ""
    if image_url and not re.fullmatch(rf"/uploads/solve/{user_id}/[A-Za-z0-9_-]{{1,64}}\.(?:png|jpg|jpeg)", image_url):
        raise ApiError("VALIDATION_ERROR", "非法的题目图片路径", 422)
    messages = _build_solve_messages(question_text, subject_tag)
    chosen_model = solve_settings.solve_llm_model()

    db.session.remove()

    chunk_iter = ai_client.stream_chat(
        messages,
        user_id=user_id,
        client_tz=client_tz,
        mock_reply=SOLVE_MOCK_REPLY,
        model=chosen_model,
        max_tokens=solve_settings.solve_llm_max_tokens(),
        timeout=solve_settings.solve_llm_timeout_seconds(),
    )

    def _events():
        collected = []
        for delta in chunk_iter:
            if not delta:
                continue
            collected.append(delta)
            yield ndjson_delta(delta)

        full_text = "".join(collected).strip()
        if not full_text:
            raise ai_client.AIClientError()

        parsed = _parse_solution(full_text, subject_tag)
        try:
            rec = repository.create_solve_session(user_id, {
                "subject_tag": subject_tag,
                "source": source,
                "question_text": question_text,
                "image_url": image_url,
                "solution_steps": parsed["solution_steps"],
                "final_answer": parsed["final_answer"],
                "knowledge_tags": parsed["knowledge_tags"],
                "needs_review": parsed["needs_review"],
                "model": chosen_model,
                "status": STATUS_SOLVED,
            })
            db.session.commit()
            session_id = rec.id
        except Exception:
            db.session.rollback()
            raise

        yield ndjson_done({"session_id": session_id})

    return _events()


def get_session(user_id, session_id):
    """SLV-03：解题结果详情读。"""
    account_service.ensure_active_user(user_id)
    if not isinstance(session_id, int) or session_id < 1 or session_id > MAX_INT64:
        raise ApiError("NOT_FOUND", "解题记录不存在", 404)
    rec = repository.get_solve_session(user_id, session_id)
    if rec is None:
        raise ApiError("NOT_FOUND", "解题记录不存在", 404)
    return _dump_session(rec)


def create_wrong(user_id, payload):
    """SLV-04：一键收入错题本（(user_id, question_hash) 去重，重复 409）。"""
    account_service.ensure_active_user(user_id)
    rec = repository.get_solve_session(user_id, payload["session_id"])
    if rec is None:
        raise ApiError("NOT_FOUND", "解题记录不存在", 404)
    h = question_hash(rec.question_text)
    if repository.get_wrong_by_hash(user_id, h) is not None:
        raise ApiError("WRONG_DUPLICATE", "该题已在错题本中", 409)
    try:
        w = repository.create_wrong_question(user_id, {
            "session_id": rec.id,
            "question_text": rec.question_text,
            "question_hash": h,
            "subject_tag": normalize_subject_tag(rec.subject_tag),
            "answer": rec.final_answer or "",
            "knowledge_tags": [x for x in (rec.knowledge_tags or []) if isinstance(x, str)],
            "wrong_reason": (payload.get("wrong_reason") or "").strip(),
            "review_status": REVIEW_STATUS_NEW,
        })
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        raise ApiError("WRONG_DUPLICATE", "该题已在错题本中", 409)
    wrong_dump = _dump_wrong(w)
    try:
        from app.modules.los import service as los_service

        los_service.record_event(
            user_id,
            event_name="solve.wrong_added",
            event_id=f"wrong:{w.id}",
            source_module="solve",
            payload={"wrong_id": w.id, "subject_tag": w.subject_tag or SUBJECT_UNCATEGORIZED},
            occurred_at=w.created_at,
            commit=True,
        )
    except Exception:
        pass
    return {"wrong": wrong_dump}


def list_wrongs(user_id, params):
    """SLV-05：错题筛选（subject_tag/review_status 空串不筛；「高数」兼容映射「数学」）。"""
    account_service.ensure_active_user(user_id)
    subject_tag = normalize_subject_filter(params.get("subject_tag")) or ""
    review_status = (params.get("review_status") or "").strip()
    rows = repository.list_wrong_questions(user_id, {
        "subject_tag": subject_tag,
        "review_status": review_status,
    })
    return {"items": [_dump_wrong(x) for x in rows]}


def update_wrong(user_id, wrong_id, payload):
    """SLV-05：补错因 / 标记掌握（reviewed_at 联动）。"""
    account_service.ensure_active_user(user_id)
    if not payload:
        raise ApiError("VALIDATION_ERROR", "至少传入一项待更新字段", 422)
    if not isinstance(wrong_id, int) or wrong_id < 1 or wrong_id > MAX_INT64:
        raise ApiError("NOT_FOUND", "错题不存在", 404)
    rec = repository.get_wrong_question(user_id, wrong_id)
    if rec is None:
        raise ApiError("NOT_FOUND", "错题不存在", 404)

    fields = {}
    if "wrong_reason" in payload:
        fields["wrong_reason"] = (payload["wrong_reason"] or "").strip()
    if "review_status" in payload:
        new_status = payload["review_status"]
        fields["review_status"] = new_status
        if new_status in (REVIEW_STATUS_REVIEWED, REVIEW_STATUS_MASTERED):
            if rec.reviewed_at is None:
                fields["reviewed_at"] = _utcnow()
        elif new_status == REVIEW_STATUS_NEW:
            fields["reviewed_at"] = None
    was_mastered = rec.review_status == REVIEW_STATUS_MASTERED
    updated = repository.update_wrong_question(user_id, wrong_id, fields)
    db.session.commit()
    wrong_dump = _dump_wrong(updated)
    if fields.get("review_status") == REVIEW_STATUS_MASTERED and not was_mastered:
        try:
            from app.modules.los import service as los_service

            los_service.record_event(
                user_id,
                event_name="solve.wrong_mastered",
                event_id=f"wrong_mastered:{updated.id}",
                source_module="solve",
                payload={"wrong_id": updated.id, "subject_tag": updated.subject_tag or SUBJECT_UNCATEGORIZED},
                occurred_at=updated.reviewed_at or _utcnow(),
                commit=True,
            )
        except Exception:
            pass
    return {"wrong": wrong_dump}


def delete_wrong(user_id, wrong_id):
    """SLV-05：删除错题。"""
    account_service.ensure_active_user(user_id)
    if not isinstance(wrong_id, int) or wrong_id < 1 or wrong_id > MAX_INT64:
        raise ApiError("NOT_FOUND", "错题不存在", 404)
    if not repository.delete_wrong_question(user_id, wrong_id):
        raise ApiError("NOT_FOUND", "错题不存在", 404)
    db.session.commit()
    return {}


def get_linkable_resource(user_id, resource_type, resource_id):
    """跨模块只读归属：palace 链接错题用；不校验账号状态，非法/不存在一律 None。"""
    if not isinstance(resource_id, int) or resource_id < 1 or resource_id > MAX_INT64:
        return None
    if resource_type != "wrong":
        return None
    rec = repository.get_wrong_question(user_id, resource_id)
    if rec is None:
        return None
    return {"id": rec.id, "type": "wrong", "title": (rec.question_text or "")[:120], "content": rec.answer or ""}


def list_sessions(user_id, params):
    """SLV-06：按 user_id + 可选科目分页返回解题历史（created_at DESC, id DESC）。"""
    account_service.ensure_active_user(user_id)
    subject_tag = normalize_subject_filter(params.get("subject_tag")) or ""
    page = max(1, int(params.get("page") or 1))
    page_size = max(1, min(50, int(params.get("page_size") or 20)))
    rows, total = repository.list_solve_sessions(
        user_id,
        {"subject_tag": subject_tag, "page": page, "page_size": page_size},
    )
    return {
        "items": [_dump_session(r) for r in rows],
        "total": total,
        "page": page,
    }


_HINT_STAGE_META = {
    1: ("第 1 步 · 破题方向", "只点出题干最关键的已知条件、隐含约束或该先观察的切入点，绝对不要剧透最终答案或完整步骤。"),
    2: ("第 2 步 · 方法与转化", "提示应该选用哪种定理、数据结构或等价转化，并反问对方一个帮助其自己推下去的小问题，不要直接写出结果。"),
    3: ("第 3 步 · 临门一脚", "给出核心中间推导或关键公式/状态转移方向，把最后一步验证与计算留给对方自己完成。"),
}


def hints(user_id, payload, client_tz=None):
    """SLV-07：苏格拉底引导式分步求解（每次只给一层启发提示 + 引导反问，不直接剧透全解）。"""
    account_service.ensure_active_user(user_id)
    session_id = payload.get("session_id")
    question_text = (payload.get("question_text") or "").strip()
    subject_tag = normalize_subject_tag(payload.get("subject_tag"))
    step = int(payload.get("step") or 1)
    stuck_point = (payload.get("stuck_point") or "").strip()
    companion_name = (payload.get("companion_name") or "").strip()
    companion_style = (payload.get("companion_style") or "").strip()

    if session_id is not None:
        rec = repository.get_solve_session(user_id, session_id)
        if rec is None:
            raise ApiError("NOT_FOUND", "解题记录不存在", 404)
        if not question_text:
            question_text = rec.question_text or ""
        if not payload.get("subject_tag"):
            subject_tag = normalize_subject_tag(rec.subject_tag)

    stage_label, stage_rule = _HINT_STAGE_META.get(step, _HINT_STAGE_META[1])
    persona_line = (
        f"请以伴学角色「{companion_name}」的自然口吻引导（风格：{companion_style or '温柔清晰'}），但保持简短克制不喧宾夺主。\n"
        if companion_name
        else ""
    )
    sys_prompt = (
        f"{persona_line}"
        f"你正在进行苏格拉底式分步解题引导（当前阶段：{stage_label}）。\n"
        f"{stage_rule}\n"
        "请严格按以下两段输出（总字数控制在 120 字以内）：\n"
        "【启发提示】\n<一句到两句关键提示>\n"
        "【思考反问】\n<一个帮对方自己迈出下一步的简短提问>"
    )
    user_msg = f"科目：{subject_tag}\n题目：{question_text}"
    if stuck_point:
        user_msg += f"\n对方当前卡点/想法：{stuck_point}"

    mock_hints = {
        1: (
            "【启发提示】\n先圈出题目里最核心的已知条件与目标量，想想是否存在边界限制或隐含不变量。\n"
            "【思考反问】\n如果先不急着算，你能把这道题的核心关系写成一句条件式吗？"
        ),
        2: (
            "【启发提示】\n试着把原问题等价转化成你熟悉的标准模型（如方程组、单调性/双指针或经典定理）。\n"
            "【思考反问】\n你觉得目前哪一步转化能直接消掉最麻烦的未知量？"
        ),
        3: (
            "【启发提示】\n已经非常接近答案了！把上一步的中间结论代回约束条件，别忘了顺手核对极端边界值。\n"
            "【思考反问】\n代入检验后，有没有需要舍去的增根或特殊边界情况？"
        ),
    }

    db.session.remove()
    raw = ai_client.complete_chat(
        [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": user_msg},
        ],
        user_id=user_id,
        client_tz=client_tz,
        mock_reply=mock_hints[step],
        model=solve_settings.solve_llm_model(),
        max_tokens=360,
        timeout=solve_settings.solve_llm_timeout_seconds(),
    )

    hint_text = raw.strip()
    follow_up = ""
    m_h = re.search(r"【启发提示】\s*([\s\S]*?)(?:【思考反问】|$)", raw)
    if m_h and m_h.group(1).strip():
        hint_text = m_h.group(1).strip()
    m_f = re.search(r"【思考反问】\s*([\s\S]*)$", raw)
    if m_f and m_f.group(1).strip():
        follow_up = m_f.group(1).strip()

    return {
        "step": step,
        "stage_label": stage_label,
        "hint": hint_text,
        "follow_up_question": follow_up,
        "has_next": step < 3,
    }


def _parse_variants(raw: str, count: int, fallback_focus: str) -> list[dict]:
    blocks = re.split(r"(?m)^\s*【变式\s*\d+】\s*$", raw or "")
    items: list[dict] = []
    for blk in blocks:
        blk = blk.strip()
        if not blk:
            continue
        m_q = re.search(r"题干[:：]\s*([\s\S]*?)(?=\n\s*(?:提示|答案|考点)[:：]|$)", blk)
        m_h = re.search(r"提示[:：]\s*([\s\S]*?)(?=\n\s*(?:答案|考点)[:：]|$)", blk)
        m_a = re.search(r"答案[:：]\s*([\s\S]*?)(?=\n\s*(?:考点)[:：]|$)", blk)
        m_f = re.search(r"考点[:：]\s*([\s\S]*)$", blk)
        q_val = m_q.group(1).strip() if m_q else ""
        if not q_val:
            continue
        items.append({
            "question": q_val,
            "hint": m_h.group(1).strip() if m_h else "回忆原错题的破题口与边界条件。",
            "answer": m_a.group(1).strip() if m_a else "请结合原题步骤自行验算核对。",
            "focus": (m_f.group(1).strip() if m_f else fallback_focus) or fallback_focus,
        })
        if len(items) >= count:
            break
    return items


def variants(user_id, payload, client_tz=None):
    """SLV-08：基于本人错题生成同考点变式验收题（更换参数/边界条件，用于验收是否真正掌握）。"""
    account_service.ensure_active_user(user_id)
    wrong_id = int(payload["wrong_id"])
    count = int(payload.get("count") or 2)
    rec = repository.get_wrong_question(user_id, wrong_id)
    if rec is None:
        raise ApiError("NOT_FOUND", "错题不存在", 404)

    subject_tag = rec.subject_tag or SUBJECT_UNCATEGORIZED
    tags = [x for x in (rec.knowledge_tags or []) if isinstance(x, str)]
    focus_str = "、".join(tags[:3]) if tags else subject_tag
    q_text = rec.question_text or ""
    wrong_reason = rec.wrong_reason or ""

    sys_prompt = (
        f"你是一名精准的备考命题导师。请围绕原错题的同一核心考点，生成 {count} 道条件微调或边界变化的新变式练习题，"
        "用于检验学生是否真正举一反三。严格按以下格式逐题输出，不要输出多余寒暄：\n"
        "【变式1】\n"
        "题干：<清晰完整的新题干>\n"
        "提示：<一句话破题线索>\n"
        "答案：<简洁核心推导与最终结果>\n"
        "考点：<1-2 个核心考点>\n"
        "（后续依序用【变式2】…）"
    )
    user_msg = (
        f"科目：{subject_tag}\n考点：{focus_str}\n原错题：{q_text}\n"
        + (f"原参考答案：{rec.answer}\n" if rec.answer else "")
        + (f"学生之前的错因：{wrong_reason}\n" if wrong_reason else "")
        + f"请生成 {count} 道难度相当或略进阶的同考点变式题。"
    )

    mock_blocks = []
    for idx in range(1, count + 1):
        mock_blocks.append(
            f"【变式{idx}】\n"
            f"题干：围绕「{focus_str}」变式练习 #{idx}：将原题的关键条件或边界参数做一次等价改写后重新求解，并验证解的合法性。\n"
            f"提示：先对照原错题易错点（{wrong_reason or '注意前提条件与边界检验'}），再套用核心思路。\n"
            f"答案：先写出核心关系式与约束条件，代入新条件化简并做边界复核即可得出结果。\n"
            f"考点：{focus_str}"
        )
    mock_reply = "\n\n".join(mock_blocks)

    db.session.remove()
    raw = ai_client.complete_chat(
        [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": user_msg},
        ],
        user_id=user_id,
        client_tz=client_tz,
        mock_reply=mock_reply,
        model=solve_settings.solve_llm_model(),
        max_tokens=1200,
        timeout=solve_settings.solve_llm_timeout_seconds(),
    )

    parsed = _parse_variants(raw, count, focus_str)
    if not parsed:
        parsed = _parse_variants(mock_reply, count, focus_str)
    return {
        "wrong_id": wrong_id,
        "subject_tag": subject_tag,
        "items": parsed,
    }
