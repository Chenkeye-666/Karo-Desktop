import { useEffect, useMemo, useRef, useState } from 'react'
import type { CompanionMediaSlots } from '../../electron/media'
import {
  type CompanionMotionState,
  resolveCompanionMotion,
} from '../utils/companionMotion'
// 暂缓启用白底智能抠图（需要时取消注释恢复）
// import { applyWhiteBgMatte, type MatteScratch } from '../utils/whiteBgMatte'

interface CompanionMediaStageProps {
  posterUrl: string
  alt: string
  slots?: CompanionMediaSlots
  motionState: CompanionMotionState
  active: boolean
  replayToken?: number
  onOneShotComplete?: () => void
}

/**
 * Muse 风格 L2 多状态双缓冲无缝切镜立绘舞台：
 * - 底层始终保留静态封面（首帧零白屏/零黑屏）
 * - A/B 双 <video> 槽位预加载后 320ms 透明度交叉淡入切换，彻底消除换源黑闪
 * - 切到其他页面或窗口最小化时自动 pause 释放 GPU 解码
 * - 戳一戳等单次动作播完自动通知回调切回 idle，并带超时兜底防卡死
 */
export function CompanionMediaStage({
  posterUrl,
  alt,
  slots,
  motionState,
  active,
  replayToken = 0,
  onOneShotComplete,
}: CompanionMediaStageProps) {
  const resolved = useMemo(
    () => resolveCompanionMotion(slots, motionState),
    [slots, motionState]
  )

  const video0Ref = useRef<HTMLVideoElement | null>(null)
  const video1Ref = useRef<HTMLVideoElement | null>(null)
  const activeSlotRef = useRef<0 | 1 | null>(null)
  const activeUrlRef = useRef<string | null>(null)
  const loadSeqRef = useRef(0)
  const pauseOldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onOneShotRef = useRef(onOneShotComplete)
  onOneShotRef.current = onOneShotComplete

  const [visibleSlot, setVisibleSlot] = useState<0 | 1 | null>(null)
  const [pageVisible, setPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden
  )

  const shouldPlay = active && pageVisible
  const shouldPlayRef = useRef(shouldPlay)
  shouldPlayRef.current = shouldPlay

  useEffect(() => {
    const onVis = () => setPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  const getVideoEl = (slot: 0 | 1) => (slot === 0 ? video0Ref.current : video1Ref.current)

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
      // 若 poke 槽位配置的是 GIF，设一个宽裕兜底超时（精确时长由 <img> onLoad 触发）
      if (resolved.kind === 'image' && resolved.url && !targetLoop) {
        const exactMs = resolved.durationMs ?? 3500
        safetyTimerRef.current = setTimeout(() => {
          if (loadSeqRef.current === seq) {
            onOneShotRef.current?.()
          }
        }, exactMs + 1500)
      }
      return
    }

    if (activeUrlRef.current === targetUrl && activeSlotRef.current !== null) {
      const curEl = getVideoEl(activeSlotRef.current)
      if (curEl) {
        curEl.loop = targetLoop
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
    standby.src = targetUrl
    standby.currentTime = 0

    let committed = false
    const commitSwap = () => {
      if (committed || loadSeqRef.current !== seq) return
      committed = true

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

  /* 暂缓启用：白底智能抠图 Canvas 实时渲染逻辑（需要时取消注释恢复）
  useEffect(() => {
    // 通过 applyWhiteBgMatte(imgData.data, cw, ch, scratchRef.current) 对纯白外背景做边缘漫水透明化
  }, [])
  */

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

  const showingGif = resolved.kind === 'image' && Boolean(resolved.url)
  const showingVideo = resolved.kind === 'video' && visibleSlot !== null

  // 单次触发（如 poke）的 GIF 附加 replayToken 查询参数，保证每次戳一戳严格从第 0 帧重新起播
  const gifDisplayUrl = useMemo(() => {
    if (!showingGif || !resolved.url) return null
    if (resolved.loop) return resolved.url
    const sep = resolved.url.includes('?') ? '&' : '?'
    return `${resolved.url}${sep}r=${replayToken}`
  }, [showingGif, resolved.url, resolved.loop, replayToken])

  const handleGifLoad = () => {
    if (!showingGif || resolved.loop) return
    const exactMs = resolved.durationMs ?? 3500
    const seq = loadSeqRef.current
    if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current)
    safetyTimerRef.current = setTimeout(() => {
      if (loadSeqRef.current === seq) {
        onOneShotRef.current?.()
      }
    }, exactMs)
  }

  return (
    <div className="companion-media-stage">
      {/* 静态底图：视频加载前零黑屏，无视频时自动呼吸微动 */}
      <img
        className={showingVideo || showingGif ? 'companion-stage-media' : 'anime-breathe-img'}
        src={posterUrl}
        alt={alt}
        draggable={false}
      />

      {/* GIF 动图覆盖层（支持单次 poke 第 0 帧起播 + 精准帧头时长自动回切） */}
      {showingGif && gifDisplayUrl && (
        <img
          key={resolved.loop ? resolved.url : `${resolved.url}#${replayToken}`}
          className="companion-stage-layer visible"
          src={gifDisplayUrl}
          alt={alt}
          draggable={false}
          onLoad={handleGifLoad}
        />
      )}

      {/* A/B 双缓冲循环视频层 */}
      <video
        ref={video0Ref}
        className={`companion-stage-layer ${visibleSlot === 0 ? 'visible' : ''}`}
        muted
        playsInline
        preload="auto"
        onEnded={() => handleVideoEnded(0)}
      />
      <video
        ref={video1Ref}
        className={`companion-stage-layer ${visibleSlot === 1 ? 'visible' : ''}`}
        muted
        playsInline
        preload="auto"
        onEnded={() => handleVideoEnded(1)}
      />
    </div>
  )
}
