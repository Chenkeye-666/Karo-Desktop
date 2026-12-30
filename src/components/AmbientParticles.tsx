import { useEffect, useRef } from 'react'
import type { AmbientParticlePreset } from '../constants/focusScenes'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
  phase: number
  phaseSpeed: number
  rot: number
  rotSpeed: number
  tint: string
}

function createParticles(preset: AmbientParticlePreset, w: number, h: number): Particle[] {
  const list: Particle[] = []
  if (preset === 'none') return list

  if (preset === 'snow') {
    for (let i = 0; i < 40; i++) {
      const d = 0.35 + Math.random() * 0.65
      list.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.35) * 0.22 * d,
        vy: (0.22 + Math.random() * 0.42) * d,
        size: (1.6 + Math.random() * 3.2) * d,
        alpha: (0.2 + Math.random() * 0.44) * d,
        phase: Math.random() * Math.PI * 2,
        phaseSpeed: 0.004 + Math.random() * 0.008,
        rot: 0,
        rotSpeed: 0,
        tint: '255,255,255',
      })
    }
  } else if (preset === 'sakura') {
    const tints = ['255,218,232', '255,198,220', '255,236,244']
    for (let i = 0; i < 18; i++) {
      const d = 0.5 + Math.random() * 0.5
      list.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (0.28 + Math.random() * 0.3) * d,
        vy: (0.24 + Math.random() * 0.32) * d,
        size: (4.2 + Math.random() * 4.2) * d,
        alpha: (0.38 + Math.random() * 0.35) * d,
        phase: Math.random() * Math.PI * 2,
        phaseSpeed: 0.008 + Math.random() * 0.01,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.018,
        tint: tints[i % tints.length],
      })
    }
  } else if (preset === 'rain') {
    for (let i = 0; i < 38; i++) {
      const d = 0.4 + Math.random() * 0.6
      list.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: -0.75 * d,
        vy: (4.8 + Math.random() * 4.2) * d,
        size: (12 + Math.random() * 18) * d,
        alpha: (0.09 + Math.random() * 0.14) * d,
        phase: 0,
        phaseSpeed: 0.01,
        rot: 0,
        rotSpeed: 0,
        tint: '220,236,252',
      })
    }
  } else if (preset === 'dawnsilk') {
    const tints = ['255,240,243', '240,155,176', '158,136,192']
    for (let i = 0; i < 22; i++) {
      list.push({
        x: Math.random() * w,
        y: Math.random() * h * 0.8,
        vx: (Math.random() - 0.35) * 0.06,
        vy: -(0.02 + Math.random() * 0.045),
        size: 0.9 + Math.random() * 1.9,
        alpha: 0.16 + Math.random() * 0.36,
        phase: Math.random() * Math.PI * 2,
        phaseSpeed: 0.005 + Math.random() * 0.008,
        rot: 0,
        rotSpeed: 0,
        tint: tints[i % tints.length],
      })
    }
  } else {
    const tints =
      preset === 'sunmotes'
        ? ['255,246,214', '255,252,235', '255,234,182']
        : ['255,244,214', '230,240,255', '255,224,178']
    for (let i = 0; i < 32; i++) {
      const upper = preset === 'stars' && i < 20
      list.push({
        x: Math.random() * w,
        y: upper ? Math.random() * h * 0.56 : Math.random() * h,
        vx: upper ? 0 : (Math.random() - 0.45) * 0.15,
        vy: upper ? 0 : -(0.05 + Math.random() * 0.14),
        size: upper ? 1.1 + Math.random() * 1.9 : 1.5 + Math.random() * 2.8,
        alpha: 0.18 + Math.random() * 0.42,
        phase: Math.random() * Math.PI * 2,
        phaseSpeed: 0.01 + Math.random() * 0.018,
        rot: 0,
        rotSpeed: 0,
        tint: tints[i % tints.length],
      })
    }
  }
  return list
}

export function AmbientParticles({ preset, active }: { preset: AmbientParticlePreset; active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!active || preset === 'none') return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let rafId = 0
    let w = canvas.clientWidth || window.innerWidth
    let h = canvas.clientHeight || window.innerHeight
    let particles: Particle[] = []

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = canvas.clientWidth || window.innerWidth
      h = canvas.clientHeight || window.innerHeight
      canvas.width = Math.max(1, Math.floor(w * dpr))
      canvas.height = Math.max(1, Math.floor(h * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      particles = createParticles(preset, w, h)
    }

    resize()
    window.addEventListener('resize', resize)
    let lastTs = performance.now()
    let silkClock = 0
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const drawDawnSilkRibbons = (t: number) => {
      const ribbons = [
        { yFrac: 0.56, amp: h * 0.05, freq: 1.55, speed: 0.28, phase: 0.3, width: 32, color: 'rgba(123, 109, 158, 0.16)' },
        { yFrac: 0.62, amp: h * 0.044, freq: 1.95, speed: -0.22, phase: 1.8, width: 16, color: 'rgba(240, 155, 176, 0.24)' },
        { yFrac: 0.60, amp: h * 0.04, freq: 2.15, speed: 0.32, phase: 0.9, width: 2.0, color: 'rgba(255, 240, 243, 0.36)' },
      ]
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      for (const rb of ribbons) {
        const grad = ctx.createLinearGradient(0, 0, w, 0)
        grad.addColorStop(0, 'rgba(240, 155, 176, 0)')
        grad.addColorStop(0.22, rb.color)
        grad.addColorStop(0.55, rb.color)
        grad.addColorStop(0.84, rb.color)
        grad.addColorStop(1, 'rgba(240, 155, 176, 0)')
        ctx.strokeStyle = grad
        ctx.lineWidth = rb.width
        ctx.lineCap = 'round'
        ctx.beginPath()
        const steps = 44
        for (let i = 0; i <= steps; i++) {
          const u = i / steps
          const px = u * w
          const py =
            h * rb.yFrac +
            Math.sin(u * Math.PI * rb.freq + t * rb.speed + rb.phase) * rb.amp +
            Math.cos(u * Math.PI * (rb.freq * 1.4) - t * rb.speed * 0.6) * (rb.amp * 0.36)
          if (i === 0) ctx.moveTo(px, py)
          else ctx.lineTo(px, py)
        }
        ctx.stroke()
      }
      ctx.restore()
    }

    const frame = (ts: number) => {
      rafId = requestAnimationFrame(frame)
      if (document.hidden) {
        lastTs = ts
        return
      }
      const dt = Math.min(2.2, Math.max(0.4, (ts - lastTs) / 16.67))
      lastTs = ts
      ctx.clearRect(0, 0, w, h)

      if (preset === 'dawnsilk') {
        if (!reducedMotion) silkClock += 0.0046 * dt
        drawDawnSilkRibbons(silkClock)
      }

      for (const p of particles) {
        p.phase += p.phaseSpeed * dt
        p.rot += p.rotSpeed * dt

        if (preset === 'snow') {
          p.x += (p.vx + Math.sin(p.phase) * 0.24) * dt
          p.y += p.vy * dt
          if (p.y > h + 12) { p.y = -10; p.x = Math.random() * w }
          if (p.x > w + 12) p.x = -10
          if (p.x < -12) p.x = w + 10
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 1.6)
          g.addColorStop(0, `rgba(${p.tint},${p.alpha})`)
          g.addColorStop(1, `rgba(${p.tint},0)`)
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.arc(p.x, p.y, p.size * 1.6, 0, Math.PI * 2)
          ctx.fill()
        } else if (preset === 'sakura') {
          p.x += (p.vx + Math.sin(p.phase) * 0.35) * dt
          p.y += (p.vy + Math.cos(p.phase * 0.7) * 0.12) * dt
          if (p.y > h + 20 || p.x > w + 20) {
            p.x = Math.random() < 0.65 ? Math.random() * w * 0.85 : -14
            p.y = p.x === -14 ? Math.random() * h * 0.55 : -14
          }
          ctx.save()
          ctx.translate(p.x, p.y)
          ctx.rotate(p.rot)
          ctx.scale(1, 0.55 + Math.abs(Math.sin(p.phase)) * 0.45)
          ctx.fillStyle = `rgba(${p.tint},${p.alpha})`
          ctx.beginPath()
          ctx.ellipse(0, 0, p.size, p.size * 0.56, 0, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
        } else if (preset === 'rain') {
          p.x += p.vx * dt
          p.y += p.vy * dt
          if (p.y > h * 0.85 + 24) { p.y = -24; p.x = Math.random() * (w + 80) }
          ctx.strokeStyle = `rgba(${p.tint},${p.alpha})`
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(p.x, p.y)
          ctx.lineTo(p.x + p.vx * 1.6, p.y + p.size)
          ctx.stroke()
        } else {
          p.x += (p.vx + Math.sin(p.phase) * 0.08) * dt
          p.y += p.vy * dt
          if (p.y < -12) { p.y = h + 10; p.x = Math.random() * w }
          if (p.x > w + 12) p.x = -10
          if (p.x < -12) p.x = w + 10
          const a = p.alpha * (0.45 + 0.55 * Math.sin(p.phase))
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 2.2)
          g.addColorStop(0, `rgba(${p.tint},${a})`)
          g.addColorStop(0.5, `rgba(${p.tint},${a * 0.4})`)
          g.addColorStop(1, `rgba(${p.tint},0)`)
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.arc(p.x, p.y, p.size * 2.2, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    rafId = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
    }
  }, [preset, active])

  if (!active || preset === 'none') return null
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    />
  )
}
