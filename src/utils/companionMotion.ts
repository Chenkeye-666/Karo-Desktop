import type { CompanionMediaSlots, CompanionSlot } from '../../electron/media'

export type CompanionMotionState = 'idle' | 'thinking' | 'poke' | 'happy'
export type CompanionMotionRatesMap = Record<string, Partial<Record<CompanionMotionState, number>>>

export interface CompanionBackdropConfig {
  whiteBgKeying: boolean
  sceneId: string // 'follow-focus' | builtin scene id | custom wallpaper id
  particles: boolean
  bgBlur: number // 0..10 px
}

export type CompanionBackdropsMap = Record<string, CompanionBackdropConfig>

const MOTION_RATES_KEY = 'karo_twin_motion_rates_v1'
const BACKDROPS_KEY = 'karo_twin_backdrops_v1'

export const DEFAULT_BACKDROP_CONFIG: CompanionBackdropConfig = {
  whiteBgKeying: false,
  sceneId: 'follow-focus',
  particles: true,
  bgBlur: 2,
}

export function loadBackdrops(): CompanionBackdropsMap {
  try {
    const raw = localStorage.getItem(BACKDROPS_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as CompanionBackdropsMap
  } catch {
    return {}
  }
}

export function saveBackdropConfig(
  avatarId: string,
  partial: Partial<CompanionBackdropConfig>
): CompanionBackdropsMap {
  const all = loadBackdrops()
  const prev = all[avatarId] || DEFAULT_BACKDROP_CONFIG
  const next: CompanionBackdropConfig = {
    ...DEFAULT_BACKDROP_CONFIG,
    ...prev,
    ...partial,
    bgBlur: Math.max(0, Math.min(12, Number(partial.bgBlur ?? prev.bgBlur) || 0)),
  }
  all[avatarId] = next
  try {
    localStorage.setItem(BACKDROPS_KEY, JSON.stringify(all))
  } catch {
    // ignore storage errors
  }
  return all
}

export const MIN_PLAYBACK_RATE = 0.5
export const MAX_PLAYBACK_RATE = 2.5
export const QUICK_PLAYBACK_RATES = [1.0, 1.25, 1.5, 1.75, 2.0]

export function clampPlaybackRate(rate: unknown): number {
  const num = Number(rate)
  if (!Number.isFinite(num)) return 1
  return Math.round(Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, num)) * 100) / 100
}

export function loadMotionRates(): CompanionMotionRatesMap {
  try {
    const raw = localStorage.getItem(MOTION_RATES_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as CompanionMotionRatesMap
  } catch {
    return {}
  }
}

export function saveMotionRate(
  avatarId: string,
  slot: CompanionMotionState,
  rate: number
): CompanionMotionRatesMap {
  const all = loadMotionRates()
  const safe = clampPlaybackRate(rate)
  all[avatarId] = { ...(all[avatarId] || {}), [slot]: safe }
  try {
    localStorage.setItem(MOTION_RATES_KEY, JSON.stringify(all))
  } catch {
    // ignore storage errors
  }
  return all
}

export interface ResolvedCompanionMedia {
  url: string | null
  kind: 'video' | 'image' | null
  resolvedSlot: CompanionMotionState | null
  loop: boolean
  playbackRate: number
  durationMs: number | null
}

const FALLBACK_CHAIN: Record<CompanionMotionState, CompanionMotionState[]> = {
  idle: ['idle'],
  thinking: ['thinking', 'idle'],
  happy: ['happy', 'idle'],
  poke: ['poke', 'happy', 'idle'],
}

export const COMPANION_SLOT_META: Array<{
  slot: CompanionSlot
  label: string
  hint: string
  acceptHint: string
}> = [
  {
    slot: 'poster',
    label: '静态立绘 / 头像',
    hint: '用作小头像、加载首帧及无视频时的展示',
    acceptHint: '3:4 PNG / JPG / WEBP',
  },
  {
    slot: 'idle',
    label: '待机循环 (idle)',
    hint: '平时安静陪伴时的主循环（推荐首尾同帧 4–5 秒）',
    acceptHint: '3:4 MP4 / WebM / GIF',
  },
  {
    slot: 'thinking',
    label: '回复思考 (thinking)',
    hint: '正在组织回复时自动切镜，未配则保持待机循环',
    acceptHint: '3:4 MP4 / WebM / GIF',
  },
  {
    slot: 'poke',
    label: '戳一戳互动 (poke)',
    hint: '点击立绘触发，播放一遍后自动丝滑切回待机',
    acceptHint: '3:4 MP4 / WebM / GIF',
  },
  {
    slot: 'happy',
    label: '开心鼓励 (happy)',
    hint: '情绪积极或打卡庆祝时的微笑雀跃循环',
    acceptHint: '3:4 MP4 / WebM / GIF',
  },
]

export function resolveCompanionMotion(
  slots: CompanionMediaSlots | undefined,
  desiredState: CompanionMotionState,
  rates?: Partial<Record<CompanionMotionState, number>>
): ResolvedCompanionMedia {
  if (!slots) {
    return { url: null, kind: null, resolvedSlot: null, loop: true, playbackRate: 1, durationMs: null }
  }
  const chain = FALLBACK_CHAIN[desiredState] || ['idle']
  for (const candidate of chain) {
    const entry = slots[candidate]
    if (entry && entry.url) {
      const isDedicatedPoke = desiredState === 'poke' && candidate === 'poke'
      return {
        url: entry.url,
        kind: entry.kind,
        resolvedSlot: candidate,
        loop: !isDedicatedPoke,
        playbackRate: clampPlaybackRate(rates?.[candidate] ?? 1),
        durationMs: typeof entry.durationMs === 'number' ? entry.durationMs : null,
      }
    }
  }
  return { url: null, kind: null, resolvedSlot: null, loop: true, playbackRate: 1, durationMs: null }
}

export function hasAnyMotionVideo(slots: CompanionMediaSlots | undefined): boolean {
  if (!slots) return false
  return Boolean(slots.idle || slots.thinking || slots.poke || slots.happy)
}
