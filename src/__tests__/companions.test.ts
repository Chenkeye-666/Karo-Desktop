import { describe, expect, it } from 'vitest'
import {
  ANIME_COMPANIONS,
  buildCustomPersonaPayload,
  buildStudyAwareGreeting,
  DEFAULT_CUSTOM_OC,
  filterCleanProactive,
  resolveCompanion,
  resolveProactiveNote,
} from '../constants/companions'
import type { TwinAvatarId, TwinProactiveItem } from '../types/api'

function makeProactive(overrides: Partial<TwinProactiveItem> = {}): TwinProactiveItem {
  return {
    id: 1,
    scene: 'welcome',
    title: '默认标题',
    content: '默认内容',
    status: 'delivered',
    created_at: '2026-12-28T08:00:00Z',
    ...overrides,
  }
}

describe('Anime companions & proactive notes', () => {
  it('provides 4 distinct anime presets plus custom OC resolution', () => {
    expect(ANIME_COMPANIONS).toHaveLength(4)
    const names = new Set(ANIME_COMPANIONS.map((c) => c.name))
    expect(names.size).toBe(4)

    const custom = resolveCompanion('custom', {
      ...DEFAULT_CUSTOM_OC,
      name: '白川 璃',
      title: '星夜剑士',
      catchphrase: '星辰见证你的坚持。',
    })
    expect(custom.id).toBe('custom')
    expect(custom.name).toBe('白川 璃')
    expect(buildCustomPersonaPayload(DEFAULT_CUSTOM_OC).name).toBe(DEFAULT_CUSTOM_OC.name)
  })

  it('renders distinct character-authentic proactive notes per companion without leaking other personas', () => {
    const item = makeProactive({ scene: 'welcome' })
    const avatarIds: TwinAvatarId[] = ['a1', 'a2', 'a3', 'a4', 'custom']

    const titles = new Set<string>()
    const contents = new Set<string>()
    for (const id of avatarIds) {
      const char = resolveCompanion(id, DEFAULT_CUSTOM_OC)
      const note = resolveProactiveNote(char, '小陈', item)
      expect(note.content).toContain('小陈')
      titles.add(note.title)
      contents.add(note.content)
    }

    expect(titles.size).toBe(5)
    expect(contents.size).toBe(5)
  })

  it('never includes pushy words in care_crushed proactive notes for any companion', () => {
    const crushed = makeProactive({ scene: 'care_crushed' })
    const pushyWords = ['打卡', '刷题', '抓紧', '快学']
    const avatarIds: TwinAvatarId[] = ['a1', 'a2', 'a3', 'a4', 'custom']

    for (const id of avatarIds) {
      const char = resolveCompanion(id, DEFAULT_CUSTOM_OC)
      const note = resolveProactiveNote(char, '同学', crushed)
      for (const bad of pushyWords) {
        expect(note.content).not.toContain(bad)
      }
    }
  })

  it('filters legacy persona entries and deduplicates repeated proactive scenes', () => {
    const items: TwinProactiveItem[] = [
      makeProactive({ id: 1, scene: 'welcome', title: '星空学者上线啦', content: '我是星空学者' }),
      makeProactive({ id: 2, scene: 'welcome', title: '新同桌报到', content: 'A' }),
      makeProactive({ id: 3, scene: 'welcome', title: '新同桌报到2', content: 'B' }),
      makeProactive({ id: 4, scene: 'check_in', title: '好久不见', content: 'C' }),
      makeProactive({ id: 5, scene: 'celebrate_happy', title: '干得不错', content: 'D' }),
    ]
    const cleaned = filterCleanProactive(items)
    expect(cleaned).toHaveLength(2)
    expect(cleaned.map((x) => x.id)).toEqual([2, 4])
  })

  it('adapts study-aware greetings to focus minutes, late-night hours, and custom call name', () => {
    const rin = resolveCompanion('a1', DEFAULT_CUSTOM_OC)
    const lateNightMsg = buildStudyAwareGreeting(
      rin,
      '小陈',
      { todayFocusMin: 50, streak: 3, dueFlashcards: 0, wrongSubjects: [] },
      23
    )
    expect(lateNightMsg).toContain('小陈')
    expect(lateNightMsg).toContain('50 分钟')

    const mio = resolveCompanion('a3', DEFAULT_CUSTOM_OC)
    const wrongMsg = buildStudyAwareGreeting(
      mio,
      '契约者',
      { todayFocusMin: 0, streak: 0, dueFlashcards: 0, wrongSubjects: ['数学'] },
      15
    )
    expect(wrongMsg).toContain('数学')
  })
})
