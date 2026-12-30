// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TwinStudySession } from '../types/api'

const mockApi = vi.hoisted(() => ({
  listBrainFiles: vi.fn(),
  createTwinStudySession: vi.fn(),
}))

vi.mock('../api/client', () => ({
  api: mockApi,
}))

import { TwinTutorBar, TwinTutorLauncherModal } from '../components/TwinTutorPanel'

const SAMPLE_SESSION: TwinStudySession = {
  id: 11,
  avatar_id: 'a3',
  title: '《大学物理电磁学》精讲复习',
  subject_tag: '大学物理',
  source_file_id: 5,
  source_file_title: '大学物理电磁学.md',
  next_chunk_offset: 3,
  steps: [
    { id: 's1', title: '静电场与库仑定律', status: 'done', chunk_start: 0, chunk_end: 2 },
    { id: 's2', title: '高斯定理与电通量', status: 'in_progress', chunk_start: 3, chunk_end: 5 },
    { id: 's3', title: '电势与静电能', status: 'pending', chunk_start: 6, chunk_end: 8 },
  ],
  current_step_index: 1,
  current_step: { id: 's2', title: '高斯定理与电通量', status: 'in_progress', chunk_start: 3, chunk_end: 5 },
  total_steps: 3,
  done_steps: 1,
  review_steps: 0,
  progress_pct: 33,
  status: 'active',
  created_at: '2026-12-30T10:00:00Z',
  updated_at: '2026-12-30T10:15:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('TwinTutorBar & TwinTutorLauncherModal', () => {
  it('displays persistent breakpoint progress, triggers continue and step jump/check actions', async () => {
    const onContinueStep = vi.fn()
    const onToggleStepStatus = vi.fn().mockResolvedValue(undefined)
    const onArchiveSession = vi.fn().mockResolvedValue(undefined)

    render(
      <TwinTutorBar
        session={SAMPLE_SESSION}
        companionName="斯卡蕾特"
        streaming={false}
        onContinueStep={onContinueStep}
        onToggleStepStatus={onToggleStepStatus}
        onArchiveSession={onArchiveSession}
        onOpenLauncher={vi.fn()}
      />
    )

    expect(screen.getByText('《大学物理电磁学》精讲复习')).toBeTruthy()
    expect(screen.getByText('1/3 节')).toBeTruthy()
    expect(screen.getByText(/当前焦点：高斯定理与电通量/)).toBeTruthy()
    expect(screen.getByText(/资料断点第 4 段/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /继续带学/ }))
    expect(onContinueStep).toHaveBeenCalledWith()

    // 展开清单：勾选第 2 节完成 & 点击第 3 节「讲这节」
    fireEvent.click(screen.getByRole('button', { name: /清单/ }))
    expect(screen.getByText('2. 高斯定理与电通量')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '标记完成 高斯定理与电通量' }))
    await waitFor(() => {
      expect(onToggleStepStatus).toHaveBeenCalledWith(1, 'done')
    })

    const jumpBtns = screen.getAllByRole('button', { name: '讲这节' })
    fireEvent.click(jumpBtns[2])
    expect(onContinueStep).toHaveBeenCalledWith(2)
  })

  it('launches a file-outlined study session from Brain files and dispatches auto prompt', async () => {
    mockApi.listBrainFiles.mockResolvedValue({
      items: [
        {
          id: 5,
          title: '大学物理电磁学.md',
          subject_tag: '大学物理',
          file_type: 'txt',
          parse_status: 'ready',
          created_at: '2026-12-30T09:00:00Z',
        },
      ],
      total: 1,
      page: 1,
    })
    mockApi.createTwinStudySession.mockResolvedValue({
      ...SAMPLE_SESSION,
      current_step_index: 0,
      current_step: SAMPLE_SESSION.steps[0],
      next_chunk_offset: 0,
    })

    const onStartSession = vi.fn()
    const onClose = vi.fn()

    render(
      <TwinTutorLauncherModal
        open
        companionName="斯卡蕾特"
        avatarId="a3"
        sessions={[]}
        onClose={onClose}
        onStartSession={onStartSession}
        onResumeSession={vi.fn().mockResolvedValue(undefined)}
        onDeleteSession={vi.fn().mockResolvedValue(undefined)}
        onToast={vi.fn()}
      />
    )

    expect(await screen.findByText('大学物理电磁学.md')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /立即开始带学/ }))

    await waitFor(() => {
      expect(mockApi.createTwinStudySession).toHaveBeenCalledWith({
        source_file_id: 5,
        avatar_id: 'a3',
      })
    })
    expect(onStartSession).toHaveBeenCalledTimes(1)
    expect(onStartSession.mock.calls[0][1]).toContain('file_id=5')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
