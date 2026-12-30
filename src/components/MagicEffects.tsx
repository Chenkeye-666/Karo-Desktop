import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { animate } from 'motion/react'
import { prefersReducedMotion } from '../constants/motion'

// ==================== 0. MagicCard（鼠标跟随光晕展示卡 · Magic UI） ====================

interface MagicCardProps {
  children: ReactNode
  className?: string
  style?: React.CSSProperties
  spotlightColor?: string
}

export function MagicCard({
  children,
  className = '',
  style,
  spotlightColor,
}: MagicCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null)

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const el = cardRef.current
    if (!el || prefersReducedMotion()) return
    const rect = el.getBoundingClientRect()
    el.style.setProperty('--mx', `${e.clientX - rect.left}px`)
    el.style.setProperty('--my', `${e.clientY - rect.top}px`)
  }, [])

  return (
    <div
      ref={cardRef}
      onPointerMove={handlePointerMove}
      className={`magic-card ${className}`.trim()}
      style={
        spotlightColor
          ? ({ '--magic-spot': spotlightColor, ...style } as React.CSSProperties)
          : style
      }
    >
      <span aria-hidden="true" className="magic-card-glow" />
      <div className="magic-card-inner">{children}</div>
    </div>
  )
}

// ==================== 1. NumberTicker（滚动数字表） ====================

interface NumberTickerProps {
  value: number
  format?: (val: number) => string
  duration?: number
  className?: string
  style?: React.CSSProperties
}

export function NumberTicker({
  value,
  format = (n) => String(Math.round(n)),
  duration = 0.65,
  className,
  style,
}: NumberTickerProps) {
  const safeTarget = Number.isFinite(value) ? value : 0
  const [display, setDisplay] = useState<number>(safeTarget)
  const prevRef = useRef<number>(safeTarget)

  useEffect(() => {
    const from = prevRef.current
    const to = safeTarget
    prevRef.current = to

    if (from === to || prefersReducedMotion()) {
      setDisplay(to)
      return
    }

    const controls = animate(from, to, {
      duration,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => {
        setDisplay(latest)
      },
      onComplete: () => {
        setDisplay(to)
      },
    })
    return () => controls.stop()
  }, [safeTarget, duration])

  return (
    <span className={className} style={{ fontVariantNumeric: 'tabular-nums', ...style }}>
      {format(display)}
    </span>
  )
}

// ==================== 2. BorderBeam（流光边框束） ====================

interface BorderBeamProps {
  active?: boolean
  durationSec?: number
  borderRadius?: number | string
  className?: string
}

export function BorderBeam({
  active = true,
  durationSec = 7.5,
  borderRadius = 20,
  className = '',
}: BorderBeamProps) {
  return (
    <span
      aria-hidden="true"
      className={`magic-border-beam ${active ? 'is-active' : ''} ${className}`.trim()}
      style={
        {
          '--beam-duration': `${durationSec}s`,
          borderRadius: typeof borderRadius === 'number' ? `${borderRadius}px` : borderRadius,
        } as React.CSSProperties
      }
    />
  )
}

// ==================== 3. CelebrationBurst（主题色星屑礼花） ====================

export interface CelebrationOptions {
  /** Normalized viewport x (0..1), defaults to 0.5 */
  x?: number
  /** Normalized viewport y (0..1), defaults to 0.44 */
  y?: number
  /** Particle count, defaults to 44 */
  count?: number
}

interface BurstParticle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  color: string
  alpha: number
  rotation: number
  vRot: number
  shape: 'rect' | 'diamond' | 'circle'
  life: number
  maxLife: number
}

const CELEBRATION_EVENT = 'xingye:celebration-burst'

export function triggerCelebration(options?: CelebrationOptions) {
  if (typeof window === 'undefined' || prefersReducedMotion()) return
  window.dispatchEvent(new CustomEvent<CelebrationOptions>(CELEBRATION_EVENT, { detail: options || {} }))
}

function readThemePalette(): string[] {
  if (typeof window === 'undefined') {
    return ['#daa364', '#6ac2b2', '#f4d69e', '#ffffff']
  }
  const styles = getComputedStyle(document.documentElement)
  const pick = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback
  return [
    pick('--accent', '#daa364'),
    pick('--teal', '#6ac2b2'),
    pick('--gold', '#f4d69e'),
    pick('--indigo', '#9ea8e8'),
    '#fff6e4',
  ]
}

export function CelebrationOverlay() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const particlesRef = useRef<BurstParticle[]>([])
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    const startLoop = () => {
      if (rafRef.current !== null) return
      const canvas = canvasRef.current
      if (!canvas) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const resize = () => {
        canvas.width = Math.floor(window.innerWidth * dpr)
        canvas.height = Math.floor(window.innerHeight * dpr)
        canvas.style.width = `${window.innerWidth}px`
        canvas.style.height = `${window.innerHeight}px`
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      }
      resize()

      let lastTime = performance.now()
      const tick = (now: number) => {
        const dt = Math.min(0.05, (now - lastTime) / 1000)
        lastTime = now

        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)

        const list = particlesRef.current
        const alive: BurstParticle[] = []
        for (const p of list) {
          p.life += dt
          if (p.life >= p.maxLife) continue
          p.vy += 420 * dt
          p.vx *= 1 - 1.35 * dt
          p.vy *= 1 - 0.55 * dt
          p.x += p.vx * dt
          p.y += p.vy * dt
          p.rotation += p.vRot * dt

          const progress = p.life / p.maxLife
          const fade = progress > 0.65 ? Math.max(0, 1 - (progress - 0.65) / 0.35) : 1
          ctx.save()
          ctx.globalAlpha = p.alpha * fade
          ctx.translate(p.x, p.y)
          ctx.rotate(p.rotation)
          ctx.fillStyle = p.color

          if (p.shape === 'circle') {
            ctx.beginPath()
            ctx.arc(0, 0, p.size * 0.48, 0, Math.PI * 2)
            ctx.fill()
          } else if (p.shape === 'diamond') {
            const s = p.size * 0.62
            ctx.beginPath()
            ctx.moveTo(0, -s)
            ctx.lineTo(s * 0.65, 0)
            ctx.lineTo(0, s)
            ctx.lineTo(-s * 0.65, 0)
            ctx.closePath()
            ctx.fill()
          } else {
            const tumble = Math.cos(p.life * 10 + p.rotation)
            ctx.fillRect(-p.size * 0.5, -p.size * 0.28 * Math.abs(tumble), p.size, Math.max(2, p.size * 0.56 * Math.abs(tumble)))
          }
          ctx.restore()
          alive.push(p)
        }

        particlesRef.current = alive
        if (alive.length > 0) {
          rafRef.current = requestAnimationFrame(tick)
        } else {
          ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)
          rafRef.current = null
        }
      }

      rafRef.current = requestAnimationFrame(tick)
    }

    const onBurst = (e: Event) => {
      if (prefersReducedMotion()) return
      const detail = (e as CustomEvent<CelebrationOptions>).detail || {}
      const originX = (detail.x ?? 0.5) * window.innerWidth
      const originY = (detail.y ?? 0.44) * window.innerHeight
      const count = Math.min(72, Math.max(16, detail.count ?? 44))
      const palette = readThemePalette()
      const shapes: BurstParticle['shape'][] = ['rect', 'diamond', 'circle']

      for (let i = 0; i < count; i++) {
        const spreadAngle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.15
        const speed = 180 + Math.random() * 340
        particlesRef.current.push({
          x: originX + (Math.random() - 0.5) * 28,
          y: originY + (Math.random() - 0.5) * 16,
          vx: Math.cos(spreadAngle) * speed,
          vy: Math.sin(spreadAngle) * speed - 60,
          size: 5 + Math.random() * 5.5,
          color: palette[i % palette.length],
          alpha: 0.92,
          rotation: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 9,
          shape: shapes[i % shapes.length],
          life: 0,
          maxLife: 1.0 + Math.random() * 0.55,
        })
      }
      startLoop()
    }

    window.addEventListener(CELEBRATION_EVENT, onBurst)
    return () => {
      window.removeEventListener(CELEBRATION_EVENT, onBurst)
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 9998,
      }}
    />
  )
}
