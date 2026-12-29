"""全站统一科目标签规范化工具（timer / solve / brain / los 共用）。

支持用户完全自定义学习科目，同时保留默认推荐科目字典与安全边界：
写侧规则（normalize_subject_tag）：
  - None / 非字符串 / 空串 / 纯空白与控制字符 → 静默降级为「未分类」（不报 422，兼容旧端与 TMR-04 契约）；
  - 其余非空字符串：清理控制字符并折叠首尾及多余空白后原样保留（不做 NFKC，避免破坏 C++、高等数学Ⅰ 等符号）；
  - 可选 max_len（默认不静默截断，让各 Schema 的 Length(max=32) 统一校验；事件投影等无 Schema 入口可显式传 max_len=32）。

查侧筛选规则（normalize_subject_filter）：
  - None / 空串 / 纯空白 → None（表示不按科目筛选）；
  - 其余非空筛选词清理控制字符与首尾空白后原样透传，严禁降级为「未分类」。
"""

import re

DEFAULT_SUBJECT_TAG = "未分类"
MAX_SUBJECT_TAG_LEN = 32

STANDARD_SUBJECTS: tuple[str, ...] = (
    DEFAULT_SUBJECT_TAG,
    "数学",
    "英语",
    "政治",
    "专业课",
    "物理",
    "化学",
    "编程",
    "其他",
)

VALID_SUBJECT_SET: frozenset[str] = frozenset(STANDARD_SUBJECTS)

# 历史别名常量保留以兼容既有符号导出；自由科目模式下不再强制把「高数」改写为「数学」
SUBJECT_ALIASES: dict[str, str] = {
    "高数": "数学",
}

_CTRL_RE = re.compile(r"[\x00-\x1f\x7f]+")
_CODING_CN_KEYWORDS = (
    "编程",
    "算法",
    "数据结构",
    "代码",
    "程序",
    "前端",
    "后端",
    "力扣",
    "刷题",
    "开发",
    "软件工程",
    "编译",
    "c语言",
    "go语言",
)
_CODING_EN_RE = re.compile(
    r"(?<![a-z0-9])(python|java|javascript|typescript|c\+\+|c#|golang|rust|kotlin|swift|leetcode|mysql|postgresql|sql|html|css|react|vue|nodejs|node\.js)(?![a-z0-9])",
    re.IGNORECASE,
)


def _clean_subject_text(raw) -> str:
    if not isinstance(raw, str):
        return ""
    no_ctrl = _CTRL_RE.sub(" ", raw)
    return " ".join(no_ctrl.split())


def normalize_subject_tag(
    raw,
    *,
    default: str = DEFAULT_SUBJECT_TAG,
    max_len: int | None = None,
) -> str:
    """写侧规范化：支持任意用户自定义科目；空值/空白/非字符串静默降级为 default（默认「未分类」）。"""
    cleaned = _clean_subject_text(raw)
    if not cleaned:
        return default
    if max_len is not None and len(cleaned) > max_len:
        cleaned = cleaned[:max_len].strip()
        if not cleaned:
            return default
    return cleaned


def normalize_subject_filter(raw) -> str | None:
    """查侧规范化：空串/空白返回 None（不筛）；非空值清洗首尾空白后原样透传，绝不降级为「未分类」。"""
    cleaned = _clean_subject_text(raw)
    return cleaned or None


def is_coding_subject(subject_tag: str | None) -> bool:
    """判断科目是否属于编程/算法类，用于自动启用解题室算法与排错模板。"""
    cleaned = _clean_subject_text(subject_tag)
    if not cleaned:
        return False
    lowered = cleaned.lower()
    if any(kw in lowered for kw in _CODING_CN_KEYWORDS):
        return True
    return bool(_CODING_EN_RE.search(cleaned))
