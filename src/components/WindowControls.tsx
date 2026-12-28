import { useEffect, useState } from 'react'

interface WindowControlsProps {
  isDarkSurface: boolean
}

export function WindowControls({ isDarkSurface }: WindowControlsProps) {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    const bridge = window.karoDesktop
    if (!bridge) return
    void bridge.windowControl('isMaximized').then((val) => setMaximized(Boolean(val))).catch(() => undefined)
    return bridge.onWindowMaximizedChanged((val) => setMaximized(Boolean(val)))
  }, [])

  if (!window.karoDesktop) return null

  return (
    <div
      className={`window-controls ${isDarkSurface ? 'surface-dark' : 'surface-light'}`}
      aria-label="窗口控制"
    >
      <button
        type="button"
        className="window-ctrl-btn"
        title="最小化"
        aria-label="最小化"
        onClick={() => void window.karoDesktop?.windowControl('minimize')}
      >
        <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
          <path d="M1.5 5.5H9.5" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        className="window-ctrl-btn"
        title={maximized ? '向下还原' : '最大化'}
        aria-label={maximized ? '向下还原' : '最大化'}
        onClick={() => void window.karoDesktop?.windowControl('toggleMaximize')}
      >
        {maximized ? (
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
            <rect x="1.75" y="3.25" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.1" />
            <path d="M3.5 3.25V2.25C3.5 1.84 3.84 1.5 4.25 1.5H8.5C9.05 1.5 9.5 1.95 9.5 2.5V6.75C9.5 7.16 9.16 7.5 8.75 7.5H7.75" stroke="currentColor" strokeWidth="1.1" />
          </svg>
        ) : (
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
            <rect x="1.75" y="1.75" width="7.5" height="7.5" rx="1.2" stroke="currentColor" strokeWidth="1.1" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="window-ctrl-btn window-ctrl-close"
        title="关闭"
        aria-label="关闭"
        onClick={() => void window.karoDesktop?.windowControl('close')}
      >
        <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
          <path d="M2 2L9 9M9 2L2 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}
