import type { CompanionCharacter } from '../constants/companions'
import type { BrainFile, BrainFlashcard, BrainNote, WrongQuestion } from '../types/api'

export interface FeynmanResult {
  coveragePct: number
  matchedKeywords: string[]
  missedKeywords: string[]
  suggestedQuality: 1 | 3 | 4 | 5
  verdict: string
}

const FEYNMAN_STOPWORDS = new Set([
  '的是', '可以', '通过', '进行', '需要', '应该', '因为', '所以', '但是', '如果', '一个', '这个', '那个',
  '主要', '就是', '然后', '或者', '以及', '其中', '相关', '问题', '方法', '结果', '时候', '一般',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'not',
])

function extractKeywords(text: string): string[] {
  const cleaned = (text || '')
    .replace(/[`*_#>\[\](){}$]/g, ' ')
    .replace(/(要求|注意|需要|必须|可以|并且|以及|进行|通过|使用|表示|属于|是指|包括|例如|比如|一般|通常)/g, ' ')
  const tokens: string[] = []
  const ascii = cleaned.match(/[A-Za-z][A-Za-z0-9_+-]{1,20}/g) || []
  for (const w of ascii) {
    const low = w.toLowerCase()
    if (!FEYNMAN_STOPWORDS.has(low) && !tokens.includes(low)) {
      tokens.push(low)
    }
  }
  const cjkRuns = cleaned.match(/[\u4e00-\u9fff]{2,}/g) || []
  for (const run of cjkRuns) {
    const subParts = run
      .split(/[的了和与及在是为对将把给被]/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
    for (const part of subParts) {
      if (part.length <= 6 && !FEYNMAN_STOPWORDS.has(part)) {
        if (!tokens.includes(part)) tokens.push(part)
      } else if (part.length > 6) {
        for (let i = 0; i < part.length; i += 3) {
          const seg = part.slice(i, i + 4)
          if (seg.length >= 2 && !FEYNMAN_STOPWORDS.has(seg) && !tokens.includes(seg)) {
            tokens.push(seg)
          }
        }
      }
    }
  }
  return tokens.slice(0, 14)
}

/**
 * 费曼主动复述本地关键词覆盖率评估（即时零延迟，给学伴点评与建议 SM-2 分数）。
 */
export function evaluateFeynmanRecall(attempt: string, referenceBack: string): FeynmanResult {
  const normAttempt = (attempt || '').toLowerCase()
  const keywords = extractKeywords(referenceBack)
  if (!keywords.length) {
    const hasText = normAttempt.trim().length >= 4
    return {
      coveragePct: hasText ? 80 : 0,
      matchedKeywords: [],
      missedKeywords: [],
      suggestedQuality: hasText ? 4 : 1,
      verdict: hasText ? '思路清晰，对照背面细节确认一下即可！' : '先试着敲两句自己的理解再翻面哦。',
    }
  }

  const matched: string[] = []
  const missed: string[] = []
  for (const kw of keywords) {
    let hit = normAttempt.includes(kw)
    if (!hit && kw.length >= 3 && /[\u4e00-\u9fff]/.test(kw)) {
      const grams: string[] = []
      for (let i = 0; i <= kw.length - 2; i++) grams.push(kw.slice(i, i + 2))
      const hitGrams = grams.filter((g) => normAttempt.includes(g)).length
      hit = hitGrams >= Math.ceil(grams.length * 0.5)
    }
    if (hit) matched.push(kw)
    else missed.push(kw)
  }

  const coveragePct = Math.round((matched.length / keywords.length) * 100)
  let suggestedQuality: 1 | 3 | 4 | 5 = 1
  let verdict = '这次卡壳比较明显，对照背面把遗漏的关键词重新串联一遍吧。'
  if (coveragePct >= 80) {
    suggestedQuality = 5
    verdict = '核心要点几乎全覆盖，理解得很扎实，直接给「秒答」没问题！'
  } else if (coveragePct >= 55) {
    suggestedQuality = 4
    verdict = '大方向很准，补齐漏掉的几个关键点就能彻底锁牢。'
  } else if (coveragePct >= 30) {
    suggestedQuality = 3
    verdict = '想起了部分脉络，但关键细节还有断层，建议标「吃力」加深一轮。'
  }

  return {
    coveragePct,
    matchedKeywords: matched.slice(0, 6),
    missedKeywords: missed.slice(0, 4),
    suggestedQuality,
    verdict,
  }
}

export type StarMapPlanetId =
  | 'sun-core'
  | 'planet-saturn'
  | 'planet-emerald'
  | 'planet-amethyst'
  | 'planet-ice'
  | 'planet-coral'
  | 'planet-sakura'

export const ORBIT_PLANET_IDS: readonly Exclude<StarMapPlanetId, 'sun-core'>[] = [
  'planet-saturn',
  'planet-emerald',
  'planet-amethyst',
  'planet-ice',
  'planet-coral',
  'planet-sakura',
]

export interface StarMapNode {
  id: string
  label: string
  planetId: StarMapPlanetId
  isCenter: boolean
  x: number
  y: number
  radius: number
  mastery: number // 0..1
  needsAttention: boolean
  counts: {
    notes: number
    files: number
    cards: number
    dueCards: number
    wrongs: number
  }
  noteIds: number[]
  fileIds: number[]
  cardIds: number[]
  wrongIds: number[]
}

function hashSubjectLabel(label: string): number {
  let h = 2166136261
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function formatStarLabel(label: string, maxChars = 9): string {
  const clean = (label || '').trim() || '未分类'
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, maxChars - 1)}…`
}

export function estimateStarPillWidth(label: string, needsAttention: boolean): number {
  const shown = formatStarLabel(label)
  let textW = 0
  for (let i = 0; i < shown.length; i++) {
    const code = shown.charCodeAt(i)
    textW += code > 0xff ? 12.2 : 7.2
  }
  const sublineMin = needsAttention ? 96 : 64
  return Math.round(Math.max(sublineMin, textW + 22))
}

export interface StarMapEdge {
  from: string
  to: string
  strength: number
}

export interface KnowledgeStarMap {
  nodes: StarMapNode[]
  edges: StarMapEdge[]
}

const DEFAULT_KNOWN_SUBJECTS = ['数学', '英语', '政治', '专业课', '物理', '化学', '编程', '其他']

function inferNoteBucket(note: BrainNote, customSubjects?: readonly string[]): string {
  const tags = note.tags || []
  const userSet = customSubjects && customSubjects.length > 0 ? customSubjects : DEFAULT_KNOWN_SUBJECTS
  for (const t of tags) {
    if (userSet.includes(t)) return t
  }
  for (const t of tags) {
    if (DEFAULT_KNOWN_SUBJECTS.includes(t)) return t
    if (t.includes('高数') || t.includes('线代') || t.includes('概率')) return '数学'
    if (t.includes('算法') || t.includes('代码') || t.includes('Java') || t.includes('Python') || t.includes('前端') || t.includes('后端')) return '编程'
  }
  if (tags.length > 0 && tags[0].trim()) return tags[0].trim()
  return '综合笔记'
}

/**
 * 将笔记、资料、闪卡与错题聚合成「星页知识星图」节点与星轨连线（800×440 SVG 坐标系）。
 */
export function buildKnowledgeStarMap(
  notes: BrainNote[],
  files: BrainFile[],
  cards: BrainFlashcard[],
  wrongs: WrongQuestion[],
  nowMs = Date.now(),
  customSubjects?: readonly string[]
): KnowledgeStarMap {
  type Bucket = {
    label: string
    noteIds: number[]
    fileIds: number[]
    cardIds: number[]
    dueCardIds: number[]
    masteredCards: number
    wrongIds: number[]
    unmasteredWrongs: number
    tags: Set<string>
  }

  const map = new Map<string, Bucket>()
  const ensure = (raw: string): Bucket => {
    const key = (raw || '').trim() || '未分类'
    let b = map.get(key)
    if (!b) {
      b = {
        label: key,
        noteIds: [],
        fileIds: [],
        cardIds: [],
        dueCardIds: [],
        masteredCards: 0,
        wrongIds: [],
        unmasteredWrongs: 0,
        tags: new Set<string>(),
      }
      map.set(key, b)
    }
    return b
  }

  for (const n of notes) {
    const b = ensure(inferNoteBucket(n, customSubjects))
    b.noteIds.push(n.id)
    for (const t of n.tags || []) b.tags.add(t)
  }
  for (const f of files) {
    const b = ensure(f.subject_tag || '未分类')
    b.fileIds.push(f.id)
  }
  for (const c of cards) {
    const b = ensure(c.subject_tag || '未分类')
    b.cardIds.push(c.id)
    const isDue = new Date(c.due_at).getTime() <= nowMs
    if (isDue) b.dueCardIds.push(c.id)
    if ((c.repetitions || 0) >= 2 && !isDue) b.masteredCards += 1
  }
  for (const w of wrongs) {
    const b = ensure(w.subject_tag || '未分类')
    b.wrongIds.push(w.id)
    if (w.review_status !== 'mastered') b.unmasteredWrongs += 1
    for (const t of w.knowledge_tags || []) b.tags.add(t)
  }

  const buckets = Array.from(map.values()).sort((a, b) => {
    const wa = a.noteIds.length + a.fileIds.length + a.cardIds.length + a.wrongIds.length
    const wb = b.noteIds.length + b.fileIds.length + b.cardIds.length + b.wrongIds.length
    return wb - wa
  })

  const cx = 400
  const cy = 220
  const usedOrbitPlanets = new Set<StarMapPlanetId>()
  let lastOrbitPlanet: StarMapPlanetId | null = null

  const nodes: StarMapNode[] = buckets.map((b, idx) => {
    const total = b.noteIds.length + b.fileIds.length + b.cardIds.length + b.wrongIds.length
    const isCenter = idx === 0
    let x = cx
    let y = cy
    let planetId: StarMapPlanetId = 'sun-core'

    if (!isCenter) {
      const ringIdx = idx - 1
      const ringTotal = Math.min(7, buckets.length - 1)
      const ring = ringIdx < 7 ? 1 : 2
      const slot = ring === 1 ? ringIdx : ringIdx - 7
      const countInRing = ring === 1 ? ringTotal : Math.max(1, buckets.length - 8)

      let angle: number
      if (ring === 1 && countInRing === 1) {
        // 仅 1 颗环绕星时沿银河对角落位
        angle = -0.42
      } else if (ring === 1 && countInRing === 2) {
        // 2 颗环绕星时左右斜翼对称铺开，比上下垂直更贴合 16:9 画幅
        angle = slot === 0 ? -0.34 : Math.PI - 0.34
      } else {
        angle = (slot / countInRing) * Math.PI * 2 - Math.PI / 2 + (ring === 2 ? 0.38 : 0)
      }

      const rx = ring === 1 ? 232 : 330
      const ry = ring === 1 ? 132 : 152
      x = Math.max(72, Math.min(728, Math.round(cx + Math.cos(angle) * rx)))
      y = Math.max(58, Math.min(352, Math.round(cy + Math.sin(angle) * ry)))

      // 按学科名称做稳定映射，并保证前 6 颗轨道行星互不重复
      const pref = hashSubjectLabel(b.label) % ORBIT_PLANET_IDS.length
      if (usedOrbitPlanets.size < ORBIT_PLANET_IDS.length) {
        for (let step = 0; step < ORBIT_PLANET_IDS.length; step++) {
          const candidate = ORBIT_PLANET_IDS[(pref + step) % ORBIT_PLANET_IDS.length]
          if (!usedOrbitPlanets.has(candidate)) {
            planetId = candidate
            usedOrbitPlanets.add(candidate)
            break
          }
        }
      } else {
        let candidate = ORBIT_PLANET_IDS[pref]
        if (candidate === lastOrbitPlanet) {
          candidate = ORBIT_PLANET_IDS[(pref + 1) % ORBIT_PLANET_IDS.length]
        }
        planetId = candidate
      }
      lastOrbitPlanet = planetId
    }

    const assessable = b.cardIds.length + b.wrongIds.length
    const masteredUnits = b.masteredCards + (b.wrongIds.length - b.unmasteredWrongs)
    const mastery = assessable > 0 ? Math.max(0.15, Math.min(1, masteredUnits / assessable)) : 0.72
    const needsAttention = b.dueCardIds.length > 0 || b.unmasteredWrongs > 0
    const radius = Math.min(36, Math.max(16, 15 + Math.round(Math.sqrt(total) * 5.2)))

    return {
      id: b.label,
      label: b.label,
      planetId,
      isCenter,
      x,
      y,
      radius,
      mastery,
      needsAttention,
      counts: {
        notes: b.noteIds.length,
        files: b.fileIds.length,
        cards: b.cardIds.length,
        dueCards: b.dueCardIds.length,
        wrongs: b.unmasteredWrongs,
      },
      noteIds: b.noteIds,
      fileIds: b.fileIds,
      cardIds: b.cardIds,
      wrongIds: b.wrongIds,
    }
  })

  const edges: StarMapEdge[] = []
  if (nodes.length > 1) {
    // 中心星团连向主要星点
    for (let i = 1; i < Math.min(nodes.length, 8); i++) {
      edges.push({ from: nodes[0].id, to: nodes[i].id, strength: 1 })
    }
    // 共享标签或相邻星轨连接
    for (let i = 1; i < nodes.length; i++) {
      const bi = buckets[i]
      for (let j = i + 1; j < nodes.length; j++) {
        const bj = buckets[j]
        let shared = 0
        bi.tags.forEach((t) => {
          if (bj.tags.has(t)) shared += 1
        })
        if (shared > 0) {
          edges.push({ from: nodes[i].id, to: nodes[j].id, strength: Math.min(3, shared) })
        }
      }
    }
  }

  return { nodes, edges }
}

export function buildFlashcardDraftFromSelection(
  selectedText: string,
  sourceTitle?: string
): { front: string; back: string } {
  const clean = selectedText.trim()
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length >= 2 && lines[0].length <= 60) {
    return {
      front: lines[0].replace(/^#+\s*/, ''),
      back: lines.slice(1).join('\n'),
    }
  }
  const colonIdx = clean.search(/[:：]/)
  if (colonIdx > 1 && colonIdx <= 36 && colonIdx < clean.length - 4) {
    return {
      front: `${clean.slice(0, colonIdx).trim()} 是什么 / 有什么核心要点？`,
      back: clean.slice(colonIdx + 1).trim(),
    }
  }
  const lead = clean.slice(0, 22) + (clean.length > 22 ? '…' : '')
  const ctx = sourceTitle ? `《${sourceTitle}》中` : '这段知识里'
  return {
    front: `${ctx}关于「${lead}」的核心结论是什么？`,
    back: clean,
  }
}

export function buildDailyDiaryDraft(params: {
  todayFocusMin: number
  streak: number
  noteCount: number
  dueCards: number
  unmasteredWrongs: number
  companion: CompanionCharacter
}): string {
  const { todayFocusMin, streak, noteCount, dueCards, unmasteredWrongs, companion } = params
  const lines = [
    `【今日战果】`,
    `- 今日专注：${todayFocusMin} 分钟（连续打卡 ${streak} 天）`,
    `- 知识库沉淀：笔记 ${noteCount} 篇 · 待复习闪卡 ${dueCards} 张 · 待攻克错题 ${unmasteredWrongs} 道`,
    ``,
    `【今天最有收获的一点】`,
    `- `,
    ``,
    `【明天最重要的一小步】`,
    `- `,
    ``,
    `—— ${companion.name} 的今日批注：${
      todayFocusMin >= 45
        ? '今天节奏非常稳，记得早点休息让大脑巩固记忆哦。'
        : todayFocusMin > 0
          ? '哪怕只迈出了一小步，也是实打实的推进，明天我们继续接力！'
          : '今天先整理好思路也很棒，明天从最顺手的一个 25 分钟番茄钟开场吧。'
    }`,
  ]
  return lines.join('\n')
}
