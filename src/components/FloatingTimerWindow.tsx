import { useEffect, useState } from 'react'
import { CheckCircle2, Maximize2, Pause, Play, X } from 'lucide-react'
import type { SyncedTimerState } from '../../electron/preload'

export function FloatingTimerWindow() {
  const [state, setState] = useState<SyncedTimerState>({
    active: false,
    status: 'idle',
    mode: 'pomodoro',
    subject: '数学',
    displayTime: '25:00',
    subtitle: '就绪',
    progress: 0,
  })

  useEffect(() => {
    const unsub = window.karoDesktop?.onTimerStateSync((next) => {
      setState(next)
    })
    return () => unsub?.()
  }, [])

  const modeLabel =
    state.mode === 'pomodoro' ? '番茄专注' : state.mode === 'countdown' ? '硬截止倒计时' : '自由专注'

  return (
    <div className="floating-shell">
      <div className="floating-top">
        <div className="row" style={{ gap: 6, minWidth: 0 }}>
          <span className={`floating-dot ${state.status === 'ongoing' ? 'live' : ''}`} />
          <span className="floating-tag">{state.subject || '未分类'}</span>
          <span className="floating-mode">{modeLabel}</span>
        </div>
        <div className="row floating-nodrag" style={{ gap: 4 }}>
          <button
            className="floating-icon-btn"
            title="回到主窗口"
            onClick={() => window.karoDesktop?.sendTimerCommand({ action: 'focusMain' })}
          >
            <Maximize2 size={12} />
          </button>
          <button
            className="floating-icon-btn"
            title="隐藏悬浮窗"
            onClick={() => void window.karoDesktop?.toggleFloatingTimer(false)}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="floating-body">
        <div>
          <div className="floating-digits">{state.displayTime}</div>
          <div className="floating-sub">{state.subtitle}</div>
        </div>
        <div className="row floating-nodrag" style={{ gap: 6 }}>
          <button
            className="floating-ctrl-btn primary"
            title={state.status === 'ongoing' ? '暂停' : '开始 / 继续'}
            onClick={() => window.karoDesktop?.sendTimerCommand({ action: 'toggle' })}
          >
            {state.status === 'ongoing' ? <Pause size={14} /> : <Play size={14} fill="currentColor" />}
          </button>
          {state.active && (
            <button
              className="floating-ctrl-btn"
              title="完成并打卡"
              onClick={() => window.karoDesktop?.sendTimerCommand({ action: 'complete' })}
            >
              <CheckCircle2 size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="floating-progress">
        <div className="floating-progress-fill" style={{ width: `${Math.round((state.progress || 0) * 100)}%` }} />
      </div>
    </div>
  )
}
