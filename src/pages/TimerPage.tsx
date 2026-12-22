import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Square,
} from 'lucide-react'
import focusSanctuaryImg from '../assets/focus-sanctuary.jpg'
import { api } from '../api/client'
import { SUBJECTS, SUBJECT_COLORS } from '../constants/subjects'
import type { LosProfile, TimerMode, TimerMonthStats, TimerSession, TimerStats } from '../types/api'

interface TimerPageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  onActiveBadgeChange: (badge: string | null) => void
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

function formatDurationHuman(sec: number): string {
  const m = Math.floor(sec / 60)
  const h = Math.floor(m / 60)
  const rm = m % 60
  if (h > 0) return `${h}h ${rm}m`
  if (m > 0) return `${m} 分钟`
  return `${sec} 秒`
}

function currentMonthStr(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

const QUICK_MINUTES = [25, 45, 60, 90]

function toTimeInputValue(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function defaultCountdownTime(): string {
  return toTimeInputValue(new Date(Date.now() + 90 * 60_000))
}

function resolveCountdownTarget(timeStr: string, baseNow: Date): {
  target: Date
  diffSec: number
  isTomorrow: boolean
  valid: boolean
  error: string | null
} {
  const match = /^(\d{2}):(\d{2})$/.exec(timeStr.trim())
  if (!match) {
    return { target: baseNow, diffSec: 0, isTomorrow: false, valid: false, error: '请选择有效截止时间' }
  }
  const hh = Number(match[1])
  const mm = Number(match[2])
  const candidate = new Date(baseNow.getTime())
  candidate.setHours(hh, mm, 0, 0)

  let isTomorrow = false
  if (candidate.getTime() <= baseNow.getTime() + 30_000) {
    candidate.setDate(candidate.getDate() + 1)
    isTomorrow = true
  }

  let diffSec = Math.floor((candidate.getTime() - baseNow.getTime()) / 1000)
  // 贴近 12 小时边界时预留 10 秒安全裕度，防止真机/系统时钟漂移触发 422
  const maxSec = 12 * 3600 - 10
  if (diffSec > maxSec) {
    return {
      target: candidate,
      diffSec,
      isTomorrow,
      valid: false,
      error: '倒计时跨度不能超过 12 小时',
    }
  }
  if (diffSec < 60) {
    return {
      target: candidate,
      diffSec,
      isTomorrow,
      valid: false,
      error: '截止时刻需至少晚于当前 1 分钟',
    }
  }
  return { target: candidate, diffSec, isTomorrow, valid: true, error: null }
}

export function TimerPage({ onToast, onActiveBadgeChange }: TimerPageProps) {
  const [active, setActive] = useState<TimerSession | null>(null)
  const [mode, setMode] = useState<TimerMode>('pomodoro')
  const [subject, setSubject] = useState<string>('数学')
  const [pomodoroMin, setPomodoroMin] = useState(25)
  const [countdownTime, setCountdownTime] = useState<string>(defaultCountdownTime)

  const [stats, setStats] = useState<TimerStats | null>(null)
  const [monthStats, setMonthStats] = useState<TimerMonthStats | null>(null)
  const [month, setMonth] = useState(currentMonthStr())
  const [filterSubject, setFilterSubject] = useState('')
  const [history, setHistory] = useState<TimerSession[]>([])
  const [losProfile, setLosProfile] = useState<LosProfile | null>(null)
  const [showLos, setShowLos] = useState(false)

  const [nowTick, setNowTick] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const autoSettledIdRef = useRef<number | null>(null)

  const refreshAll = useCallback(async () => {
    try {
      const [activeRes, statsRes, monthRes, listRes, losRes] = await Promise.all([
        api.getActiveTimer(),
        api.getTimerStats('week', filterSubject || undefined),
        api.getTimerMonthStats(month, filterSubject || undefined),
        api.listTimerSessions(25, filterSubject || undefined),
        api.getLosProfile().catch(() => null),
      ])
      setActive(activeRes.session)
      setStats(statsRes)
      setMonthStats(monthRes)
      setHistory(listRes.items || [])
      if (losRes) setLosProfile(losRes)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载专注数据失败', 'error')
    }
  }, [filterSubject, month, onToast])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  useEffect(() => {
    const intervalMs = active && active.status === 'ongoing' ? 1000 : 15_000
    const t = setInterval(() => setNowTick(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [active])

  const countdownPreview = useMemo(() => {
    return resolveCountdownTarget(countdownTime, new Date(nowTick))
  }, [countdownTime, nowTick])

  const timing = useMemo(() => {
    if (!active) return { elapsed: 0, remaining: null as number | null, progress: 0 }
    const startMs = Date.parse(active.start_at)
    const refMs =
      active.status === 'paused' && active.paused_at
        ? Date.parse(active.paused_at)
        : Math.max(nowTick, startMs)
    const elapsed = Math.max(0, Math.floor((refMs - startMs) / 1000) - (active.paused_sec || 0))

    if (active.mode === 'pomodoro' && active.planned_sec) {
      const rem = Math.max(0, active.planned_sec - elapsed)
      return { elapsed, remaining: rem, progress: Math.min(1, elapsed / active.planned_sec) }
    }
    if (active.mode === 'countdown' && active.target_end_at) {
      const targetMs = Date.parse(active.target_end_at)
      const total = Math.max(1, Math.floor((targetMs - startMs) / 1000))
      const rem = Math.max(0, Math.floor((targetMs - refMs) / 1000))
      return { elapsed, remaining: rem, progress: Math.min(1, (total - rem) / total) }
    }
    // 自由正向模式以 60 分钟一圈做视觉呼吸弧
    return { elapsed, remaining: null, progress: (elapsed % 3600) / 3600 }
  }, [active, nowTick])

  useEffect(() => {
    if (!active) {
      onActiveBadgeChange(null)
    } else if (active.status === 'paused') {
      onActiveBadgeChange('暂停')
    } else {
      const val = timing.remaining !== null ? timing.remaining : timing.elapsed
      onActiveBadgeChange(formatClock(val))
    }
  }, [active, timing.elapsed, timing.remaining, onActiveBadgeChange])

  useEffect(() => {
    if (
      active &&
      active.status === 'ongoing' &&
      (active.mode === 'pomodoro' || active.mode === 'countdown') &&
      timing.remaining === 0 &&
      !busy &&
      autoSettledIdRef.current !== active.id
    ) {
      autoSettledIdRef.current = active.id
      void handleComplete()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timing.remaining, active?.id, active?.status, busy])

  async function handleStart() {
    setBusy(true)
    try {
      const payload: {
        mode: TimerMode
        subject_tag: string
        planned_sec?: number
        target_end_at?: string
      } = { mode, subject_tag: subject }

      if (mode === 'pomodoro') {
        payload.planned_sec = pomodoroMin * 60
      } else if (mode === 'countdown') {
        const resolved = resolveCountdownTarget(countdownTime, api.getSyncedNow())
        if (!resolved.valid) {
          onToast(resolved.error || '截止时间不合法', 'error')
          setBusy(false)
          return
        }
        payload.target_end_at = resolved.target.toISOString()
      }

      const res = await api.startTimer(payload)
      setActive(res.session)
      setNowTick(Date.now())
      onToast(`进入专注状态 · ${subject}`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动计时失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handlePauseResume() {
    if (!active) return
    setBusy(true)
    try {
      const action = active.status === 'ongoing' ? 'pause' : 'resume'
      const res = await api.updateTimer(active.id, action)
      setActive(res.session)
      setNowTick(Date.now())
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleComplete() {
    if (!active) return
    setBusy(true)
    try {
      const res = await api.completeTimer(active.id)
      setActive(null)
      const checkinTip = res.checkin ? ` · 已连签 ${res.checkin.streak} 天！` : ''
      onToast(`专注结算完成（${formatDurationHuman(res.session.duration_sec || 0)}）${checkinTip}`, 'success')
      await refreshAll()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '结算失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleAbort() {
    if (!active) return
    setBusy(true)
    try {
      await api.abortTimer(active.id)
      setActive(null)
      onToast('已结束本次专注', 'info')
      await refreshAll()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '放弃失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleRebuildLos() {
    try {
      const rebuilt = await api.rebuildLosProfile()
      setLosProfile(rebuilt)
      onToast('LOS 学情画像已按事件流重建', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '重建失败', 'error')
    }
  }

  function applyCountdownPreset(kind: 'nextHour' | number) {
    const base = api.getSyncedNow()
    if (kind === 'nextHour') {
      const next = new Date(base.getTime())
      next.setMinutes(0, 0, 0)
      next.setHours(next.getHours() + 1)
      if (next.getTime() - base.getTime() < 5 * 60_000) {
        next.setHours(next.getHours() + 1)
      }
      setCountdownTime(toTimeInputValue(next))
    } else {
      setCountdownTime(toTimeInputValue(new Date(base.getTime() + kind * 60_000)))
    }
    setNowTick(Date.now())
  }

  const displayTime = active
    ? formatClock(timing.remaining !== null ? timing.remaining : timing.elapsed)
    : mode === 'pomodoro'
      ? formatClock(pomodoroMin * 60)
      : mode === 'countdown'
        ? countdownPreview.valid
          ? formatClock(countdownPreview.diffSec)
          : '--:--'
        : '00:00'

  // SVG 环形刻度表盘参数
  const radius = 104
  const circumference = 2 * Math.PI * radius
  const visualProgress = active
    ? timing.progress
    : mode === 'pomodoro'
      ? (pomodoroMin / 120) * 0.25
      : mode === 'countdown' && countdownPreview.valid
        ? Math.min(1, countdownPreview.diffSec / (12 * 3600))
        : 0
  const dashOffset = circumference * (1 - visualProgress)

  return (
    <div className="page-scroll">
      <div className="page-header">
        <div>
          <h1 className="page-title">专注圣殿</h1>
          <p className="page-desc">静心研习 · 番茄与倒计时精准对齐本机时钟，切页后台持续计时</p>
        </div>
        <button className="btn btn-sm" onClick={() => void refreshAll()}>
          <RefreshCw size={13} /> 同步数据
        </button>
      </div>

      {/* 非对称主次布局：左侧 1.32fr 沉浸圣殿 + 右侧 1fr 数据与记录 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(440px, 1.32fr) minmax(320px, 1fr)', gap: 20, alignItems: 'start' }}>
        {/* 左侧主视觉：星夜书斋专注表盘 */}
        <div className="sanctuary-card">
          <div className="sanctuary-banner">
            <img src={focusSanctuaryImg} alt="深夜星夜书斋" />
            <div className="sanctuary-overlay-bar">
              <div className="glass-pill">
                <Sparkles size={13} color="#e6b873" />
                <span>
                  {active
                    ? `${active.subject_tag || '未分类'} · ${active.status === 'paused' ? '已暂停' : '深度专注中'}`
                    : 'Celestial Study Desk'}
                </span>
              </div>
              {stats && stats.streak > 0 && (
                <div className="glass-pill">
                  <Flame size={13} color="#e6b873" />
                  <span>连签 {stats.streak} 天</span>
                </div>
              )}
            </div>
          </div>

          <div className="col" style={{ padding: '0 26px 26px', alignItems: 'center', gap: 16 }}>
            {/* 精密 SVG 环形表盘 */}
            <div className="dial-wrap">
              <svg width="248" height="248" viewBox="0 0 248 248">
                <defs>
                  <linearGradient id="karoDialGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#f4d69e" />
                    <stop offset="100%" stopColor="#5ec2b7" />
                  </linearGradient>
                </defs>
                {/* 外圈 48 道微刻度 */}
                {Array.from({ length: 48 }).map((_, i) => {
                  const angle = (i * 360) / 48
                  const major = i % 4 === 0
                  return (
                    <line
                      key={i}
                      x1="124"
                      y1={major ? '6' : '9'}
                      x2="124"
                      y2={major ? '14' : '13'}
                      stroke="var(--text-muted)"
                      strokeOpacity={major ? '0.45' : '0.2'}
                      strokeWidth={major ? '1.5' : '1'}
                      transform={`rotate(${angle} 124 124)`}
                    />
                  )
                })}
                {/* 背景圆轨 */}
                <circle
                  cx="124"
                  cy="124"
                  r={radius}
                  fill="var(--bg-card-subtle)"
                  stroke="var(--border)"
                  strokeWidth="7"
                />
                {/* 动态进度弧 */}
                <circle
                  cx="124"
                  cy="124"
                  r={radius}
                  fill="none"
                  stroke="url(#karoDialGrad)"
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90 124 124)"
                  style={{ transition: 'stroke-dashoffset 0.5s cubic-bezier(0.22, 1, 0.36, 1)' }}
                />
              </svg>
              <div className="dial-center">
                <div className="muted" style={{ fontSize: 11.5, letterSpacing: 1.2, textTransform: 'uppercase' }}>
                  {active
                    ? active.mode === 'pomodoro'
                      ? 'Pomodoro'
                      : active.mode === 'countdown'
                        ? 'Countdown'
                        : 'Free Focus'
                    : mode === 'pomodoro'
                      ? '番茄专注'
                      : mode === 'focus'
                        ? '自由正向'
                        : '目标倒计时'}
                </div>
                <div className="dial-digits" style={{ marginTop: 4 }}>{displayTime}</div>
                <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
                  {active
                    ? active.mode === 'countdown' && active.target_end_at
                      ? `截止 ${toTimeInputValue(new Date(active.target_end_at))} · 到点硬结算`
                      : `已专注 ${formatDurationHuman(timing.elapsed)}`
                    : mode === 'countdown'
                      ? countdownPreview.valid
                        ? `${countdownPreview.isTomorrow ? '明日 ' : '今日 '}${countdownTime} 准时停笔`
                        : countdownPreview.error || '请选择截止时刻'
                      : `当前科目：${subject}`}
                </div>
              </div>
            </div>

            {!active ? (
              <>
                <div className="tabs">
                  {(['pomodoro', 'focus', 'countdown'] as TimerMode[]).map((m) => (
                    <button key={m} className={`tab ${mode === m ? 'active' : ''}`} onClick={() => setMode(m)}>
                      {m === 'pomodoro' ? '番茄钟' : m === 'focus' ? '自由正向' : '倒计时'}
                    </button>
                  ))}
                </div>

                {mode === 'pomodoro' && (
                  <div className="col" style={{ width: '100%', maxWidth: 420, gap: 8 }}>
                    <div className="between">
                      <div className="chips">
                        {QUICK_MINUTES.map((m) => (
                          <button
                            key={m}
                            className={`chip ${pomodoroMin === m ? 'selected' : ''}`}
                            onClick={() => setPomodoroMin(m)}
                          >
                            {m} min
                          </button>
                        ))}
                      </div>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--accent)' }}>
                        {pomodoroMin} min
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={120}
                      step={5}
                      value={pomodoroMin}
                      onChange={(e) => setPomodoroMin(Number(e.target.value))}
                    />
                    <div className="muted" style={{ textAlign: 'center', fontSize: 11.5 }}>
                      按净专注时长计算，中途暂停会顺延结束时间
                    </div>
                  </div>
                )}

                {mode === 'countdown' && (
                  <div className="col" style={{ width: '100%', maxWidth: 440, gap: 10 }}>
                    <div className="card-subtle between" style={{ padding: '10px 14px' }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>设定截止时刻（硬交卷）</div>
                        <div className="muted" style={{ fontSize: 11.5 }}>
                          暂停不顺延，到点服务端自动结算 · 最长 12 小时
                        </div>
                      </div>
                      <input
                        type="time"
                        className="input"
                        style={{ width: 120, fontFamily: 'var(--font-mono)', fontWeight: 700, textAlign: 'center' }}
                        value={countdownTime}
                        onChange={(e) => {
                          setCountdownTime(e.target.value)
                          setNowTick(Date.now())
                        }}
                      />
                    </div>
                    <div className="chips" style={{ justifyContent: 'center' }}>
                      <button className="chip" onClick={() => applyCountdownPreset('nextHour')}>到下一整点</button>
                      <button className="chip" onClick={() => applyCountdownPreset(90)}>模考 90m</button>
                      <button className="chip" onClick={() => applyCountdownPreset(120)}>模考 120m</button>
                      <button className="chip" onClick={() => applyCountdownPreset(180)}>模考 180m</button>
                    </div>
                    {!countdownPreview.valid && (
                      <div className="badge badge-danger" style={{ justifyContent: 'center' }}>
                        {countdownPreview.error}
                      </div>
                    )}
                  </div>
                )}

                <div style={{ width: '100%', maxWidth: 460 }}>
                  <div className="chips" style={{ justifyContent: 'center' }}>
                    {SUBJECTS.map((s) => (
                      <button
                        key={s}
                        className={`chip ${subject === s ? 'selected' : ''}`}
                        onClick={() => setSubject(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  className="btn btn-primary"
                  disabled={busy || (mode === 'countdown' && !countdownPreview.valid)}
                  onClick={() => void handleStart()}
                  style={{ width: '100%', maxWidth: 300, padding: '12px 24px', fontSize: 15, borderRadius: 12 }}
                >
                  <Play size={16} fill="currentColor" />
                  {mode === 'countdown'
                    ? `开始倒计时（至 ${countdownTime}）`
                    : mode === 'focus'
                      ? '开启自由专注'
                      : '开启这一轮番茄钟'}
                </button>
              </>
            ) : (
              <div className="row" style={{ gap: 12 }}>
                <button className="btn" disabled={busy} onClick={() => void handlePauseResume()} style={{ padding: '10px 18px' }}>
                  {active.status === 'ongoing' ? <Pause size={15} /> : <Play size={15} />}
                  {active.status === 'ongoing' ? '暂歇片刻' : '继续专注'}
                </button>
                <button className="btn btn-primary" disabled={busy} onClick={() => void handleComplete()} style={{ padding: '10px 22px' }}>
                  <CheckCircle2 size={15} /> 完成并打卡
                </button>
                <button className="btn btn-danger" disabled={busy} onClick={() => void handleAbort()} style={{ padding: '10px 16px' }}>
                  <Square size={14} /> 放弃
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 右侧信息列：精炼指标 + 历史记录 */}
        <div className="col" style={{ gap: 16 }}>
          <div className="grid-2" style={{ gap: 12 }}>
            <div className="card" style={{ padding: '16px 18px' }}>
              <div className="muted">今日有效专注</div>
              <div className="stat-value" style={{ marginTop: 6, color: 'var(--accent)' }}>
                {formatDurationHuman(stats?.today_duration_sec ?? 0)}
              </div>
              <div className="muted" style={{ marginTop: 4 }}>本周 {formatDurationHuman(stats?.week_duration_sec ?? 0)}</div>
            </div>
            <div className="card" style={{ padding: '16px 18px' }}>
              <div className="muted">连续打卡</div>
              <div className="stat-value row" style={{ marginTop: 6, color: 'var(--teal)' }}>
                <Flame size={21} /> {stats?.streak ?? 0} 天
              </div>
              <div className="muted" style={{ marginTop: 4 }}>累计 {stats?.total_checkin_days ?? 0} 天</div>
            </div>
            <div className="card" style={{ padding: '16px 18px' }}>
              <div className="muted">本周完成</div>
              <div className="stat-value" style={{ marginTop: 6 }}>{stats?.session_count ?? 0} 次</div>
              <div className="muted" style={{ marginTop: 4 }}>有效 {stats?.valid_session_count ?? 0} 次</div>
            </div>
            <div className="card" style={{ padding: '16px 18px' }}>
              <div className="between">
                <span className="muted">月度总计</span>
                <input
                  type="month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                  style={{
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border)',
                    color: 'var(--text-primary)',
                    borderRadius: 6,
                    padding: '1px 5px',
                    fontSize: 11,
                  }}
                />
              </div>
              <div className="stat-value" style={{ marginTop: 6 }}>
                {formatDurationHuman(monthStats?.month_duration_sec ?? 0)}
              </div>
              <div className="muted" style={{ marginTop: 4 }}>打卡 {monthStats?.month_checkin_days ?? 0} 天</div>
            </div>
          </div>

          <div className="card" style={{ padding: '18px 20px' }}>
            <div className="card-title">
              <span>专注足迹</span>
              <select
                className="select"
                style={{ width: 120, padding: '4px 8px', fontSize: 12 }}
                value={filterSubject}
                onChange={(e) => setFilterSubject(e.target.value)}
              >
                <option value="">全部科目</option>
                {SUBJECTS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>

            {history.length === 0 ? (
              <div className="empty-state" style={{ padding: '28px 12px' }}>
                暂无专注记录，点击左侧开启今天的第一轮沉浸学习
              </div>
            ) : (
              <div className="col" style={{ gap: 8, maxHeight: 330, overflowY: 'auto' }}>
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="between"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 11,
                      background: 'var(--bg-card-subtle)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div>
                      <div className="row" style={{ gap: 8 }}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 99,
                            background: SUBJECT_COLORS[item.subject_tag || '未分类'] || '#e6b873',
                          }}
                        />
                        <strong style={{ fontSize: 13.5 }}>{item.subject_tag || '未分类'}</strong>
                        <span className={`badge ${item.status === 'completed' ? 'badge-success' : 'badge-warning'}`}>
                          {item.status === 'completed' ? '已完成' : '已放弃'}
                        </span>
                      </div>
                      <div className="muted" style={{ marginTop: 2, fontSize: 11.5 }}>
                        {new Date(item.start_at).toLocaleString()}
                      </div>
                    </div>
                    <strong style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent)', fontSize: 13 }}>
                      {formatDurationHuman(item.duration_sec || 0)}
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 折叠式 Learning OS 学情投影 */}
          <div className="card" style={{ padding: '14px 18px' }}>
            <div className="between" style={{ cursor: 'pointer' }} onClick={() => setShowLos((v) => !v)}>
              <div className="row" style={{ gap: 8 }}>
                <Sparkles size={15} color="var(--accent)" />
                <strong style={{ fontSize: 13.5 }}>Learning OS 学情画像投影（V0.3）</strong>
              </div>
              <div className="row">
                {showLos && (
                  <button
                    className="btn btn-sm"
                    onClick={(e) => {
                      e.stopPropagation()
                      void handleRebuildLos()
                    }}
                  >
                    <RefreshCw size={12} /> 重建
                  </button>
                )}
                {showLos ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </div>
            </div>
            {showLos && (
              <div className="grid-2" style={{ marginTop: 12, gap: 10 }}>
                {[
                  { label: '专注维度', data: losProfile?.focus_summary },
                  { label: '薄弱维度', data: losProfile?.weakness_summary },
                  { label: '情绪维度', data: losProfile?.emotion_summary },
                  { label: '复习维度', data: losProfile?.review_summary },
                ].map((dim) => (
                  <div key={dim.label} className="card-subtle" style={{ padding: 10 }}>
                    <div className="between" style={{ marginBottom: 4 }}>
                      <strong style={{ fontSize: 12.5 }}>{dim.label}</strong>
                      <span className="badge">{String(dim.data?.status || 'unknown')}</span>
                    </div>
                    <pre
                      style={{
                        margin: 0,
                        fontSize: 11,
                        fontFamily: 'var(--font-mono)',
                        color: 'var(--text-secondary)',
                        whiteSpace: 'pre-wrap',
                      }}
                    >
                      {JSON.stringify(dim.data ?? { status: 'unknown' }, null, 2)}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
