import { useEffect, useMemo, useRef, useState } from 'react'
import type { CompanionMediaSlots } from '../../electron/media'
import type { AmbientParticlePreset } from '../constants/focusScenes'
import {
  type CompanionMotionState,
  resolveCompanionMotion,
} from '../utils/companionMotion'
import { applyWhiteBgMatte, type MatteScratch } from '../utils/whiteBgMatte'
import { AmbientParticles } from './AmbientParticles'

export interface CompanionSceneBackdrop {
  url: string
  kind: 'image' | 'video'
  particles: AmbientParticlePreset
  showParticles: boolean
  blurPx: number
}

interface CompanionMediaStageProps {
  posterUrl: string
  alt: string
  slots?: CompanionMediaSlots
  rates?: Partial<Record<CompanionMotionState, number>>
  motionState: CompanionMotionState
  active: boolean
  replayToken?: number
  whiteBgKeying?: boolean
  backdrop?: CompanionSceneBackdrop | null
  onOneShotComplete?: () => void
}

const MAX_KEY_WIDTH = 480

/**
 * Muse 风格 L2 多状态双缓冲无缝切镜立绘舞台（支持纯白底实时智能抠图 + 自由换背景）：
 * - 普通模式：底层静态封面 + A/B 双 <video> 320ms 交叉淡入切换，切页自动 pause 省电
 * - 白底抠图模式：保留隐藏的 A/B 双缓冲视频源，通过离屏 Canvas 做边缘漫水抠白底（保护人物内部白色毛衣/帽子），
 *   实时叠加在任意可切换书房背景与微粒层之上！
 */
export function CompanionMediaStage({
  posterUrl,
  alt,
  slots,
  rates,
  motionState,
  active,
  replayToken = 0,
  whiteBgKeying = false,
  backdrop = null,
  onOneShotComplete,
}: CompanionMediaStageProps) {
  const resolved = useMemo(
    () => resolveCompanionMotion(slots, motionState, rates),
    [slots, motionState, rates]
  )

  const video0Ref = useRef<HTMLVideoElement | null>(null)
  const video1Ref = useRef<HTMLVideoElement | null>(null)
  const gifRef = useRef<HTMLImageElement | null>(null)
  const posterRef = useRef<HTMLImageElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const scratchRef = useRef<MatteScratch | undefined>(undefined)

  const activeSlotRef = useRef<0 | 1 | null>(null)
  const activeUrlRef = useRef<string | null>(null)
  const loadSeqRef = useRef(0)
  const pauseOldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onOneShotRef = useRef(onOneShotComplete)
  onOneShotRef.current = onOneShotComplete

  const [visibleSlot, setVisibleSlot] = useState<0 | 1 | null>(null)
  const [posterTick, setPosterTick] = useState(0)
  const [pageVisible, setPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden
  )

  const shouldPlay = active && pageVisible
  const shouldPlayRef = useRef(shouldPlay)
  shouldPlayRef.current = shouldPlay
  const playbackRateRef = useRef(resolved.playbackRate)
  playbackRateRef.current = resolved.playbackRate

  useEffect(() => {
    const onVis = () => setPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  const getVideoEl = (slot: 0 | 1) => (slot === 0 ? video0Ref.current : video1Ref.current)

  // 实时同步播放倍速
  useEffect(() => {
    const rate = resolved.playbackRate
    if (video0Ref.current) video0Ref.current.playbackRate = rate
    if (video1Ref.current) video1Ref.current.playbackRate = rate
  }, [resolved.playbackRate])

  // 响应页面切走/最小化时的省电暂停与恢复
  useEffect(() => {
    const v0 = video0Ref.current
    const v1 = video1Ref.current
    if (!shouldPlay) {
      v0?.pause()
      v1?.pause()
      return
    }
    const curSlot = activeSlotRef.current
    if (curSlot !== null && activeUrlRef.current) {
      const curEl = getVideoEl(curSlot)
      if (curEl && curEl.paused) {
        void curEl.play().catch(() => undefined)
      }
    }
  }, [shouldPlay])

  // 双缓冲切镜与单次动作重播控制
  useEffect(() => {
    if (safetyTimerRef.current) {
      clearTimeout(safetyTimerRef.current)
      safetyTimerRef.current = null
    }

    const seq = ++loadSeqRef.current
    const targetUrl = resolved.kind === 'video' ? resolved.url : null
    const targetLoop = resolved.loop

    if (!targetUrl) {
      activeSlotRef.current = null
      activeUrlRef.current = null
      setVisibleSlot(null)
      video0Ref.current?.pause()
      video1Ref.current?.pause()
      return
    }

    if (activeUrlRef.current === targetUrl && activeSlotRef.current !== null) {
      const curEl = getVideoEl(activeSlotRef.current)
      if (curEl) {
        curEl.loop = targetLoop
        curEl.playbackRate = playbackRateRef.current
        if (!targetLoop) {
          curEl.currentTime = 0
          safetyTimerRef.current = setTimeout(() => {
            onOneShotRef.current?.()
          }, 12_000)
        }
        if (shouldPlayRef.current) {
          void curEl.play().catch(() => undefined)
        }
      }
      return
    }

    const prevSlot = activeSlotRef.current
    const nextSlot: 0 | 1 = prevSlot === 0 ? 1 : 0
    const standby = getVideoEl(nextSlot)
    if (!standby) return

    standby.pause()
    standby.loop = targetLoop
    standby.muted = true
    standby.playsInline = true
    standby.playbackRate = playbackRateRef.current
    standby.src = targetUrl
    standby.currentTime = 0

    let committed = false
    const commitSwap = () => {
      if (committed || loadSeqRef.current !== seq) return
      committed = true

      standby.playbackRate = playbackRateRef.current
      if (shouldPlayRef.current) {
        void standby.play().catch(() => undefined)
      }
      activeSlotRef.current = nextSlot
      activeUrlRef.current = targetUrl
      setVisibleSlot(nextSlot)

      if (!targetLoop) {
        safetyTimerRef.current = setTimeout(() => {
          if (loadSeqRef.current === seq) {
            onOneShotRef.current?.()
          }
        }, 12_000)
      }

      if (pauseOldTimerRef.current) clearTimeout(pauseOldTimerRef.current)
      if (prevSlot !== null && prevSlot !== nextSlot) {
        const oldEl = getVideoEl(prevSlot)
        pauseOldTimerRef.current = setTimeout(() => {
          if (activeSlotRef.current !== prevSlot) {
            oldEl?.pause()
          }
        }, 380)
      }
    }

    const onCanPlay = () => commitSwap()
    const onError = () => {
      if (loadSeqRef.current !== seq) return
      if (!targetLoop) onOneShotRef.current?.()
    }

    standby.addEventListener('canplay', onCanPlay, { once: true })
    standby.addEventListener('error', onError, { once: true })
    standby.load()
    if (standby.readyState >= 3) {
      commitSwap()
    }

    return () => {
      standby.removeEventListener('canplay', onCanPlay)
      standby.removeEventListener('error', onError)
    }
  }, [resolved.kind, resolved.loop, resolved.url, replayToken])

  // 白底智能抠图实时渲染循环（仅在开启白底抠图且页面可见时运行，约 24–30fps，后台零消耗）
  const showingGif = resolved.kind === 'image' && Boolean(resolved.url)
  const showingVideo = resolved.kind === 'video' && visibleSlot !== null

  useEffect(() => {
    if (!whiteBgKeying || !shouldPlay) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return

    let rafId = 0
    let lastDrawTs = 0
    let lastVideoTime = -1

    const drawSource = (source: HTMLVideoElement | HTMLImageElement, srcW: number, srcH: number) => {
      if (srcW <= 0 || srcH <= 0) return
      const scale = srcW > MAX_KEY_WIDTH ? MAX_KEY_WIDTH / srcW : 1
      const cw = Math.max(1, Math.round(srcW * scale))
      const ch = Math.max(1, Math.round(srcH * scale))
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw
        canvas.height = ch
      }
      ctx.clearRect(0, 0, cw, ch)
      ctx.drawImage(source, 0, 0, cw, ch)
      try {
        const imgData = ctx.getImageData(0, 0, cw, ch)
        scratchRef.current = applyWhiteBgMatte(imgData.data, cw, ch, scratchRef.current)
        ctx.putImageData(imgData, 0, 0)
      } catch {
        // 跨域保护兜底：直接保留原绘制
      }
    }

    // 静态图单次抠图后即可停止循环，零持续消耗
    if (!showingVideo && !showingGif) {
      const img = posterRef.current
      if (img && img.complete && img.naturalWidth > 0) {
        drawSource(img, img.naturalWidth, img.naturalHeight)
      }
      return
    }

    const tick = (ts: number) => {
      rafId = requestAnimationFrame(tick)
      if (ts - lastDrawTs < 34) return // ~29fps 足够流畅且极省 CPU

      if (showingVideo && visibleSlot !== null) {
        const v = getVideoEl(visibleSlot)
        if (v && v.readyState >= 2 && v.videoWidth > 0) {
          if (v.currentTime === lastVideoTime && lastDrawTs > 0) return
          lastVideoTime = v.currentTime
          lastDrawTs = ts
          drawSource(v, v.videoWidth, v.videoHeight)
        }
      } else if (showingGif) {
        const g = gifRef.current
        if (g && g.complete && g.naturalWidth > 0) {
          lastDrawTs = ts
          drawSource(g, g.naturalWidth, g.naturalHeight)
        }
      }
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [whiteBgKeying, shouldPlay, showingVideo, showingGif, visibleSlot, posterUrl, posterTick])

  useEffect(() => {
    return () => {
      if (pauseOldTimerRef.current) clearTimeout(pauseOldTimerRef.current)
      if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current)
    }
  }, [])

  const handleVideoEnded = (slot: 0 | 1) => {
    if (activeSlotRef.current === slot && !resolved.loop) {
      if (safetyTimerRef.current) {
        clearTimeout(safetyTimerRef.current)
        safetyTimerRef.current = null
      }
      onOneShotRef.current?.()
    }
  }

  return (
    <div className="companion-media-stage">
      {/* 可切换书房背景层（仅当开启白底抠图且提供了 backdrop 时渲染） */}
      {whiteBgKeying && backdrop && (
        <div className="companion-backdrop-layer">
          {backdrop.kind === 'video' ? (
            <video
              className="companion-backdrop-media"
              src={backdrop.url}
              autoPlay
              loop
              muted
              playsInline
              style={{
                filter: backdrop.blurPx > 0 ? `blur(${backdrop.blurPx}px)` : undefined,
                transform: backdrop.blurPx > 0 ? 'scale(1.06)' : undefined,
              }}
            />
          ) : (
            <img
              className="companion-backdrop-media"
              src={backdrop.url}
              alt=""
              style={{
                filter: backdrop.blurPx > 0 ? `blur(${backdrop.blurPx}px)` : undefined,
                transform: backdrop.blurPx > 0 ? 'scale(1.06)' : undefined,
              }}
            />
          )}
          {backdrop.showParticles && backdrop.particles !== 'none' && (
            <AmbientParticles preset={backdrop.particles} active={shouldPlay} />
          )}
          <div className="companion-backdrop-vignette" />
        </div>
      )}

      {/* 静态底图：非抠图模式直接显示；抠图模式作为隐藏数据源 */}
      <img
        ref={posterRef}
        className={
          whiteBgKeying
            ? 'companion-source-hidden'
            : showingVideo || showingGif
              ? 'companion-stage-media'
              : 'anime-breathe-img'
        }
        src={posterUrl}
        alt={alt}
        draggable={false}
        onLoad={() => setPosterTick((n) => n + 1)}
      />

      {/* GIF 动图层 */}
      {showingGif && resolved.url && (
        <img
          ref={gifRef}
          className={whiteBgKeying ? 'companion-source-hidden' : 'companion-stage-layer visible'}
          src={resolved.url}
          alt={alt}
          draggable={false}
        />
      )}

      {/* A/B 双缓冲循环视频层（抠图模式退为隐藏解码源） */}
      <video
        ref={video0Ref}
        className={
          whiteBgKeying
            ? 'companion-source-hidden'
            : `companion-stage-layer ${visibleSlot === 0 ? 'visible' : ''}`
        }
        muted
        playsInline
        preload="auto"
        onEnded={() => handleVideoEnded(0)}
      />
      <video
        ref={video1Ref}
        className={
          whiteBgKeying
            ? 'companion-source-hidden'
            : `companion-stage-layer ${visibleSlot === 1 ? 'visible' : ''}`
        }
        muted
        playsInline
        preload="auto"
        onEnded={() => handleVideoEnded(1)}
      />

      {/* 实时白底智能抠图前景 Canvas */}
      {whiteBgKeying && (
        <canvas
          ref={canvasRef}
          className={showingVideo || showingGif ? 'companion-keyed-canvas' : 'companion-keyed-canvas anime-breathe-img'}
        />
      )}
    </div>
  )
}
