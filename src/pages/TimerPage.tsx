import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Flame, Pause, Play, RefreshCw, Square, Timer as TimerIcon } from 'lucide-react'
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
  if (h > 0) return `${h} 小时 ${rm} 分钟`
  if (m > 0) return `${m} 分钟`
  return `${sec} 秒`
}

function currentMonthStr(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

export function TimerPage({ onToast, onActiveBadgeChange }: TimerPageProps) {
  const [active, setActive] = useState<TimerSession | null>(null)
  const [mode, setMode] = useState<TimerMode>('pomodoro')
  const [subject, setSubject] = useState<string>('数学')
  const [pomodoroMin, setPomodoroMin] = useState(25)
  const [countdownMin, setCountdownMin] = useState(45)

  const [stats, setStats] = useState<TimerStats | null>(null)
  const [monthStats, setMonthStats] = useState<TimerMonthStats | null>(null)
  const [month, setMonth] = useState(currentMonthStr())
  const [filterSubject, setFilterSubject] = useState('')
  const [history, setHistory] = useState<TimerSession[]>([])
  const [losProfile, setLosProfile] = useState<LosProfile | null>(null)

  const [nowTick, setNowTick] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const autoSettledIdRef = useRef<number | null>(null)

  const refreshAll = useCallback(async () => {
    try {
      const [activeRes, statsRes, monthRes, listRes, losRes] = await Promise.all([
        api.getActiveTimer(),
        api.getTimerStats('week', filterSubject || undefined),
        api.getTimerMonthStats(month, filterSubject || undefined),
        api.listTimerSessions(30, filterSubject || undefined),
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

  // 每秒驱动本地时钟
  useEffect(() => {
    if (!active || active.status !== 'ongoing') return
    const t = setInterval(() => setNowTick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active])

  // 计算实时已专注秒数 & 剩余秒数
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
    return { elapsed, remaining: null, progress: 0 }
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

  // 番茄钟/倒计时到点自动结算（按 session.id 防重复触发死循环）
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
        const safeMin = Math.min(719, Math.max(1, countdownMin))
        const target = new Date(api.getSyncedNow().getTime() + safeMin * 60_000 - 5_000)
        payload.target_end_at = target.toISOString()
      }

      const res = await api.startTimer(payload)
      setActive(res.session)
      setNowTick(Date.now())
      onToast(`开始专注（${subject}）`, 'success')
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
      const checkinTip = res.checkin ? ` · 已打卡连签 ${res.checkin.streak} 天！` : ''
      onToast(`专注完成（${formatDurationHuman(res.session.duration_sec || 0)}）${checkinTip}`, 'success')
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
      onToast('已放弃本次专注', 'info')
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
      onToast('LOS 学情画像已按事件流重放刷新', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '重建失败', 'error')
    }
  }

  const displayTime = active
    ? formatClock(timing.remaining !== null ? timing.remaining : timing.elapsed)
    : mode === 'pomodoro'
      ? formatClock(pomodoroMin * 60)
      : mode === 'countdown'
        ? formatClock(countdownMin * 60)
        : '00:00'

  return (
    <div className="page-scroll">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <TimerIcon size={22} color="var(--accent)" />
            专注时钟与学情总览
          </h1>
          <p className="page-desc">番茄工作法 / 自由专注 / 倒计时 · 9 科标准统计 · 本地 SQLite 实时持久化</p>
        </div>
        <button className="btn" onClick={() => void refreshAll()}>
          <RefreshCw size={14} /> 刷新数据
        </button>
      </div>

      {/* 统计四卡片 */}
      <div className="grid-4" style={{ marginBottom: 18 }}>
        <div className="card">
          <div className="muted">今日有效专注</div>
          <div className="stat-value" style={{ marginTop: 6, color: 'var(--accent)' }}>
            {formatDurationHuman(stats?.today_duration_sec ?? 0)}
          </div>
          <div className="muted" style={{ marginTop: 4 }}>本周累计 {formatDurationHuman(stats?.week_duration_sec ?? 0)}</div>
        </div>
        <div className="card">
          <div className="muted">连续学习打卡</div>
          <div className="stat-value row" style={{ marginTop: 6, color: 'var(--gold)' }}>
            <Flame size={24} /> {stats?.streak ?? 0} 天
          </div>
          <div className="muted" style={{ marginTop: 4 }}>历史累计打卡 {stats?.total_checkin_days ?? 0} 天</div>
        </div>
        <div className="card">
          <div className="muted">本周完成次数</div>
          <div className="stat-value" style={{ marginTop: 6 }}>
            {stats?.session_count ?? 0} 次
          </div>
          <div className="muted" style={{ marginTop: 4 }}>有效（≥1 分钟）{stats?.valid_session_count ?? 0} 次</div>
        </div>
        <div className="card">
          <div className="between">
            <span className="muted">月度统计</span>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              style={{
                background: 'var(--bg-input)',
                border: '1px solid var(--border)',
                color: 'var(--text-primary)',
                borderRadius: 6,
                padding: '2px 6px',
                fontSize: 12,
              }}
            />
          </div>
          <div className="stat-value" style={{ marginTop: 6, color: 'var(--success)' }}>
            {formatDurationHuman(monthStats?.month_duration_sec ?? 0)}
          </div>
          <div className="muted" style={{ marginTop: 4 }}>
            本月打卡 {monthStats?.month_checkin_days ?? 0} 天 · {monthStats?.session_count ?? 0} 次
          </div>
        </div>
      </div>

      {/* 主计时器 + 历史记录 */}
      <div className="grid-2" style={{ alignItems: 'start', marginBottom: 18 }}>
        <div className="card col" style={{ alignItems: 'center', padding: '26px 24px' }}>
          {!active && (
            <div className="tabs">
              {(['pomodoro', 'focus', 'countdown'] as TimerMode[]).map((m) => (
                <button key={m} className={`tab ${mode === m ? 'active' : ''}`} onClick={() => setMode(m)}>
                  {m === 'pomodoro' ? '番茄专注' : m === 'focus' ? '自由正向' : '倒计时'}
                </button>
              ))}
            </div>
          )}

          {active && (
            <div className="row">
              <span className="badge">{active.subject_tag || '未分类'}</span>
              <span className="badge badge-gold">
                {active.mode === 'pomodoro' ? '番茄钟' : active.mode === 'focus' ? '自由专注' : '倒计时'}
              </span>
              <span className={`badge ${active.status === 'paused' ? 'badge-warning' : 'badge-success'}`}>
                {active.status === 'paused' ? '已暂停' : '进行中'}
              </span>
            </div>
          )}

          {/* 大时钟表盘 */}
          <div
            style={{
              fontSize: 64,
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              letterSpacing: 2,
              margin: '12px 0 4px',
              background: 'linear-gradient(120deg, var(--text-primary), var(--gold))',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            {displayTime}
          </div>

          {active && timing.remaining !== null && (
            <div
              style={{
                width: '100%',
                maxWidth: 340,
                height: 6,
                background: 'var(--bg-input)',
                borderRadius: 999,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${Math.round(timing.progress * 100)}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, var(--accent), var(--gold))',
                  transition: 'width 0.4s ease',
                }}
              />
            </div>
          )}

          {!active ? (
            <>
              {mode === 'pomodoro' && (
                <div className="col" style={{ width: '100%', maxWidth: 380 }}>
                  <div className="between">
                    <span className="muted">番茄时长</span>
                    <strong>{pomodoroMin} 分钟</strong>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={120}
                    step={5}
                    value={pomodoroMin}
                    onChange={(e) => setPomodoroMin(Number(e.target.value))}
                  />
                </div>
              )}

              {mode === 'countdown' && (
                <div className="col" style={{ width: '100%', maxWidth: 380 }}>
                  <div className="between">
                    <span className="muted">倒计时时长（上限 12 小时）</span>
                    <strong>{countdownMin} 分钟</strong>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={360}
                    step={5}
                    value={countdownMin}
                    onChange={(e) => setCountdownMin(Number(e.target.value))}
                  />
                </div>
              )}

              <div style={{ width: '100%', marginTop: 6 }}>
                <div className="muted" style={{ marginBottom: 8 }}>选择专注科目（全站 9 科字典）</div>
                <div className="chips">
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
                disabled={busy}
                onClick={() => void handleStart()}
                style={{ width: '100%', maxWidth: 280, padding: '11px 20px', fontSize: 15, marginTop: 10 }}
              >
                <Play size={16} /> 开始专注
              </button>
            </>
          ) : (
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" disabled={busy} onClick={() => void handlePauseResume()}>
                {active.status === 'ongoing' ? <Pause size={15} /> : <Play size={15} />}
                {active.status === 'ongoing' ? '暂停' : '继续'}
              </button>
              <button className="btn btn-primary" disabled={busy} onClick={() => void handleComplete()}>
                <CheckCircle2 size={15} /> 完成结算
              </button>
              <button className="btn btn-danger" disabled={busy} onClick={() => void handleAbort()}>
                <Square size={14} /> 放弃
              </button>
            </div>
          )}
        </div>

        {/* 专注历史 */}
        <div className="card">
          <div className="card-title">
            <span>最近专注记录</span>
            <select
              className="select"
              style={{ width: 130, padding: '5px 8px', fontSize: 12 }}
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
            <div className="empty-state">暂无专注记录，开始你的第一轮番茄钟吧</div>
          ) : (
            <div className="col" style={{ gap: 8, maxHeight: 370, overflowY: 'auto' }}>
              {history.map((item) => (
                <div
                  key={item.id}
                  className="between"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div>
                    <div className="row" style={{ gap: 8 }}>
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 99,
                          background: SUBJECT_COLORS[item.subject_tag || '未分类'] || '#7c6ff7',
                        }}
                      />
                      <strong>{item.subject_tag || '未分类'}</strong>
                      <span className={`badge ${item.status === 'completed' ? 'badge-success' : 'badge-warning'}`}>
                        {item.status === 'completed' ? '已完成' : '已放弃'}
                      </span>
                    </div>
                    <div className="muted" style={{ marginTop: 3 }}>
                      {new Date(item.start_at).toLocaleString()} · 中断 {item.interrupt_count} 次
                    </div>
                  </div>
                  <strong style={{ color: 'var(--gold)' }}>{formatDurationHuman(item.duration_sec || 0)}</strong>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* V0.3 LOS 学情画像投影 */}
      <div className="card">
        <div className="card-title">
          <span>Learning OS 学情画像投影（V0.3）</span>
          <button className="btn btn-sm" onClick={() => void handleRebuildLos()}>
            <RefreshCw size={13} /> 重放事件重建
          </button>
        </div>
        <div className="grid-4">
          {[
            { label: '专注维度', data: losProfile?.focus_summary },
            { label: '薄弱维度', data: losProfile?.weakness_summary },
            { label: '情绪维度', data: losProfile?.emotion_summary },
            { label: '复习维度', data: losProfile?.review_summary },
          ].map((dim) => (
            <div
              key={dim.label}
              style={{
                padding: 12,
                borderRadius: 12,
                background: 'var(--bg-input)',
                border: '1px solid var(--border)',
              }}
            >
              <div className="between" style={{ marginBottom: 6 }}>
                <strong>{dim.label}</strong>
                <span className="badge">
                  {String((dim.data as Record<string, unknown> | undefined)?.status || 'unknown')}
                </span>
              </div>
              <pre
                style={{
                  margin: 0,
                  fontSize: 11.5,
                  color: 'var(--text-secondary)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {JSON.stringify(dim.data ?? { status: 'unknown' }, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
