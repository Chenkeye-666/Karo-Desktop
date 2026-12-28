import { useEffect, useState } from 'react'

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export function SnipOverlayWindow() {
  const [shotUrl, setShotUrl] = useState<string | null>(null)
  const [startPt, setStartPt] = useState<{ x: number; y: number } | null>(null)
  const [curPt, setCurPt] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const bridge = window.karoDesktop
    if (!bridge) return
    void bridge.getSnipScreenshot().then((res) => {
      if (res?.dataUrl) setShotUrl(res.dataUrl)
    })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void bridge.cancelSnip()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const selection: Rect | null =
    startPt && curPt
      ? {
          x: Math.min(startPt.x, curPt.x),
          y: Math.min(startPt.y, curPt.y),
          width: Math.abs(curPt.x - startPt.x),
          height: Math.abs(curPt.y - startPt.y),
        }
      : null

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button === 2) {
      void window.karoDesktop?.cancelSnip()
      return
    }
    if (e.button !== 0) return
    setStartPt({ x: e.clientX, y: e.clientY })
    setCurPt({ x: e.clientX, y: e.clientY })
  }

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!startPt) return
    setCurPt({ x: e.clientX, y: e.clientY })
  }

  const handleMouseUp = () => {
    if (!selection) {
      setStartPt(null)
      setCurPt(null)
      return
    }
    if (selection.width < 12 || selection.height < 12) {
      setStartPt(null)
      setCurPt(null)
      return
    }
    void window.karoDesktop?.confirmSnipRect(selection)
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        cursor: 'crosshair',
        userSelect: 'none',
        overflow: 'hidden',
        background: '#000',
      }}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onContextMenu={(e) => {
        e.preventDefault()
        void window.karoDesktop?.cancelSnip()
      }}
    >
      {shotUrl && (
        <img
          src={shotUrl}
          alt=""
          draggable={false}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'fill',
            pointerEvents: 'none',
          }}
        />
      )}

      {/* 暗色蒙层（框选区域外压暗） */}
      {!selection ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(10, 12, 18, 0.36)',
            pointerEvents: 'none',
          }}
        />
      ) : (
        <div
          style={{
            position: 'absolute',
            left: selection.x,
            top: selection.y,
            width: selection.width,
            height: selection.height,
            border: '2px solid #e6b873',
            boxShadow: '0 0 0 9999px rgba(10, 12, 18, 0.48)',
            pointerEvents: 'none',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: selection.y > 32 ? -28 : 6,
              padding: '3px 8px',
              borderRadius: 6,
              background: 'rgba(15, 19, 28, 0.86)',
              color: '#f5efe4',
              fontSize: 12,
              fontFamily: 'monospace',
              whiteSpace: 'nowrap',
            }}
          >
            {Math.round(selection.width)} × {Math.round(selection.height)} · 松开即识题
          </div>
        </div>
      )}

      {/* 顶部操作提示胶囊 */}
      <div
        style={{
          position: 'fixed',
          top: 18,
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '7px 16px',
          borderRadius: 999,
          background: 'rgba(15, 19, 28, 0.82)',
          border: '1px solid rgba(230, 184, 115, 0.4)',
          color: '#f5efe4',
          fontSize: 13,
          pointerEvents: 'none',
          backdropFilter: 'blur(8px)',
        }}
      >
        星页截屏识题 · 拖动框选题目或报错区域（右键或 ESC 取消）
      </div>
    </div>
  )
}
