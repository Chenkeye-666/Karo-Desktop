export const UNCATEGORIZED_SUBJECT = '未分类'
export const MAX_SUBJECT_LENGTH = 20
export const MAX_CUSTOM_SUBJECTS = 30
export const WEB_SUBJECTS_STORAGE_KEY = 'xingye_custom_subjects_v1'
export const LAST_TIMER_SUBJECT_KEY = 'xingye_last_timer_subject_v1'

export const DEFAULT_CUSTOM_SUBJECTS: readonly string[] = [
  '数学',
  '英语',
  '政治',
  '专业课',
  '物理',
  '化学',
  '编程',
]

export const SUBJECTS = [
  UNCATEGORIZED_SUBJECT,
  ...DEFAULT_CUSTOM_SUBJECTS,
] as const

export type SubjectTag = string

export const SUBJECT_COLORS: Record<string, string> = {
  未分类: '#8b8ea8',
  数学: '#7c6ff7',
  英语: '#38bdf8',
  政治: '#f472b6',
  专业课: '#fbbf24',
  物理: '#34d399',
  化学: '#fb923c',
  编程: '#a78bfa',
  其他: '#94a3b8',
}

const DYNAMIC_SUBJECT_PALETTE = [
  '#7c6ff7',
  '#38bdf8',
  '#f472b6',
  '#f59e0b',
  '#34d399',
  '#fb923c',
  '#a78bfa',
  '#22d3ee',
  '#e879f9',
  '#4ade80',
  '#fb7185',
  '#c8a258',
]

const CODING_CN_KEYWORDS = [
  '编程',
  '算法',
  '数据结构',
  '代码',
  '程序',
  '前端',
  '后端',
  '力扣',
  '刷题',
  '开发',
  '软件工程',
  '编译',
  'c语言',
  'go语言',
]

const CODING_EN_RE =
  /(?<![a-z0-9])(python|java|javascript|typescript|c\+\+|c#|golang|rust|kotlin|swift|leetcode|mysql|postgresql|sql|html|css|react|vue|nodejs|node\.js)(?![a-z0-9])/i

/** 清洗自定义科目名称：去控制字符、折叠空白、截断最大长度（不做 NFKC，保留 C++ / 高等数学Ⅰ 等符号）。 */
export function sanitizeSubjectName(raw: string): string {
  if (typeof raw !== 'string') return ''
  const collapsed = raw.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!collapsed) return ''
  return collapsed.slice(0, MAX_SUBJECT_LENGTH).trim()
}

/**
 * 规范化用户科目列表（不含系统内置的「未分类」）。
 * - 传入非数组（如旧版本未配置字段）：返回默认推荐科目；
 * - 传入数组（包括刻意清空的 []）：清洗、去重、剔除「未分类」并截断上限。
 */
export function normalizeSubjectList(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_CUSTOM_SUBJECTS]
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const cleaned = sanitizeSubjectName(item)
    if (!cleaned || cleaned === UNCATEGORIZED_SUBJECT || seen.has(cleaned)) continue
    seen.add(cleaned)
    result.push(cleaned)
    if (result.length >= MAX_CUSTOM_SUBJECTS) break
  }
  return result
}

/** 构造可供选择的完整科目列表：始终以「未分类」打头，再拼接用户科目与历史记录中出现过的科目。 */
export function buildSelectableSubjects(
  userSubjects: readonly string[],
  extraSubjects?: ReadonlyArray<string | null | undefined>
): string[] {
  const seen = new Set<string>([UNCATEGORIZED_SUBJECT])
  const list: string[] = [UNCATEGORIZED_SUBJECT]
  for (const s of userSubjects) {
    const cleaned = sanitizeSubjectName(s)
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    list.push(cleaned)
  }
  if (extraSubjects) {
    for (const s of extraSubjects) {
      if (!s) continue
      const cleaned = sanitizeSubjectName(s)
      if (!cleaned || seen.has(cleaned)) continue
      seen.add(cleaned)
      list.push(cleaned)
    }
  }
  return list
}

/** 为各页面选取默认高亮/预选科目：优先 preferred（若仍在列表中），否则取用户首个自定义科目，最后退回「未分类」。 */
export function pickDefaultSubject(
  userSubjects: readonly string[],
  preferred?: string | null
): string {
  const all = buildSelectableSubjects(userSubjects)
  if (preferred) {
    const cleaned = sanitizeSubjectName(preferred)
    if (cleaned && all.includes(cleaned)) return cleaned
  }
  return userSubjects[0] || UNCATEGORIZED_SUBJECT
}

/** 为任意科目分配稳定且视觉区分度高的色点。 */
export function getSubjectColor(subject?: string | null): string {
  const key = sanitizeSubjectName(subject || '') || UNCATEGORIZED_SUBJECT
  if (SUBJECT_COLORS[key]) return SUBJECT_COLORS[key]
  let hash = 0
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  }
  return DYNAMIC_SUBJECT_PALETTE[hash % DYNAMIC_SUBJECT_PALETTE.length]
}

/** 判断科目是否属于编程/算法类（用于解题室自动切换算法排错模板）。 */
export function isCodingSubject(subject?: string | null): boolean {
  const cleaned = sanitizeSubjectName(subject || '')
  if (!cleaned) return false
  const lowered = cleaned.toLowerCase()
  if (CODING_CN_KEYWORDS.some((kw) => lowered.includes(kw))) return true
  return CODING_EN_RE.test(cleaned)
}

export function loadWebSubjectsFallback(): string[] | undefined {
  try {
    const raw = localStorage.getItem(WEB_SUBJECTS_STORAGE_KEY)
    if (!raw) return undefined
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return undefined
    return normalizeSubjectList(parsed)
  } catch {
    return undefined
  }
}

export function saveWebSubjectsFallback(subjects: readonly string[]): void {
  try {
    localStorage.setItem(WEB_SUBJECTS_STORAGE_KEY, JSON.stringify(normalizeSubjectList(subjects)))
  } catch {
    // ignore storage errors
  }
}

export function loadLastTimerSubject(): string | null {
  try {
    const raw = localStorage.getItem(LAST_TIMER_SUBJECT_KEY)
    return raw ? sanitizeSubjectName(raw) || null : null
  } catch {
    return null
  }
}

export function saveLastTimerSubject(subject: string): void {
  try {
    const cleaned = sanitizeSubjectName(subject)
    if (cleaned) localStorage.setItem(LAST_TIMER_SUBJECT_KEY, cleaned)
  } catch {
    // ignore storage errors
  }
}
