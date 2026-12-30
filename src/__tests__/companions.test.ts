import { describe, expect, it } from 'vitest'
import {
  ANIME_COMPANIONS,
  BOND_LEVELS,
  BOND_MAX_LEVEL,
  buildCustomPersonaPayload,
  buildStudyAwareGreeting,
  createCustomOcId,
  DEFAULT_CUSTOM_OC,
  filterCleanProactive,
  getBondProgress,
  isCustomAvatarId,
  removeCustomOcFromList,
  resolveCompanion,
  resolveProactiveNote,
  upsertCustomOc,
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

  it('filters legacy persona entries, deduplicates templates, and keeps up to 5 proactive notes', () => {
    const items: TwinProactiveItem[] = [
      makeProactive({ id: 1, scene: 'welcome', title: '星空学者上线啦', content: '我是星空学者' }),
      makeProactive({ id: 2, scene: 'welcome', title: '新同桌报到', content: 'A' }),
      makeProactive({ id: 3, scene: 'welcome', title: '新同桌报到2', content: 'B' }),
      makeProactive({ id: 4, scene: 'check_in', title: '好久不见', content: 'C' }),
      makeProactive({ id: 5, scene: 'celebrate_happy', title: '干得不错', content: 'D', ai_generated: true, author_avatar_id: 'a1' }),
      makeProactive({ id: 6, scene: 'celebrate_happy', title: '又进步啦', content: 'E', ai_generated: true, author_avatar_id: 'a1' }),
      makeProactive({ id: 7, scene: 'encourage_anxious', title: '稳住节奏', content: 'F' }),
      makeProactive({ id: 8, scene: 'care_crushed', title: '歇一会儿', content: 'G' }),
    ]
    const cleaned = filterCleanProactive(items)
    expect(cleaned).toHaveLength(5)
    expect(cleaned.map((x) => x.id)).toEqual([2, 4, 5, 6, 7])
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

  it('supports creating, editing, resolving, and deleting multiple custom OCs independently', () => {
    const id1 = createCustomOcId()
    const id2 = createCustomOcId()
    expect(isCustomAvatarId(id1)).toBe(true)
    expect(isCustomAvatarId('a1')).toBe(false)

    let list = upsertCustomOc([], { ...DEFAULT_CUSTOM_OC, id: id1, name: '雪乃', title: '雪国少女', catchphrase: '下雪了呢。' })
    list = upsertCustomOc(list, { ...DEFAULT_CUSTOM_OC, id: id2, name: '小夏', title: '夏日同桌', catchphrase: '汽水冰好啦！' })
    expect(list).toHaveLength(2)

    // Edit first OC without disturbing second
    list = upsertCustomOc(list, { ...list[0], name: '白川 雪乃', title: '星夜伴学者' })
    expect(list).toHaveLength(2)
    expect(resolveCompanion(id1, list).name).toBe('白川 雪乃')
    expect(resolveCompanion(id2, list).name).toBe('小夏')

    const note2 = resolveProactiveNote(resolveCompanion(id2, list), '同学', makeProactive({ scene: 'welcome' }))
    expect(note2.title).toContain('小夏')
    expect(note2.content).toContain('汽水冰好啦')

    list = removeCustomOcFromList(list, id1)
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe(id2)
  })

  it('preserves authentic AI-written proactive notes for matching author and prevents cross-character bleed', () => {
    const a1 = resolveCompanion('a1', DEFAULT_CUSTOM_OC)
    const a3 = resolveCompanion('a3', DEFAULT_CUSTOM_OC)
    const aiItem = makeProactive({
      id: 99,
      scene: 'welcome',
      title: '小雪海豹留话',
      content: '小陈，泡杯热乌龙茶再慢慢看高数中值定理哦。',
      ai_generated: true,
      author_avatar_id: 'a1',
    })

    // Active companion matches AI author -> keep AI handwritten text verbatim
    const sameChar = resolveProactiveNote(a1, '小陈', aiItem)
    expect(sameChar.aiGenerated).toBe(true)
    expect(sameChar.title).toBe('小雪海豹留话')
    expect(sameChar.content).toContain('热乌龙茶')

    // Switched to another companion -> fall back to active companion template voice so a1's props don't leak under a3
    const otherChar = resolveProactiveNote(a3, '小陈', aiItem)
    expect(otherChar.aiGenerated).toBe(false)
    expect(otherChar.title).toBe('冰雪监督令')
    expect(otherChar.content).not.toContain('热乌龙茶')
  })

  it('defines a complete 10-level bond ladder with matching stories for every companion and custom OC', () => {
    expect(BOND_MAX_LEVEL).toBe(10)
    expect(BOND_LEVELS.map((b) => b.threshold)).toEqual([0, 20, 60, 120, 200, 300, 430, 590, 780, 1000])

    for (const comp of ANIME_COMPANIONS) {
      expect(comp.bondStories.map((s) => s.level)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    }
    const custom = resolveCompanion('custom', DEFAULT_CUSTOM_OC)
    expect(custom.bondStories.map((s) => s.level)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

    expect(getBondProgress(-10)).toMatchObject({ level: 1, nextThreshold: 20, remaining: 20, pct: 0, isMax: false })
    expect(getBondProgress(19)).toMatchObject({ level: 1, nextThreshold: 20, remaining: 1, pct: 95, isMax: false })
    expect(getBondProgress(20)).toMatchObject({ level: 2, nextThreshold: 60, remaining: 40, pct: 0, isMax: false })
    expect(getBondProgress(150)).toMatchObject({ level: 4, nextThreshold: 200, remaining: 50, isMax: false })
    expect(getBondProgress(999)).toMatchObject({ level: 9, nextThreshold: 1000, remaining: 1, pct: 99, isMax: false })
    expect(getBondProgress(1000)).toMatchObject({ level: 10, nextThreshold: null, remaining: 0, pct: 100, isMax: true })
    expect(getBondProgress(1800)).toMatchObject({ level: 10, nextThreshold: null, remaining: 0, pct: 100, isMax: true })
  })
})
