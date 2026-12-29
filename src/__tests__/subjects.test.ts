import { describe, expect, it } from 'vitest'
import {
  buildSelectableSubjects,
  DEFAULT_CUSTOM_SUBJECTS,
  getSubjectColor,
  isCodingSubject,
  MAX_CUSTOM_SUBJECTS,
  MAX_SUBJECT_LENGTH,
  normalizeSubjectList,
  pickDefaultSubject,
  sanitizeSubjectName,
  UNCATEGORIZED_SUBJECT,
} from '../constants/subjects'
import { buildKnowledgeStarMap } from '../utils/brainHelpers'

describe('custom subjects helpers', () => {
  it('sanitizes whitespace/control chars without NFKC collapsing math/code symbols', () => {
    expect(sanitizeSubjectName('  数据结构  ')).toBe('数据结构')
    expect(sanitizeSubjectName('高数\n\tⅠ')).toBe('高数 Ⅰ')
    expect(sanitizeSubjectName('C++   算法')).toBe('C++ 算法')
    expect(sanitizeSubjectName('   \t\r\n  ')).toBe('')
    expect(sanitizeSubjectName('一'.repeat(MAX_SUBJECT_LENGTH + 10)).length).toBe(MAX_SUBJECT_LENGTH)
  })

  it('normalizes subject list while respecting intentional empty list', () => {
    expect(normalizeSubjectList(undefined)).toEqual([...DEFAULT_CUSTOM_SUBJECTS])
    expect(normalizeSubjectList([])).toEqual([])
    expect(normalizeSubjectList(['未分类', ' 日语N1 ', '日语N1', '  ', '数据结构'])).toEqual([
      '日语N1',
      '数据结构',
    ])

    const tooMany = Array.from({ length: MAX_CUSTOM_SUBJECTS + 8 }, (_, i) => `科目${i + 1}`)
    expect(normalizeSubjectList(tooMany).length).toBe(MAX_CUSTOM_SUBJECTS)
  })

  it('builds selectable subjects with uncategorized pinned and historical extras merged', () => {
    expect(buildSelectableSubjects(['数据结构', '日语N1'], ['旧物理', '数据结构', null, ''])).toEqual([
      UNCATEGORIZED_SUBJECT,
      '数据结构',
      '日语N1',
      '旧物理',
    ])
    expect(pickDefaultSubject(['数据结构', '日语N1'], '日语N1')).toBe('日语N1')
    expect(pickDefaultSubject(['数据结构', '日语N1'], '已删除科目')).toBe('数据结构')
    expect(pickDefaultSubject([], '已删除科目')).toBe(UNCATEGORIZED_SUBJECT)
  })

  it('assigns deterministic colors and detects coding subjects without false positives', () => {
    const c1 = getSubjectColor('数据结构')
    const c2 = getSubjectColor('数据结构')
    expect(c1).toBe(c2)
    expect(c1.startsWith('#')).toBe(true)

    expect(isCodingSubject('编程')).toBe(true)
    expect(isCodingSubject('数据结构与算法')).toBe(true)
    expect(isCodingSubject('Python实战')).toBe(true)
    expect(isCodingSubject('C++')).toBe(true)
    expect(isCodingSubject('C语言')).toBe(true)
    expect(isCodingSubject('Go语言')).toBe(true)
    expect(isCodingSubject('高数')).toBe(false)
    expect(isCodingSubject('维生素C')).toBe(false)
    expect(isCodingSubject('CET-4')).toBe(false)
    expect(isCodingSubject('Logo设计')).toBe(false)
    expect(isCodingSubject('经济学')).toBe(false)
  })

  it('groups notes in Knowledge Star Map by user custom subjects first', () => {
    const map = buildKnowledgeStarMap(
      [
        {
          id: 1,
          title: '定积分笔记',
          content_md: '内容',
          tags: ['高数'],
          version: 1,
          created_at: '2026-12-29T00:00:00Z',
          updated_at: '2026-12-29T00:00:00Z',
        },
      ],
      [],
      [],
      [],
      Date.now(),
      ['高数', '日语N1']
    )
    expect(map.nodes.map((n) => n.label)).toEqual(['高数'])
  })
})
