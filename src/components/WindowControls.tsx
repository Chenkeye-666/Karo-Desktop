import { useEffect, useState } from 'react'
import { Copy, Minus, Square, X } from 'lucide-react'

interface WindowControlsProps {
  isDarkSurface: boolean
  isWallpaperSurface?: boolean
}

export function WindowControls({ isDarkSurface, isWallpaperSurface = false }: WindowControlsProps) {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    const bridge = window.karoDesktop
    if (!bridge) return
    void bridge.windowControl('isMaximized').then((val) => setMaximized(Boolean(val))).catch(() => undefined)
    return bridge.onWindowMaximizedChanged((val) => setMaximized(Boolean(val)))
  }, [])

  if (!window.karoDesktop) return null

  const surfaceClass = isWallpaperSurface
    ? 'surface-wallpaper'
    : isDarkSurface
      ? 'surface-dark'
      : 'surface-light'

  return (
    <div className={`window-controls ${surfaceClass}`} aria-label="窗口控制">
      <button
        type="button"
        className="window-ctrl-btn"
        title="最小化"
        aria-label="最小化"
        onClick={() => void window.karoDesktop?.windowControl('minimize')}
      >
        <Minus size={14} strokeWidth={2} />
      </button>
      <button
        type="button"
        className="window-ctrl-btn"
        title={maximized ? '向下还原' : '最大化'}
        aria-label={maximized ? '向下还原' : '最大化'}
        onClick={() => void window.karoDesktop?.windowControl('toggleMaximize')}
      >
        {maximized ? <Copy size={12} strokeWidth={2} /> : <Square size={12} strokeWidth={2} />}
      </button>
      <button
        type="button"
        className="window-ctrl-btn window-ctrl-close"
        title="关闭"
        aria-label="关闭"
        onClick={() => void window.karoDesktop?.windowControl('close')}
      >
        <X size={15} strokeWidth={2} />
      </button>
    </div>
  )
}
