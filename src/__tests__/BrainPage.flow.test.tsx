// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainNote } from '../types/api'

const mockApi = vi.hoisted(() => ({
  listBrainNotes: vi.fn(),
  getBrainNote: vi.fn(),
  createBrainNote: vi.fn(),
  updateBrainNote: vi.fn(),
  deleteBrainNote: vi.fn(),
  listBrainFiles: vi.fn(),
  uploadBrainFile: vi.fn(),
  listBrainFlashcards: vi.fn(),
  listBrainDiaries: vi.fn(),
  listWrongs: vi.fn(),
  getTwinProfile: vi.fn(),
}))

vi.mock('../api/client', () => {
  class MockKaroApiError extends Error {
    code: string
    status: number
    constructor(message: string, status = 0, code = 'NETWORK_ERROR') {
      super(message)
      this.name = 'KaroApiError'
      this.status = status
      this.code = code
    }
  }
  return {
    api: mockApi,
    KaroApiError: MockKaroApiError,
  }
})

vi.mock('../components/MarkdownView', () => ({
  MarkdownView: ({ content }: { content: string }) => <div data-testid="md-preview">{content}</div>,
}))

import { KaroApiError } from '../api/client'
import { BrainPage } from '../pages/BrainPage'

const EXISTING_NOTE: BrainNote = {
  id: 10,
  title: '高数泰勒展开',
  content_md: '初始公式内容',
  tags: ['数学'],
  version: 1,
  created_at: '2026-12-28T10:00:00Z',
  updated_at: '2026-12-28T10:00:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  mockApi.listBrainNotes.mockResolvedValue({
    items: [
      {
        id: EXISTING_NOTE.id,
        title: EXISTING_NOTE.title,
        summary: EXISTING_NOTE.content_md,
        tags: EXISTING_NOTE.tags,
        version: EXISTING_NOTE.version,
        updated_at: EXISTING_NOTE.updated_at,
      },
    ],
    total: 1,
    page: 1,
  })
  mockApi.getBrainNote.mockResolvedValue(EXISTING_NOTE)
  mockApi.listBrainFiles.mockResolvedValue({ items: [], total: 0, page: 1 })
  mockApi.listBrainFlashcards.mockResolvedValue({ items: [], total: 0, due_count: 0, page: 1 })
  mockApi.listBrainDiaries.mockResolvedValue({ items: [], total: 0, page: 1 })
  mockApi.listWrongs.mockResolvedValue({ items: [] })
  mockApi.getTwinProfile.mockResolvedValue({ avatar_id: 'a1', intimacy: 10 })
})

afterEach(() => {
  cleanup()
})

describe('BrainPage core Markdown note save & optimistic lock flow', () => {
  it('opens an existing note, tracks dirty state, and saves via Ctrl+S with version', async () => {
    const onToast = vi.fn()
    mockApi.updateBrainNote.mockResolvedValue({
      ...EXISTING_NOTE,
      content_md: '初始公式内容 + 麦克劳林余项',
      version: 2,
    })

    render(
      <BrainPage
        onToast={onToast}
        isActive
        userSubjects={['数学', '英语']}
        onAddSubject={vi.fn().mockReturnValue(null)}
      />
    )

    // 点击左侧列表打开笔记
    const noteCard = await screen.findByText('高数泰勒展开')
    fireEvent.click(noteCard)

    const editor = await screen.findByDisplayValue('初始公式内容')
    fireEvent.change(editor, { target: { value: '初始公式内容 + 麦克劳林余项' } })

    expect(screen.getByText('有未保存修改')).toBeTruthy()
    expect(screen.getByRole('button', { name: /保存\*/ })).toBeTruthy()

    // 触发 Ctrl+S 快捷键保存
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })

    await waitFor(() => {
      expect(mockApi.updateBrainNote).toHaveBeenCalledWith(10, {
        title: '高数泰勒展开',
        content_md: '初始公式内容 + 麦克劳林余项',
        tags: ['数学'],
        version: 1,
      })
    })
    await waitFor(() => {
      expect(screen.getAllByText('已保存').length).toBeGreaterThan(0)
    })
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining('保存'), 'success')
  })

  it('handles NOTE_VERSION_CONFLICT gracefully without losing user draft', async () => {
    const onToast = vi.fn()
    mockApi.updateBrainNote.mockRejectedValue(
      new KaroApiError('版本冲突', 409, 'NOTE_VERSION_CONFLICT')
    )

    render(
      <BrainPage
        onToast={onToast}
        isActive
        userSubjects={['数学']}
        onAddSubject={vi.fn().mockReturnValue(null)}
      />
    )

    fireEvent.click(await screen.findByText('高数泰勒展开'))
    const editor = (await screen.findByDisplayValue('初始公式内容')) as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: '本地刚写的重要推导' } })

    fireEvent.click(screen.getByRole('button', { name: /保存\*/ }))

    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(expect.stringContaining('冲突'), 'error')
    })
    // 发生版本冲突时用户草稿必须完整保留，不能被清空
    expect(editor.value).toBe('本地刚写的重要推导')
  })

  it('allows uploading .md Markdown files through the files tab without rejecting extension', async () => {
    const onToast = vi.fn()
    mockApi.uploadBrainFile.mockResolvedValue({
      id: 99,
      title: '大学物理电磁学.md',
      file_type: 'txt',
      subject_tag: '大学物理',
      parse_status: 'ok',
      summary: '麦克斯韦方程组',
      created_at: '2026-12-30T10:00:00Z',
    })

    const { container } = render(
      <BrainPage
        onToast={onToast}
        isActive
        userSubjects={['大学物理']}
        onAddSubject={vi.fn().mockReturnValue(null)}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /资料库/ }))
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(fileInput).toBeTruthy()
    expect(fileInput.accept).toContain('.md')

    const mdFile = new File(['# 麦克斯韦方程组\n高斯定律'], '大学物理电磁学.md', { type: 'text/markdown' })
    fireEvent.change(fileInput, { target: { files: [mdFile] } })

    await waitFor(() => {
      expect(mockApi.uploadBrainFile).toHaveBeenCalledWith(mdFile, '大学物理')
    })
    expect(onToast).not.toHaveBeenCalledWith(expect.stringContaining('不支持'), 'error')
  })
})
