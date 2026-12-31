// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TwinMessage, TwinProfile } from '../types/api'

const mockApi = vi.hoisted(() => ({
  getTwinProfile: vi.fn(),
  getTwinMood: vi.fn(),
  getTwinMessages: vi.fn(),
  deleteTwinMessage: vi.fn(),
  listTwinMemories: vi.fn(),
  getTwinProactive: vi.fn(),
  reportIntimacy: vi.fn(),
  setTwinAvatar: vi.fn(),
  getTimerStats: vi.fn(),
  listFlashcards: vi.fn(),
  listWrongs: vi.fn(),
}))

vi.mock('../api/client', () => ({
  api: mockApi,
}))

vi.mock('../components/MarkdownView', () => ({
  MarkdownView: ({ content }: { content: string }) => <div data-testid="md-msg">{content}</div>,
}))

vi.mock('../components/AmbientParticles', () => ({
  AmbientParticles: () => null,
}))

vi.mock('../components/CompanionMediaStage', () => ({
  CompanionMediaStage: ({ alt }: { alt: string }) => <div data-testid="companion-stage">{alt}</div>,
}))

vi.mock('../components/CompanionStudioModal', () => ({
  CompanionStudioModal: () => null,
}))

import { TwinPage } from '../pages/TwinPage'

function makeMessages(avatarId: 'a1' | 'a2', startId: number, count: number): TwinMessage[] {
  // 后端按 id 倒序返回，前端会 reverse 为正序
  const items: TwinMessage[] = []
  for (let i = count - 1; i >= 0; i -= 1) {
    const id = startId + i
    items.push({
      id,
      avatar_id: avatarId,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `${avatarId}-消息-${id}`,
      created_at: `2026-12-30T10:${String(i % 60).padStart(2, '0')}:00Z`,
    })
  }
  return items
}

const BASE_PROFILE: TwinProfile = {
  avatar_id: 'a1',
  emotion: 'calm',
  intimacy: 25,
  level: 2,
  level_title: '熟络搭档',
  bonds: {
    a1: { intimacy: 25, level: 2, level_title: '熟络搭档' },
    a2: { intimacy: 10, level: 1, level_title: '初识同桌' },
  },
}

let scrollHeightSpy: ReturnType<typeof vi.spyOn>
let clientHeightSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()

  // 用基于 DOM 节点数的动态高度，真实模拟聊天消息增长与抽屉挂载时的 scrollHeight
  scrollHeightSpy = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.classList.contains('chat-stream')) {
      return this.querySelectorAll('.bubble-row').length * 300
    }
    if (this.classList.contains('studio-drawer-scroll')) {
      return this.querySelectorAll('.card-subtle').length * 260
    }
    return 0
  })
  clientHeightSpy = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.classList.contains('chat-stream') || this.classList.contains('studio-drawer-scroll')) {
      return 500
    }
    return 0
  })

  mockApi.getTwinProfile.mockResolvedValue(BASE_PROFILE)
  mockApi.getTwinMood.mockResolvedValue({ emotion: 'calm', label: '平静平稳', reduce_push: false })
  mockApi.getTwinMessages.mockResolvedValue({
    items: makeMessages('a1', 100, 4),
    next_before_id: 99,
  })
  mockApi.deleteTwinMessage.mockResolvedValue({ deleted: true, id: 103 })
  mockApi.listTwinMemories.mockResolvedValue({ items: [], personalized_enabled: true })
  mockApi.getTwinProactive.mockResolvedValue({ items: [] })
  mockApi.reportIntimacy.mockResolvedValue({ delta: 0, intimacy: 25 })
  mockApi.getTimerStats.mockResolvedValue({ today_duration_sec: 0, streak: 0 })
  mockApi.listFlashcards.mockResolvedValue({ items: [], due_count: 0 })
  mockApi.listWrongs.mockResolvedValue({ items: [] })
})

afterEach(() => {
  scrollHeightSpy.mockRestore()
  clientHeightSpy.mockRestore()
  cleanup()
})

describe('TwinPage chat auto-scroll to latest message', () => {
  it('jumps directly to the latest message when becoming active after background load', async () => {
    const { container, rerender } = render(<TwinPage onToast={vi.fn()} isActive={false} />)

    await screen.findByText('a1-消息-103')

    const stream = container.querySelector('.chat-stream') as HTMLDivElement
    expect(stream).toBeTruthy()
    // 后台未激活时保持在顶部 0
    expect(stream.scrollTop).toBe(0)

    // 用户点击进入「AI 学伴」
    rerender(<TwinPage onToast={vi.fn()} isActive />)

    await waitFor(() => {
      // 1 条问候气泡 + 4 条对话消息 = 5 * 300 = 1500
      expect(stream.scrollHeight).toBe(1500)
      expect(stream.scrollTop).toBe(1500)
    })
  })

  it('jumps to the bottom when switching to another companion with the exact same message count', async () => {
    mockApi.setTwinAvatar.mockResolvedValue({ ...BASE_PROFILE, avatar_id: 'a2' })
    const { container } = render(<TwinPage onToast={vi.fn()} isActive />)

    await screen.findByText('a1-消息-103')
    const stream = container.querySelector('.chat-stream') as HTMLDivElement
    // 模拟用户在当前学伴往上翻看历史
    stream.scrollTop = 120
    fireEvent.scroll(stream)

    // 切换到同样 4 条历史消息的学伴 a2
    mockApi.getTwinMessages.mockResolvedValueOnce({
      items: makeMessages('a2', 200, 4),
      next_before_id: null,
    })

    const thumbs = container.querySelectorAll('.avatar-thumb')
    expect(thumbs.length).toBeGreaterThanOrEqual(2)
    fireEvent.click(thumbs[1])

    await screen.findByText('a2-消息-203')
    await waitFor(() => {
      expect(stream.scrollTop).toBe(1500)
    })
  })

  it('preserves scroll position instead of jumping to bottom when loading older messages', async () => {
    const { container } = render(<TwinPage onToast={vi.fn()} isActive />)

    await screen.findByText('a1-消息-103')
    const stream = container.querySelector('.chat-stream') as HTMLDivElement
    expect(stream.scrollHeight).toBe(1500)

    // 模拟用户滚动到顶部点击「查看更早对话记录」
    stream.scrollTop = 40
    fireEvent.scroll(stream)

    mockApi.getTwinMessages.mockResolvedValueOnce({
      items: makeMessages('a1', 90, 4),
      next_before_id: null,
    })

    const loadMoreBtn = await screen.findByRole('button', { name: '查看更早对话记录' })
    fireEvent.click(loadMoreBtn)

    await screen.findByText('a1-消息-90')
    await waitFor(() => {
      // 插入 4 条更早消息，高度从 1500 涨到 2700 (+1200)，应稳稳锚定在 40 + 1200 = 1240 而非跳底 2700
      expect(stream.scrollHeight).toBe(2700)
      expect(stream.scrollTop).toBe(1240)
    })
  })

  it('scrolls theater dialogue log drawer to the latest message and returns to bottom when leaving theater', async () => {
    const { container } = render(<TwinPage onToast={vi.fn()} isActive />)

    await screen.findByText('a1-消息-103')
    fireEvent.click(screen.getByRole('button', { name: /剧场模式/ }))

    const logBtn = await screen.findByRole('button', { name: /对话回顾/ })
    fireEvent.click(logBtn)

    await waitFor(() => {
      const drawerScroll = container.querySelector('.studio-drawer-scroll') as HTMLDivElement | null
      expect(drawerScroll).toBeTruthy()
      // 4 条记录 * 260 = 1040
      expect(drawerScroll!.scrollHeight).toBe(1040)
      expect(drawerScroll!.scrollTop).toBe(1040)
    })

    // 切回日常模式，聊天流应直接位于最底最新一条
    fireEvent.click(screen.getByRole('button', { name: /返回日常模式/ }))

    await waitFor(() => {
      const stream = container.querySelector('.chat-stream') as HTMLDivElement | null
      expect(stream).toBeTruthy()
      expect(stream!.scrollTop).toBe(1500)
    })
  })

  it('deletes a single message after two-click confirmation without jumping scroll position', async () => {
    const onToast = vi.fn()
    const { container } = render(<TwinPage onToast={onToast} isActive />)

    await screen.findByText('a1-消息-103')
    const stream = container.querySelector('.chat-stream') as HTMLDivElement
    // 模拟用户往上翻到历史位置
    stream.scrollTop = 180
    fireEvent.scroll(stream)

    const delBtns = screen.getAllByRole('button', { name: '删除这条消息' })
    expect(delBtns.length).toBe(4)

    // 首次点击进入二次确认，不直接发起删除请求
    fireEvent.click(delBtns[3])
    expect(mockApi.deleteTwinMessage).not.toHaveBeenCalled()
    const confirmBtn = screen.getByRole('button', { name: '确认删除这条消息' })

    // 第二次点击确认删除最后一条（id=103），仅删该条且不抢跳滚动条
    fireEvent.click(confirmBtn)
    await waitFor(() => {
      expect(mockApi.deleteTwinMessage).toHaveBeenCalledWith(103)
      expect(screen.queryByText('a1-消息-103')).toBeNull()
    })
    expect(screen.getByText('a1-消息-102')).toBeTruthy()
    expect(stream.scrollTop).toBe(180)
  })
})
