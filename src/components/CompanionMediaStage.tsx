import { useEffect, useMemo, useRef, useState } from 'react'
import type { CompanionMediaSlots } from '../../electron/media'
import {
  type CompanionMotionState,
  resolveCompanionMotion,
} from '../utils/companionMotion'

interface CompanionMediaStageProps {
  posterUrl: string
  alt: string
  slots?: CompanionMediaSlots
  rates?: Partial<Record<CompanionMotionState, number>>
  motionState: CompanionMotionState
  active: boolean
  replayToken?: number
  onOneShotComplete?: () => void
}

/**
 * Muse 风格 L2 多状态双缓冲无缝切镜立绘舞台：
 * - 底层始终保留静态立绘（首帧零白屏/零黑屏）
 * - A/B 双 <video> 槽位预加载后 320ms 透明度交叉淡入切换，彻底消除换源黑闪
 * - 切到其他页面或窗口最小化时自动 pause 释放 GPU 解码
 * - 戳一戳等单次动作播完自动通知回调切回 idle，并带超时兜底防卡死
 */
export function CompanionMediaStage({
  posterUrl,
  alt,
  slots,
  rates,
  motionState,
  active,
  replayToken = 0,
  onOneShotComplete,
}: CompanionMediaStageProps) {
  const resolved = useMemo(
    () => resolveCompanionMotion(slots, motionState, rates),
    [slots, motionState, rates]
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
  const playbackRateRef = useRef(resolved.playbackRate)
  playbackRateRef.current = resolved.playbackRate

  useEffect(() => {
    const onVis = () => setPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  const getVideoEl = (slot: 0 | 1) => (slot === 0 ? video0Ref.current : video1Ref.current)

  // 实时同步播放倍速（不中断播放、不闪屏）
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

    // 无视频可播：平滑淡出全部视频槽，回退静态图
    if (!targetUrl) {
      activeSlotRef.current = null
      activeUrlRef.current = null
      setVisibleSlot(null)
      video0Ref.current?.pause()
      video1Ref.current?.pause()
      return
    }

    // 目标视频与当前正在播的是同一条（例如仅触发重播 poke，或 fallback 仍命中 idle）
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

  return (
    <div className="companion-media-stage">
      {/* 静态底图：视频加载前零黑屏，无视频时自动呼吸微动 */}
      <img
        className={showingVideo || showingGif ? 'companion-stage-media' : 'anime-breathe-img'}
        src={posterUrl}
        alt={alt}
        draggable={false}
      />

      {/* GIF 动图覆盖层 */}
      {showingGif && resolved.url && (
        <img
          className="companion-stage-layer visible"
          src={resolved.url}
          alt={alt}
          draggable={false}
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
