import { describe, expect, it } from 'vitest'
import { ANIME_COMPANIONS } from '../constants/companions'
import {
  buildDailyDiaryDraft,
  buildFlashcardDraftFromSelection,
  buildKnowledgeStarMap,
  evaluateFeynmanRecall,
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
})
