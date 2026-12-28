import { useEffect, useMemo, useRef, useState } from 'react'
import type { CompanionMediaSlots } from '../../electron/media'
import {
  type CompanionMotionState,
  resolveCompanionMotion,
  resolveGifOneShotTimeoutMs,
} from '../utils/companionMotion'
// 暂缓启用白底智能抠图（需要时取消注释恢复）
// import { applyWhiteBgMatte, type MatteScratch } from '../utils/whiteBgMatte'

type StageLayerId = 'v0' | 'v1' | 'i0' | 'i1'

interface PendingGifLoad {
  slot: 0 | 1
  url: string
  seq: number
  loop: boolean
  durationMs: number | null
}

interface CompanionMediaStageProps {
  posterUrl: string
  alt: string
  slots?: CompanionMediaSlots
  motionState: CompanionMotionState
  active: boolean
  replayToken?: number
  onOneShotComplete?: () => void
}

const DISSOLVE_CLEANUP_MS = 360

/**
 * Muse 风格 L2 多状态统一双缓冲无缝切镜立绘舞台：
 * - 底层始终保留静态封面（首帧零白屏/零黑屏）
 * - 视频 (v0/v1) 与 GIF 动图 (i0/i1) 共享统一 A/B 双缓冲与真叠化（outgoing 保持不透明垫底，
 *   新层 decode/canplay 就绪后再于顶层 300ms 交叉淡入），彻底消除换源黑闪、露底图与比例跳变
 * - 切到其他页面或窗口最小化时自动 pause 释放 GPU 解码
 * - 戳一戳等单次动作（视频按 onEnded，GIF 按精准帧头时长）播完自动通知回调切回 idle，并带超时兜底防卡死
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
  const activeLayerRef = useRef<StageLayerId | null>(null)
  const activeUrlRef = useRef<string | null>(null)
  const pendingGifRef = useRef<PendingGifLoad | null>(null)
  const loadSeqRef = useRef(0)
  const cleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onOneShotRef = useRef(onOneShotComplete)
  onOneShotRef.current = onOneShotComplete

  const [activeLayer, setActiveLayer] = useState<StageLayerId | null>(null)
  const [outgoingLayer, setOutgoingLayer] = useState<StageLayerId | null>(null)
  const [imgSlotUrls, setImgSlotUrls] = useState<[string | null, string | null]>([null, null])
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

  const scheduleCleanup = (prevLayer: StageLayerId | null, nextLayer: StageLayerId) => {
    if (cleanupTimerRef.current) {
      clearTimeout(cleanupTimerRef.current)
      cleanupTimerRef.current = null
    }
    if (!prevLayer || prevLayer === nextLayer) {
      setOutgoingLayer(null)
      return
    }
    cleanupTimerRef.current = setTimeout(() => {
      if (activeLayerRef.current === prevLayer) return
      setOutgoingLayer((cur) => (cur === prevLayer ? null : cur))
      if (prevLayer === 'v0' || prevLayer === 'v1') {
        getVideoEl(prevLayer === 'v0' ? 0 : 1)?.pause()
      } else {
        const oldIdx: 0 | 1 = prevLayer === 'i0' ? 0 : 1
        setImgSlotUrls((prev) =>
          oldIdx === 0 ? [null, prev[1]] : [prev[0], null]
        )
      }
    }, DISSOLVE_CLEANUP_MS)
  }

  // 响应页面切走/最小化时的省电暂停与恢复
  useEffect(() => {
    const v0 = video0Ref.current
    const v1 = video1Ref.current
    if (!shouldPlay) {
      v0?.pause()
      v1?.pause()
      return
    }
    const cur = activeLayerRef.current
    if ((cur === 'v0' || cur === 'v1') && activeUrlRef.current) {
      const curEl = getVideoEl(cur === 'v0' ? 0 : 1)
      if (curEl && curEl.paused) {
        void curEl.play().catch(() => undefined)
      }
    }
  }, [shouldPlay])

  // 统一 A/B 双缓冲切镜与单次动作重播控制（视频 & GIF 同等待遇）
  useEffect(() => {
    if (safetyTimerRef.current) {
      clearTimeout(safetyTimerRef.current)
      safetyTimerRef.current = null
    }

    const seq = ++loadSeqRef.current
    const targetLoop = resolved.loop

    // 无动态素材：回退至静态立绘
    if (!resolved.url || !resolved.kind) {
      if (cleanupTimerRef.current) {
        clearTimeout(cleanupTimerRef.current)
        cleanupTimerRef.current = null
      }
      pendingGifRef.current = null
      activeLayerRef.current = null
      activeUrlRef.current = null
      setActiveLayer(null)
      setOutgoingLayer(null)
      setImgSlotUrls([null, null])
      video0Ref.current?.pause()
      video1Ref.current?.pause()
      return
    }

    // 分支 1：GIF 动图 A/B 双缓冲交叉淡入
    if (resolved.kind === 'image') {
      const sep = resolved.url.includes('?') ? '&' : '?'
      const targetGifUrl = targetLoop ? resolved.url : `${resolved.url}${sep}r=${replayToken}`

      // 已在展示同一循环 GIF：清理可能残留的备用槽即可
      if (
        (activeLayerRef.current === 'i0' || activeLayerRef.current === 'i1') &&
        activeUrlRef.current === targetGifUrl
      ) {
        pendingGifRef.current = null
        const activeIdx: 0 | 1 = activeLayerRef.current === 'i0' ? 0 : 1
        setImgSlotUrls((prev) => (activeIdx === 0 ? [prev[0], null] : [null, prev[1]]))
        return
      }

      const nextImgIdx: 0 | 1 = activeLayerRef.current === 'i0' ? 1 : 0
      const nextImgLayer: StageLayerId = nextImgIdx === 0 ? 'i0' : 'i1'
      pendingGifRef.current = {
        slot: nextImgIdx,
        url: targetGifUrl,
        seq,
        loop: targetLoop,
        durationMs: resolved.durationMs,
      }

      // 若备用槽仍是上一次的 outgoing 层，先让它回落到 opacity:0（被当前 visible 层完全遮盖），确保下次淡入从 0→1
      setOutgoingLayer((cur) => (cur === nextImgLayer ? null : cur))
      // 挂载到备用 <img> 槽位，当前可见层保持 100% 不透明，绝不露底图
      setImgSlotUrls((prev) =>
        nextImgIdx === 0 ? [targetGifUrl, prev[1]] : [prev[0], targetGifUrl]
      )

      // 宽裕兜底超时，防止异常资源永远不触发 onLoad
      if (!targetLoop) {
        const exactMs = resolved.durationMs ?? 3500
        safetyTimerRef.current = setTimeout(() => {
          if (loadSeqRef.current === seq) {
            onOneShotRef.current?.()
          }
        }, exactMs + 1800)
      }
      return
    }

    // 分支 2：MP4 / WebM 视频 A/B 双缓冲交叉淡入
    pendingGifRef.current = null
    const targetUrl = resolved.url

    if (
      (activeLayerRef.current === 'v0' || activeLayerRef.current === 'v1') &&
      activeUrlRef.current === targetUrl
    ) {
      const curEl = getVideoEl(activeLayerRef.current === 'v0' ? 0 : 1)
      if (curEl) {
        curEl.loop = targetLoop
        if (!targetLoop) {
          curEl.currentTime = 0
          safetyTimerRef.current = setTimeout(() => {
            if (loadSeqRef.current === seq) {
              onOneShotRef.current?.()
            }
          }, 12_000)
        }
        if (shouldPlayRef.current) {
          void curEl.play().catch(() => undefined)
        }
      }
      return
    }

    const nextVidIdx: 0 | 1 = activeLayerRef.current === 'v0' ? 1 : 0
    const nextLayer: StageLayerId = nextVidIdx === 0 ? 'v0' : 'v1'
    const standby = getVideoEl(nextVidIdx)
    if (!standby) return

    setOutgoingLayer((cur) => (cur === nextLayer ? null : cur))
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

      const prevLayer = activeLayerRef.current
      activeLayerRef.current = nextLayer
      activeUrlRef.current = targetUrl
      setOutgoingLayer(prevLayer && prevLayer !== nextLayer ? prevLayer : null)
      setActiveLayer(nextLayer)

      if (!targetLoop) {
        safetyTimerRef.current = setTimeout(() => {
          if (loadSeqRef.current === seq) {
            onOneShotRef.current?.()
          }
        }, 12_000)
      }

      scheduleCleanup(prevLayer, nextLayer)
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
  }, [resolved.kind, resolved.loop, resolved.url, resolved.durationMs, replayToken])

  /* 暂缓启用：白底智能抠图 Canvas 实时渲染逻辑（需要时取消注释恢复）
  useEffect(() => {
    // 通过 applyWhiteBgMatte(imgData.data, cw, ch, scratchRef.current) 对纯白外背景做边缘漫水透明化
  }, [])
  */

  useEffect(() => {
    return () => {
      if (cleanupTimerRef.current) clearTimeout(cleanupTimerRef.current)
      if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current)
    }
  }, [])

  const handleGifSlotLoad = (slot: 0 | 1, imgEl: HTMLImageElement) => {
    const pending = pendingGifRef.current
    if (!pending || pending.slot !== slot || pending.seq !== loadSeqRef.current) return

    const { seq, url, loop, durationMs } = pending
    const nextLayer: StageLayerId = slot === 0 ? 'i0' : 'i1'

    const commitGifSwap = () => {
      if (loadSeqRef.current !== seq) return

      // 确保浏览器已绘制 opacity:0 首帧，再于下一帧同步提交 ref 与状态，触发 300ms 顶层淡入
      requestAnimationFrame(() => {
        if (loadSeqRef.current !== seq) return
        const prevLayer = activeLayerRef.current
        activeLayerRef.current = nextLayer
        activeUrlRef.current = url
        pendingGifRef.current = null
        setOutgoingLayer(prevLayer && prevLayer !== nextLayer ? prevLayer : null)
        setActiveLayer(nextLayer)
        scheduleCleanup(prevLayer, nextLayer)

        if (!loop) {
          if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current)
          const timeoutMs = resolveGifOneShotTimeoutMs(durationMs)
          safetyTimerRef.current = setTimeout(() => {
            if (loadSeqRef.current === seq) {
              onOneShotRef.current?.()
            }
          }, timeoutMs)
        }
      })
    }

    if (typeof imgEl.decode === 'function') {
      void imgEl.decode().then(commitGifSwap, commitGifSwap)
    } else {
      commitGifSwap()
    }
  }

  const handleGifSlotError = (slot: 0 | 1) => {
    const pending = pendingGifRef.current
    if (!pending || pending.slot !== slot || pending.seq !== loadSeqRef.current) return
    pendingGifRef.current = null
    if (!pending.loop) {
      onOneShotRef.current?.()
    }
  }

  const handleVideoEnded = (slot: 0 | 1) => {
    const layerId: StageLayerId = slot === 0 ? 'v0' : 'v1'
    if (activeLayerRef.current === layerId && !resolved.loop) {
      if (safetyTimerRef.current) {
        clearTimeout(safetyTimerRef.current)
        safetyTimerRef.current = null
      }
      onOneShotRef.current?.()
    }
  }

  const layerClass = (id: StageLayerId) => {
    if (activeLayer === id) return 'companion-stage-layer visible'
    if (outgoingLayer === id) return 'companion-stage-layer outgoing'
    return 'companion-stage-layer'
  }

  const showingDynamic = activeLayer !== null

  return (
    <div className="companion-media-stage">
      {/* 静态底图：视频/GIF 加载前零黑屏，无动态素材时自动呼吸微动 */}
      <img
        className={showingDynamic ? 'companion-stage-media' : 'anime-breathe-img'}
        src={posterUrl}
        alt={alt}
        draggable={false}
      />

      {/* A/B 双缓冲 GIF 动图层（预解码 + 顶层 300ms 叠化 + 单次动作第 0 帧起播与精准时长回切） */}
      {imgSlotUrls[0] && (
        <img
          key={imgSlotUrls[0]}
          className={layerClass('i0')}
          src={imgSlotUrls[0]}
          alt={alt}
          draggable={false}
          onLoad={(e) => handleGifSlotLoad(0, e.currentTarget)}
          onError={() => handleGifSlotError(0)}
        />
      )}
      {imgSlotUrls[1] && (
        <img
          key={imgSlotUrls[1]}
          className={layerClass('i1')}
          src={imgSlotUrls[1]}
          alt={alt}
          draggable={false}
          onLoad={(e) => handleGifSlotLoad(1, e.currentTarget)}
          onError={() => handleGifSlotError(1)}
        />
      )}

      {/* A/B 双缓冲循环视频层 */}
      <video
        ref={video0Ref}
        className={layerClass('v0')}
        muted
        playsInline
        preload="auto"
        onEnded={() => handleVideoEnded(0)}
      />
      <video
        ref={video1Ref}
        className={layerClass('v1')}
        muted
        playsInline
        preload="auto"
        onEnded={() => handleVideoEnded(1)}
      />
    </div>
  )
}
