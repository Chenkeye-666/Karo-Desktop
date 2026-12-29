import { describe, expect, it } from 'vitest'
import { ANIME_COMPANIONS } from '../constants/companions'
import {
  buildDailyDiaryDraft,
  buildFlashcardDraftFromSelection,
  buildKnowledgeStarMap,
  estimateStarPillWidth,
  evaluateFeynmanRecall,
  formatStarLabel,
} from '../utils/brainHelpers'

describe('brainHelpers: Feynman recall, StarMap, selection-to-card, and diary draft', () => {
  it('scores Feynman recall coverage and recommends SM-2 quality', () => {
    const ref = '二分查找要求数组有序，时间复杂度 O(log n)，注意 mid 溢出与左右闭区间边界。'
    const strong = evaluateFeynmanRecall('数组必须有序，复杂度 O(log n)，写循环时注意 mid 溢出和左右闭区间边界', ref)
    expect(strong.coveragePct).toBeGreaterThanOrEqual(75)
    expect(strong.suggestedQuality).toBeGreaterThanOrEqual(4)

    const weak = evaluateFeynmanRecall('不太记得了', ref)
    expect(weak.coveragePct).toBeLessThan(30)
    expect(weak.suggestedQuality).toBe(1)
    expect(weak.missedKeywords.length).toBeGreaterThan(0)
  })

  it('builds Knowledge StarMap nodes with attention flags and edges', () => {
    const map = buildKnowledgeStarMap(
      [
        { id: 1, title: '二分查找笔记', content_md: '...', tags: ['编程', '算法'], version: 1, created_at: '', updated_at: '' },
        { id: 2, title: '中值定理', content_md: '...', tags: ['数学'], version: 1, created_at: '', updated_at: '' },
      ],
      [],
      [
        {
          id: 10,
          front: 'q',
          back: 'a',
          source_type: 'manual',
          source_id: null,
          subject_tag: '编程',
          ease_factor: 2.5,
          interval_days: 1,
          repetitions: 0,
          due_at: '2020-01-01T00:00:00Z',
          last_review_at: null,
          created_at: '',
        },
      ],
      [
        {
          id: 20,
          session_id: 1,
          question_text: '边界题',
          subject_tag: '数学',
          answer: '1',
          knowledge_tags: ['算法'],
          wrong_reason: '漏边界',
          review_status: 'new',
          reviewed_at: null,
          created_at: '',
        },
      ],
      Date.parse('2026-12-28T12:00:00Z')
    )

    expect(map.nodes).toHaveLength(2)
    expect(map.nodes.every((n) => n.needsAttention)).toBe(true)
    expect(map.edges.length).toBeGreaterThanOrEqual(1)
  })

  it('turns highlighted text into structured flashcard front/back', () => {
    const colonDraft = buildFlashcardDraftFromSelection('CAP 定理：分布式系统最多同时满足一致性、可用性与分区容错性中的两项。')
    expect(colonDraft.front).toContain('CAP 定理')
    expect(colonDraft.back).toContain('分布式系统')

    const multiLine = buildFlashcardDraftFromSelection('## 滑动窗口模板\n维护左右指针扩展与收缩窗口。')
    expect(multiLine.front).toBe('滑动窗口模板')
    expect(multiLine.back).toBe('维护左右指针扩展与收缩窗口。')
  })

  it('builds structured daily diary draft with active companion postscript', () => {
    const draft = buildDailyDiaryDraft({
      todayFocusMin: 60,
      streak: 4,
      noteCount: 5,
      dueCards: 2,
      unmasteredWrongs: 1,
      companion: ANIME_COMPANIONS[0],
    })
    expect(draft).toContain('60 分钟')
    expect(draft).toContain('柳木诗梦')
  })

  it('assigns sun-core to center and unique orbit planets within safe viewport bounds', () => {
    const subjects = ['高数', '线性代数', '数据结构', '操作系统', '计算机网络', '英语阅读', '政治哲学', '概率论', '编译原理', '数据库']
    const notes = subjects.map((subj, i) => ({
      id: i + 1,
      title: `${subj}笔记`,
      content_md: '...',
      tags: [subj],
      version: 1,
      created_at: '',
      updated_at: '',
    }))
    // Make '高数' the heaviest bucket so it is guaranteed center
    notes.push({ id: 99, title: '高数真题', content_md: '...', tags: ['高数'], version: 1, created_at: '', updated_at: '' })

    const map = buildKnowledgeStarMap(notes, [], [], [], Date.parse('2026-12-29T12:00:00Z'), subjects)
    expect(map.nodes).toHaveLength(10)
    expect(map.nodes[0].id).toBe('高数')
    expect(map.nodes[0].isCenter).toBe(true)
    expect(map.nodes[0].planetId).toBe('sun-core')

    // First 6 orbiting planets must all be distinct
    const firstSixOrbit = map.nodes.slice(1, 7).map((n) => n.planetId)
    expect(new Set(firstSixOrbit).size).toBe(6)
    expect(firstSixOrbit).not.toContain('sun-core')

    // Every node stays safely inside 800x440 bounds so stickers & pills never clip
    for (const node of map.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(72)
      expect(node.x).toBeLessThanOrEqual(728)
      expect(node.y).toBeGreaterThanOrEqual(58)
      expect(node.y).toBeLessThanOrEqual(352)
    }
  })

  it('truncates overly long custom subject labels and computes safe pill widths', () => {
    expect(formatStarLabel('计算机组成原理进阶复习')).toBe('计算机组成原理进…')
    expect(formatStarLabel('数学')).toBe('数学')
    expect(estimateStarPillWidth('数学', false)).toBeGreaterThanOrEqual(64)
    expect(estimateStarPillWidth('数学', true)).toBeGreaterThanOrEqual(96)
    expect(estimateStarPillWidth('计算机组成原理', false)).toBeGreaterThan(estimateStarPillWidth('数学', false))
  })
})
