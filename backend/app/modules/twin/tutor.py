"""交互式带学导师核心工具：长资料章节目录提取、复习计划规范化与断点 Prompt 锚点。"""

from __future__ import annotations

import math
import re

VALID_STEP_STATUSES = ("pending", "in_progress", "done", "review")
VALID_SESSION_STATUSES = ("active", "completed", "archived")
MAX_STUDY_STEPS = 20

_MD_HEADING_RE = re.compile(r"^(#{1,4})\s+(.+?)\s*#*\s*$")
_MD_BARE_NUM_RE = re.compile(r"^(?:\d{1,2}(?:\.\d{1,2}){0,2}|[一二三四五六七八九十]{1,3})[.、．:：]?$")
_CN_CHAPTER_RE = re.compile(
    r"^(第[一二三四五六七八九十百零0-9]+[章节讲课篇部回][\s:：、.\-]*.*)$"
)
_CN_NUM_HEADING_RE = re.compile(r"^([一二三四五六七八九十]{1,3}[、.．]\s*[^\n]{2,42})$")
_ARABIC_HEADING_RE = re.compile(r"^(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?[\s、.．]+[^\n]{2,42})$")


def _clean_heading_text(raw: str, *, max_len: int = 48) -> str:
    text = str(raw or "").strip()
    # 剥离切片器粘连在标题尾部的 Markdown 引用/分割线（如 "# 复习清单> 根据..."）
    text = re.split(r"\s*(?:>\s|---{1,})", text, maxsplit=1)[0]
    text = re.sub(r"[`*_~]+", "", text)
    text = re.sub(r"\s+", " ", text).strip(" :：-—|·")
    if len(text) > max_len:
        text = text[: max_len - 1].rstrip() + "…"
    return text


def _extract_markdown_headings_from_chunk(content: str) -> list[tuple[int, str, int]]:
    """提取单个切片中的 Markdown # 标题及标题后正文长度，自动拼接被分句器拆断的「### 3.\\n标题正文」。"""
    lines = str(content or "").splitlines()
    hits: list[tuple[int, str, int]] = []
    idx = 0
    while idx < len(lines) and idx < 40:
        s = lines[idx].strip()
        m = _MD_HEADING_RE.match(s)
        if m:
            level = len(m.group(1))
            raw_title = m.group(2).strip()
            # 切片器有时会在「### 2. 电场强度」的句点后折行，把下一行拼回来还原完整标题
            if _MD_BARE_NUM_RE.match(raw_title) and idx + 1 < len(lines):
                nxt = lines[idx + 1].strip()
                if nxt and not nxt.startswith(("#", "-", "*", ">", "```", "|")):
                    raw_title = f"{raw_title} {nxt}"
                    idx += 1
            title = _clean_heading_text(raw_title)
            if len(title) >= 2 and not _MD_BARE_NUM_RE.match(title):
                trailing_len = sum(len(ln.strip()) for ln in lines[idx + 1 :])
                hits.append((level, title, trailing_len))
        idx += 1
    return hits


def _dedupe_adjacent_overlap_headings(headings: list[dict]) -> list[dict]:
    """合并因滑动窗口重叠（DEFAULT_CHUNK_OVERLAP）在相邻切片重复出现的同一标题。

    - 若前一切片中的该标题几乎没有后续正文（trailing_body_len < 60，即粘在切片末尾的悬挂标题），
      丢弃前一切片副本，保留后一切片（正文真正开始的位置）；
    - 否则保留前一切片，丢弃后一切片的重叠回声。
    """
    deduped: list[dict] = []
    for h in headings:
        norm_title = h["title"].lower()
        dup_pos = None
        for pos in range(len(deduped) - 1, -1, -1):
            prev = deduped[pos]
            if prev["idx"] < h["idx"] - 1:
                break
            if prev["idx"] == h["idx"] - 1 and prev["title"].lower() == norm_title:
                dup_pos = pos
                break
        if dup_pos is None:
            deduped.append(h)
            continue
        prev = deduped[dup_pos]
        if int(prev.get("trailing_body_len", 0)) < 60:
            deduped.pop(dup_pos)
            deduped.append(h)
        # 否则保留 prev，跳过当前重叠副本
    return deduped


def _is_plausible_plain_heading(line: str) -> tuple[int, str] | None:
    """无 Markdown # 标题的纯文本/PDF 章节识别（绝不把普通步骤列表「1. 建立坐标系」当一级章）。"""
    s = line.strip()
    if not s or len(s) < 2 or len(s) > 72:
        return None

    if s.startswith(("```", "|", ">", "-", "*", "+")) or s.endswith(("。", "？", "！", "；", ";")):
        return None

    m = _CN_CHAPTER_RE.match(s)
    if m:
        title = _clean_heading_text(m.group(1))
        if 2 <= len(title) <= 44:
            return 1, title

    m = _CN_NUM_HEADING_RE.match(s)
    if m:
        title = _clean_heading_text(m.group(1))
        if 3 <= len(title) <= 40:
            return 2, title

    m = _ARABIC_HEADING_RE.match(s)
    if m:
        title = _clean_heading_text(m.group(1))
        if "=" in title or not re.search(r"[\u4e00-\u9fffA-Za-z]{2,}", title):
            return None
        if 3 <= len(title) <= 42:
            return 3, title

    return None


def _extract_snippet(text: str, *, max_len: int = 58) -> str:
    cleaned = re.sub(r"[#`*>\[\]]+", " ", str(text or ""))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 1].rstrip() + "…"


def _fallback_section_title(text: str, index: int) -> str:
    """无显式标题时从首段抽取一句干净主题作为节名。"""
    cleaned = re.sub(r"[#`*>\[\]]+", " ", str(text or ""))
    first_line = next((ln.strip() for ln in cleaned.splitlines() if ln.strip()), "")
    first_clause = re.split(r"[。！？!?；;\n]", first_line)[0].strip()
    first_clause = re.sub(r"\s+", " ", first_clause)
    if len(first_clause) >= 4:
        if len(first_clause) > 26:
            first_clause = first_clause[:25].rstrip() + "…"
        return f"第 {index} 节 · {first_clause}"
    return f"第 {index} 节（核心精读）"


def extract_file_outline(chunks: list[dict], *, max_sections: int = 12) -> list[dict]:
    """从文件切片序列中自动提取全书章节目录及每个章节的精确 chunk_start / chunk_end。"""
    if not chunks:
        return []

    ordered = sorted(chunks, key=lambda c: int(c.get("seq", 0)))
    total = len(ordered)
    max_sec = max(1, min(MAX_STUDY_STEPS, int(max_sections)))

    # 优先：扫描 Markdown # 标题（若全文含 >=2 个 Markdown 标题，严格只用 Markdown 标题，绝不混入正文编号列表）
    md_headings: list[dict] = []
    seen_md: set[str] = set()
    for idx, ch in enumerate(ordered):
        seq = int(ch.get("seq", idx))
        content = str(ch.get("content") or "")
        for level, title, trailing_len in _extract_markdown_headings_from_chunk(content):
            key = f"{seq}:{title.lower()}"
            if key in seen_md:
                continue
            seen_md.add(key)
            md_headings.append(
                {
                    "idx": idx,
                    "seq": seq,
                    "level": level,
                    "title": title,
                    "trailing_body_len": trailing_len,
                    "preview": _extract_snippet(content),
                }
            )
    md_headings = _dedupe_adjacent_overlap_headings(md_headings)

    if len(md_headings) >= 2:
        raw_headings = md_headings
        # 若只有 1 个顶层 # 文档大标题（在 chunk 0）且后面有多个 ## / ### 章节，剥掉文档总标题避免占用章节槽位
        top_h1 = [h for h in raw_headings if h["level"] == 1]
        sub_h = [h for h in raw_headings if h["level"] >= 2]
        if len(top_h1) == 1 and top_h1[0]["idx"] == 0 and len(sub_h) >= 2:
            raw_headings = sub_h
    else:
        raw_headings = list(md_headings)
        seen_plain: set[str] = set()
        for idx, ch in enumerate(ordered):
            seq = int(ch.get("seq", idx))
            content = str(ch.get("content") or "")
            lines = content.splitlines()
            per_chunk = 0
            for line_idx, line in enumerate(lines[:32]):
                hit = _is_plausible_plain_heading(line)
                if hit is None:
                    continue
                level, title = hit
                key = f"{seq}:{title.lower()}"
                if key in seen_plain:
                    continue
                seen_plain.add(key)
                trailing_len = sum(len(ln.strip()) for ln in lines[line_idx + 1 :])
                raw_headings.append(
                    {
                        "idx": idx,
                        "seq": seq,
                        "level": level,
                        "title": title,
                        "trailing_body_len": trailing_len,
                        "preview": _extract_snippet(content),
                    }
                )
                per_chunk += 1
                if per_chunk >= 2:
                    break
        raw_headings = _dedupe_adjacent_overlap_headings(raw_headings)

    # 若识别出大量过细子标题，先挑出最合适且不超上限的最高精度级别（如先保留 <=3 再 <=2），再按需等距归并
    chosen = raw_headings
    if len(chosen) > max_sec:
        for max_lv in (3, 2, 1):
            filtered = [h for h in raw_headings if h["level"] <= max_lv]
            if 2 <= len(filtered) <= max_sec:
                chosen = filtered
                break
        if len(chosen) > max_sec:
            step = len(chosen) / float(max_sec)
            chosen = [chosen[int(i * step)] for i in range(max_sec)]

    # 去重同一 chunk 起点的相邻重复项（若同一 chunk 同时有 ## 大章和 ### 小节，优先保留较高级别或更具体的节点）
    dedup_by_idx: list[dict] = []
    for h in chosen:
        if dedup_by_idx and dedup_by_idx[-1]["idx"] == h["idx"]:
            if h["level"] < dedup_by_idx[-1]["level"]:
                dedup_by_idx[-1] = h
            continue
        dedup_by_idx.append(h)
    chosen = dedup_by_idx

    # 若文档识别出 >= 2 个明确标题（或单节短文件识别出 1 个），按标题切分区间
    if len(chosen) >= 2 or (len(chosen) == 1 and total <= 4):
        sections: list[dict] = []
        for pos, h in enumerate(chosen):
            start_idx = h["idx"]
            end_idx = (chosen[pos + 1]["idx"] - 1) if pos + 1 < len(chosen) else (total - 1)
            end_idx = max(start_idx, end_idx)
            sections.append(
                {
                    "index": pos,
                    "title": h["title"],
                    "level": h["level"],
                    "chunk_start": int(ordered[start_idx].get("seq", start_idx)),
                    "chunk_end": int(ordered[end_idx].get("seq", end_idx)),
                    "chunk_count": end_idx - start_idx + 1,
                    "preview": h["preview"],
                }
            )
        return sections

    # 兜底：无显式标题的纯文本/PDF，均匀合并切片（每 2~4 段一节，最多 max_sec 节）
    target_sections = min(max_sec, max(1, math.ceil(total / 3.0)))
    group_size = max(1, math.ceil(total / float(target_sections)))
    sections = []
    for sec_no, start_idx in enumerate(range(0, total, group_size), start=1):
        end_idx = min(total - 1, start_idx + group_size - 1)
        head_content = str(ordered[start_idx].get("content") or "")
        sections.append(
            {
                "index": sec_no - 1,
                "title": _fallback_section_title(head_content, sec_no),
                "level": 1,
                "chunk_start": int(ordered[start_idx].get("seq", start_idx)),
                "chunk_end": int(ordered[end_idx].get("seq", end_idx)),
                "chunk_count": end_idx - start_idx + 1,
                "preview": _extract_snippet(head_content),
            }
        )
    return sections


def normalize_study_steps(raw_steps: list | None, *, max_steps: int = MAX_STUDY_STEPS) -> list[dict]:
    """清洗并标准化复习计划节点数组，保证前端渲染与进度计算确定安全。"""
    if not isinstance(raw_steps, list):
        return []
    out: list[dict] = []
    for idx, item in enumerate(raw_steps):
        if len(out) >= max_steps:
            break
        if isinstance(item, str):
            title = _clean_heading_text(item, max_len=80)
            if not title:
                continue
            out.append(
                {
                    "id": f"s{len(out) + 1}",
                    "title": title,
                    "status": "pending",
                }
            )
            continue
        if not isinstance(item, dict):
            continue
        title = _clean_heading_text(str(item.get("title") or ""), max_len=80)
        if not title:
            continue
        raw_status = str(item.get("status") or "pending").strip().lower()
        status = raw_status if raw_status in VALID_STEP_STATUSES else "pending"
        step_id = str(item.get("id") or f"s{len(out) + 1}").strip()[:24] or f"s{len(out) + 1}"
        entry: dict = {
            "id": step_id,
            "title": title,
            "status": status,
        }
        if item.get("chunk_start") is not None:
            try:
                entry["chunk_start"] = max(0, int(item["chunk_start"]))
            except (ValueError, TypeError):
                pass
        if item.get("chunk_end") is not None:
            try:
                entry["chunk_end"] = max(entry.get("chunk_start", 0), int(item["chunk_end"]))
            except (ValueError, TypeError):
                pass
        note = str(item.get("note") or "").strip()[:160]
        if note:
            entry["note"] = note
        out.append(entry)
    return out


def compute_session_progress(steps: list[dict], current_step_index: int = 0) -> dict:
    """计算学习计划进度汇总与对齐后的当前活跃节点索引。"""
    total = len(steps)
    done = sum(1 for s in steps if s.get("status") == "done")
    review = sum(1 for s in steps if s.get("status") == "review")
    pct = int(round((done / total) * 100)) if total > 0 else 0

    if total == 0:
        safe_idx = 0
        current_step = None
    else:
        safe_idx = max(0, min(total - 1, int(current_step_index or 0)))
        # 若当前指向已完成且还有未完成节点，自动找第一个 in_progress / review / pending
        if steps[safe_idx].get("status") == "done":
            for pref in ("in_progress", "review", "pending"):
                found = next((i for i, s in enumerate(steps) if s.get("status") == pref), None)
                if found is not None:
                    safe_idx = found
                    break
        current_step = steps[safe_idx]

    return {
        "total_steps": total,
        "done_steps": done,
        "review_steps": review,
        "progress_pct": pct,
        "current_step_index": safe_idx,
        "current_step": current_step,
    }


def format_study_session_for_prompt(session_dict: dict | None) -> str:
    """把持久化复习进度清单压缩为清晰的 Prompt 断点锚点（跨天跨 20 轮仍精准续讲）。"""
    if not session_dict or session_dict.get("status") != "active":
        return ""

    steps = session_dict.get("steps") or []
    cur_idx = int(session_dict.get("current_step_index") or 0)
    total = int(session_dict.get("total_steps") or len(steps))
    done = int(session_dict.get("done_steps") or 0)

    lines = [
        f"【当前进行中的持久化带学计划 #{session_dict.get('id')}】",
        f"主题：{session_dict.get('title') or '专题复习'}（科目：{session_dict.get('subject_tag') or '未分类'}；进度：{done}/{total} 节已完成）",
    ]
    if session_dict.get("source_file_id"):
        lines.append(
            f"关联资料：file_id={session_dict['source_file_id']}《{session_dict.get('source_file_title') or '资料'}》，"
            f"当前精读断点 next_chunk_offset={int(session_dict.get('next_chunk_offset') or 0)}。"
        )

    if steps:
        lines.append("知识点清单（status: done=已通关, in_progress=当前正学, review=待二刷, pending=待学）：")
        for idx, s in enumerate(steps[:16]):
            marker = "👉" if idx == cur_idx else "  "
            chunk_hint = ""
            if s.get("chunk_start") is not None:
                c_end = s.get("chunk_end", s["chunk_start"])
                chunk_hint = f" [段 {s['chunk_start']}–{c_end}]"
            note_hint = f"（备注：{s['note']}）" if s.get("note") else ""
            lines.append(f"{marker} {idx + 1}. [{s.get('status', 'pending')}] {s.get('title')}{chunk_hint}{note_hint}")

    lines.append(
        "（跨天续讲准则：若对方说「继续」「接着讲」或围绕此计划提问，请顺着 👉 当前节点与关联资料断点继续小步精讲；"
        "用户答对小测通关后，务必调用 manage_study_session(action='advance') 标记进度并推进下一节。）\n"
    )
    return "\n".join(lines)
