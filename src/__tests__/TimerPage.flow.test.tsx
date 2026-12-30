// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopSettings } from '../../electron/sidecar'
import type { LosWeeklyReport, TimerSession, TimerStats } from '../types/api'

const mockApi = vi.hoisted(() => ({
  getActiveTimer: vi.fn(),
  getTimerStats: vi.fn(),
  getTimerMonthStats: vi.fn(),
  listTimerSessions: vi.fn(),
  getLosProfile: vi.fn(),
  startTimer: vi.fn(),
  patchTimer: vi.fn(),
  completeTimer: vi.fn(),
  abortTimer: vi.fn(),
  reportInterrupt: vi.fn(),
  getSyncedNow: vi.fn(() => Date.now()),
  rebuildLosProfile: vi.fn(),
  getLosWeeklyReport: vi.fn(),
}))

vi.mock('../api/client', () => ({
  api: mockApi,
}))

vi.mock('../core/focusAudio', () => {
  const makeChannel = () => ({
    setCallbacks: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    setVolume: vi.fn(),
    stop: vi.fn(),
    stopImmediate: vi.fn(),
  })
  return {
    ambientAudio: makeChannel(),
    musicAudio: makeChannel(),
  }
})

vi.mock('../components/AmbientParticles', () => ({
  AmbientParticles: () => null,
}))

vi.mock('../components/MagicEffects', () => ({
  BorderBeam: () => null,
  MagicCard: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  NumberTicker: ({ value, format }: { value: number; format?: (v: number) => string }) => (
    <span>{format ? format(value) : String(value)}</span>
  ),
  triggerCelebration: vi.fn(),
}))

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

import { TimerPage } from '../pages/TimerPage'

const BASE_SETTINGS: DesktopSettings = {
  llmApiKey: '',
  llmBaseUrl: 'https://api.deepseek.com/v1',
  llmModel: 'deepseek-chat',
  visionApiKey: '',
  visionBaseUrl: '',
  visionModel: '',
  aiDailyQuota: 200,
  ocrDailyQuota: 50,
  autoLoginPhone: '13800000001',
  theme: 'espresso',
  closeToTray: false,
  focusSceneId: 'sanctuary',
  focusAutoImmersive: false,
  focusAutoDnd: false,
  focusAmbientId: 'none',
  focusAmbientVolume: 0.45,
  focusMusicVolume: 0.5,
  subjects: ['数学', '英语', '编程'],
}

const BASE_STATS: TimerStats = {
  today_duration_sec: 1500,
  week_duration_sec: 4500,
  session_count: 3,
  valid_session_count: 3,
  streak: 5,
  total_checkin_days: 12,
}

const ACTIVE_SESSION: TimerSession = {
  id: 101,
  user_id: 1,
  mode: 'pomodoro',
  planned_sec: 1500,
  subject_tag: '数学',
  status: 'ongoing',
  start_at: new Date().toISOString(),
  end_at: null,
  target_end_at: new Date(Date.now() + 1500_000).toISOString(),
  paused_at: null,
  paused_sec: 0,
  duration_sec: 0,
  elapsed_sec: 60,
  interrupted: false,
  interrupt_count: 0,
  cutoff_by_max_duration: false,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
}

const SAMPLE_WEEKLY_REPORT: LosWeeklyReport = {
  period: {
    week_offset: 0,
    start_date: '2026-12-28',
    end_date: '2027-01-03',
    label: '12/28 – 01/03',
    is_sunday_reminder: false,
  },
  focus: {
    total_min: 75,
    prev_week_min: 50,
    delta_pct: 50,
    sessions_count: 3,
    active_days: 4,
    avg_daily_min: 11,
    best_day: { date: '2026-12-29', weekday_label: '周二', minutes: 50 },
    daily_trend: [
      { date: '2026-12-28', weekday_label: '周一', minutes: 25, sessions: 1 },
      { date: '2026-12-29', weekday_label: '周二', minutes: 50, sessions: 2 },
      { date: '2026-12-30', weekday_label: '周三', minutes: 0, sessions: 0 },
      { date: '2026-12-31', weekday_label: '周四', minutes: 0, sessions: 0 },
      { date: '2027-01-01', weekday_label: '周五', minutes: 0, sessions: 0 },
      { date: '2027-01-02', weekday_label: '周六', minutes: 0, sessions: 0 },
      { date: '2027-01-03', weekday_label: '周日', minutes: 0, sessions: 0 },
    ],
  },
  subjects: {
    distribution: [{ subject: '数学', focus_min: 50, wrong_pending: 2, wrong_mastered: 1, share_pct: 67 }],
    weak_subjects: [{ subject: '数学', pending_wrongs: 2, focus_min: 50, reason: '待攻错题 2 道' }],
  },
  flashcards: {
    total_cards: 10,
    reviewed_this_week: 6,
    due_now: 2,
    overdue_count: 0,
    avg_ease: 2.5,
    retention_rate: 92,
    forgetting_curve: [
      { day_offset: 0, label: '今天', due_count: 2, estimated_retention_pct: 92 },
      { day_offset: 1, label: '明天', due_count: 1, estimated_retention_pct: 84 },
      { day_offset: 2, label: '1/1', due_count: 0, estimated_retention_pct: 77 },
      { day_offset: 3, label: '1/2', due_count: 0, estimated_retention_pct: 70 },
      { day_offset: 4, label: '1/3', due_count: 0, estimated_retention_pct: 64 },
      { day_offset: 5, label: '1/4', due_count: 0, estimated_retention_pct: 58 },
      { day_offset: 6, label: '1/5', due_count: 0, estimated_retention_pct: 53 },
    ],
  },
  activity: {
    notes_created: 2,
    files_uploaded: 1,
    wrongs_added: 2,
    wrongs_mastered: 1,
    palace_reviews: 3,
  },
  companion_letter: {
    companion_name: '诗梦',
    headline: '这周累计专注 75 分钟，每一步都算数。',
    body: '辛苦啦！本周稳稳专注了 75 分钟，下周我继续陪你攻克数学错题。',
    ai_generated: false,
    tips: ['优先给数学安排 2 轮错题复盘'],
  },
  generated_at: new Date().toISOString(),
}

beforeEach(() => {
  vi.clearAllMocks()
  mockApi.getSyncedNow.mockImplementation(() => Date.now())
  mockApi.getActiveTimer.mockResolvedValue({ session: null })
  mockApi.getTimerStats.mockResolvedValue(BASE_STATS)
  mockApi.getTimerMonthStats.mockResolvedValue({
    month_duration_sec: 9000,
    session_count: 6,
    valid_session_count: 6,
    month_checkin_days: 8,
  })
  mockApi.listTimerSessions.mockResolvedValue({ items: [], total: 0 })
  mockApi.getLosProfile.mockResolvedValue({
    focus_summary: { status: 'unknown' },
    weakness_summary: { status: 'unknown' },
    emotion_summary: { status: 'unknown' },
    review_summary: { status: 'unknown' },
    last_event_id: null,
    rebuilt_at: null,
    updated_at: null,
  })
  mockApi.rebuildLosProfile.mockResolvedValue({
    focus_summary: { status: 'unknown' },
    weakness_summary: { status: 'unknown' },
    emotion_summary: { status: 'unknown' },
    review_summary: { status: 'unknown' },
    last_event_id: null,
    rebuilt_at: null,
    updated_at: null,
  })
  mockApi.startTimer.mockResolvedValue({ session: ACTIVE_SESSION })
  mockApi.completeTimer.mockResolvedValue({
    session: { ...ACTIVE_SESSION, status: 'completed', duration_sec: 1500 },
    checkin: { checkin_date: '2026-12-30', streak: 6, total_days: 13 },
  })
  mockApi.getLosWeeklyReport.mockResolvedValue(SAMPLE_WEEKLY_REPORT)
})

afterEach(() => {
  cleanup()
})

describe('TimerPage core focus & settlement flow', () => {
  it('starts a Pomodoro session and completes settlement with toast feedback', async () => {
    const onToast = vi.fn()
    render(
      <TimerPage
        onToast={onToast}
        onActiveBadgeChange={vi.fn()}
        immersive={false}
        onSetImmersive={vi.fn().mockResolvedValue(undefined)}
        desktopSettings={BASE_SETTINGS}
        onUpdateDesktopSettings={vi.fn()}
        userSubjects={['数学', '英语', '编程']}
        onAddSubject={vi.fn().mockReturnValue(null)}
        onRemoveSubject={vi.fn()}
        onResetSubjects={vi.fn()}
        losSignals={[]}
        losGuardrail={null}
        losAdoption={null}
        losEvalBusy={false}
        losCompanion={{ name: '柳木诗梦', portrait: 'data:image/png;base64,iVBORw0KGgo=', accent: '#daa364' }}
        onRefreshLosSignals={vi.fn()}
        onExecuteLosSignal={vi.fn()}
        onFeedbackLosSignal={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    )

    const startBtn = await screen.findByRole('button', { name: /开启这一轮番茄钟/ })
    fireEvent.click(startBtn)

    await waitFor(() => {
      expect(mockApi.startTimer).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'pomodoro', planned_sec: 1500 })
      )
    })

    const completeBtn = await screen.findByRole('button', { name: /完成并打卡/ })
    fireEvent.click(completeBtn)

    await waitFor(() => {
      expect(mockApi.completeTimer).toHaveBeenCalledWith(101)
    })
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining('结算完成'), 'success')
  })

  it('opens LOS weekly report modal, auto-upgrades to AI letter and caches per week/companion', async () => {
    window.localStorage.clear()
    mockApi.getLosWeeklyReport.mockImplementation(async (opts?: { include_ai?: boolean }) => {
      if (opts?.include_ai) {
        return {
          ...SAMPLE_WEEKLY_REPORT,
          companion_letter: {
            ...SAMPLE_WEEKLY_REPORT.companion_letter,
            body: '这周你稳稳专注了 75 分钟，数学那两道错题下周我陪你一点点拆解完哦！',
            ai_generated: true,
          },
        }
      }
      return SAMPLE_WEEKLY_REPORT
    })

    render(
      <TimerPage
        onToast={vi.fn()}
        onActiveBadgeChange={vi.fn()}
        immersive={false}
        onSetImmersive={vi.fn().mockResolvedValue(undefined)}
        desktopSettings={BASE_SETTINGS}
        onUpdateDesktopSettings={vi.fn()}
        userSubjects={['数学', '英语']}
        onAddSubject={vi.fn().mockReturnValue(null)}
        onRemoveSubject={vi.fn()}
        onResetSubjects={vi.fn()}
        losSignals={[]}
        losGuardrail={null}
        losAdoption={null}
        losEvalBusy={false}
        losCompanion={{
          name: '柳木诗梦',
          portrait: 'data:image/png;base64,iVBORw0KGgo=',
          accent: '#daa364',
          style: '腼腆软萌同桌',
        }}
        onRefreshLosSignals={vi.fn()}
        onExecuteLosSignal={vi.fn()}
        onFeedbackLosSignal={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /学习周报/ }))

    // 首次打开先快开再自动升级为 AI 亲笔寄语
    expect(await screen.findByText(/本周书房手记/)).toBeTruthy()
    expect(await screen.findByText(/数学那两道错题下周我陪你一点点拆解完哦/)).toBeTruthy()
    expect(screen.getByText(/AI 亲笔/)).toBeTruthy()
    expect(
      mockApi.getLosWeeklyReport.mock.calls.filter((c) => c[0]?.include_ai === true)
    ).toHaveLength(1)

    // 关闭后再次打开同一周：命中本地缓存，不再重复发起 include_ai=true 请求
    fireEvent.click(screen.getByRole('button', { name: '关闭周报' }))
    fireEvent.click(screen.getByRole('button', { name: /学习周报/ }))
    expect(await screen.findByText(/数学那两道错题下周我陪你一点点拆解完哦/)).toBeTruthy()
    expect(
      mockApi.getLosWeeklyReport.mock.calls.filter((c) => c[0]?.include_ai === true)
    ).toHaveLength(1)
  })
})
