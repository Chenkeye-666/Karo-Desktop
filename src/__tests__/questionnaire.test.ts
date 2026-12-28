import { describe, expect, it } from 'vitest'
import {
  hydrateAnswersFromProfile,
  QUESTIONNAIRE,
  recommendCompanionFromAnswers,
} from '../constants/questionnaire'

describe('questionnaire definitions, hydration, and companion recommendation', () => {
  it('defines all 25 canonical questions Q1-Q25 with unique IDs and quickCore subset', () => {
    expect(QUESTIONNAIRE).toHaveLength(25)
    const ids = QUESTIONNAIRE.map((q) => q.id)
    expect(ids).toEqual(Array.from({ length: 25 }, (_, i) => `Q${i + 1}`))
    expect(QUESTIONNAIRE.filter((q) => q.quickCore).length).toBe(8)
  })

  it('hydrates previously selected answers cleanly from persisted backend profile tags', () => {
    const hydrated = hydrateAnswersFromProfile({
      personality: ['娱乐型', '压力适中才发挥', '温柔鼓励', '懂你的朋友'],
      habits: ['本科', '理工科', '求职与技能提升', 'long', '6小时以上', '晚上', '1小时以上', '弹性型', '中拖延', '轻音乐/白噪音', '电子文档'],
      aesthetic: ['动手做题', '图文图表', '森林树屋', '温柔知性', '暖色棕黄'],
      weakness: ['暂时都还行', '开始之前启动难'],
      emotion_tendency: ['立刻查资料搜答案', '低落一阵但能恢复', '有点用但别太频繁', '用目标后果提醒'],
    })

    expect(hydrated.Q1).toBe('大学本科在读')
    expect(hydrated.Q2).toBe('理工科')
    expect(hydrated.Q3).toBe('求职与技能提升')
    expect(hydrated.Q4).toBe('1年以上或长期')
    expect(hydrated.Q8).toBe('列计划但常调整')
    expect(hydrated.Q9).toBe(3)
    expect(hydrated.Q11).toEqual(['电子文档'])
    expect(hydrated.Q12).toBe('刷手机娱乐')
    expect(hydrated.Q17).toBe('温柔鼓励')
    expect(hydrated.Q18).toEqual(['图文图表', '动手做题'])
    expect(hydrated.Q23).toBe('开始之前启动难')
    expect(hydrated.Q25).toBe('懂你的朋友')
  })

  it('recommends each of the 4 Xingye companions based on distinct learner profiles', () => {
    expect(recommendCompanionFromAnswers({ Q17: '直接鞭策' }).avatarId).toBe('a3')
    expect(recommendCompanionFromAnswers({ Q9: 5, Q23: '被手机分心' }).avatarId).toBe('a2')
    expect(recommendCompanionFromAnswers({ Q17: '理性分析讲道理', Q20: '温柔知性' }).avatarId).toBe('a4')
    expect(recommendCompanionFromAnswers({ Q17: '温柔鼓励', Q20: '可爱治愈' }).avatarId).toBe('a1')
  })
})
