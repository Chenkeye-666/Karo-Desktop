import { describe, expect, it } from 'vitest'
import { formatSuppressionHint, LOS_MODULE_META } from '../constants/losDispatch'

describe('losDispatch helpers', () => {
  it('covers all 5 target study spaces with non-empty metadata', () => {
    for (const mod of ['timer', 'twin', 'brain', 'solve', 'palace'] as const) {
      expect(LOS_MODULE_META[mod].label.length).toBeGreaterThan(0)
      expect(LOS_MODULE_META[mod].shortLabel.length).toBeGreaterThan(0)
      expect(LOS_MODULE_META[mod].accentVar).toMatch(/^var\(--/)
    }
  })

  it('formats guardrail suppression hints clearly for every guardrail reason', () => {
    expect(formatSuppressionHint('push_disabled')).toContain('隐私与数据')
    expect(formatSuppressionHint('emotion_crushed')).toContain('疲惫')
    expect(formatSuppressionHint('daily_limit', 5)).toContain('5')
    expect(formatSuppressionHint('cooldown')).toContain('冷却')
    expect(formatSuppressionHint(null)).toBe('')
  })
})
