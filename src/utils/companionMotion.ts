import type { CompanionMediaSlots, CompanionSlot } from '../../electron/media'

export type CompanionMotionState = 'idle' | 'thinking' | 'poke' | 'happy'

export interface ResolvedCompanionMedia {
  url: string | null
  kind: 'video' | 'image' | null
  resolvedSlot: CompanionMotionState | null
  loop: boolean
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
  desiredState: CompanionMotionState
): ResolvedCompanionMedia {
  if (!slots) {
    return { url: null, kind: null, resolvedSlot: null, loop: true }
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
      }
    }
  }
  return { url: null, kind: null, resolvedSlot: null, loop: true }
}

export function hasAnyMotionVideo(slots: CompanionMediaSlots | undefined): boolean {
  if (!slots) return false
  return Boolean(slots.idle || slots.thinking || slots.poke || slots.happy)
}
