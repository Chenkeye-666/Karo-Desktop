import { describe, expect, it } from 'vitest'
import type { CompanionMediaSlots } from '../../electron/media'
import {
  clampPlaybackRate,
  hasAnyMotionVideo,
  resolveCompanionMotion,
  resolveGifOneShotTimeoutMs,
  resolvePreviewDurationMs,
} from '../utils/companionMotion'

const makeSlot = (name: string, kind: 'video' | 'image' = 'video') => ({
  url: `karo-media://companions/${name}`,
  kind,
  source: 'custom' as const,
  filename: name,
})

describe('L2 companion motion state resolution', () => {
  it('returns null media cleanly when no motion videos are configured', () => {
    expect(hasAnyMotionVideo(undefined)).toBe(false)
    expect(hasAnyMotionVideo({ poster: makeSlot('a1-poster.jpg', 'image') })).toBe(false)

    const res = resolveCompanionMotion({ poster: makeSlot('a1-poster.jpg', 'image') }, 'idle')
    expect(res).toEqual({ url: null, kind: null, resolvedSlot: null, loop: true, playbackRate: 1, durationMs: null })
  })

  it('falls back gracefully to idle loop when thinking/happy/poke clips are not configured', () => {
    const slots: CompanionMediaSlots = { idle: makeSlot('a1-idle.mp4') }
    expect(hasAnyMotionVideo(slots)).toBe(true)

    expect(resolveCompanionMotion(slots, 'thinking')).toMatchObject({
      url: 'karo-media://companions/a1-idle.mp4',
      resolvedSlot: 'idle',
      loop: true,
    })
    expect(resolveCompanionMotion(slots, 'happy')).toMatchObject({
      url: 'karo-media://companions/a1-idle.mp4',
      resolvedSlot: 'idle',
      loop: true,
    })
    // When poke falls back to idle, it must stay looping rather than stopping
    expect(resolveCompanionMotion(slots, 'poke')).toMatchObject({
      url: 'karo-media://companions/a1-idle.mp4',
      resolvedSlot: 'idle',
      loop: true,
    })
  })

  it('plays dedicated poke clip as one-shot (loop=false) and keeps thinking/happy looping', () => {
    const slots: CompanionMediaSlots = {
      idle: makeSlot('a1-idle.mp4'),
      thinking: makeSlot('a1-thinking.mp4'),
      poke: makeSlot('a1-poke.mp4'),
      happy: makeSlot('a1-happy.mp4'),
    }

    expect(resolveCompanionMotion(slots, 'poke')).toMatchObject({
      url: 'karo-media://companions/a1-poke.mp4',
      resolvedSlot: 'poke',
      loop: false,
    })
    expect(resolveCompanionMotion(slots, 'thinking')).toMatchObject({
      url: 'karo-media://companions/a1-thinking.mp4',
      resolvedSlot: 'thinking',
      loop: true,
    })
    expect(resolveCompanionMotion(slots, 'happy')).toMatchObject({
      url: 'karo-media://companions/a1-happy.mp4',
      resolvedSlot: 'happy',
      loop: true,
    })
  })

  it('falls back from poke to happy when poke is absent but happy exists', () => {
    const slots: CompanionMediaSlots = {
      idle: makeSlot('a2-idle.mp4'),
      happy: makeSlot('a2-happy.mp4'),
    }
    expect(resolveCompanionMotion(slots, 'poke')).toMatchObject({
      url: 'karo-media://companions/a2-happy.mp4',
      resolvedSlot: 'happy',
      loop: true,
    })
  })

  it('clamps and applies per-slot playback rates cleanly', () => {
    expect(clampPlaybackRate(0.1)).toBe(0.5)
    expect(clampPlaybackRate(9)).toBe(2.5)
    expect(clampPlaybackRate(Number.NaN)).toBe(1)
    expect(clampPlaybackRate(1.45)).toBe(1.45)

    const slots: CompanionMediaSlots = {
      idle: makeSlot('a1-idle.mp4'),
      poke: makeSlot('a1-poke.mp4'),
    }
    expect(resolveCompanionMotion(slots, 'idle', { idle: 1.5 }).playbackRate).toBe(1.5)
    expect(resolveCompanionMotion(slots, 'thinking', { idle: 1.4, thinking: 1.8 }).playbackRate).toBe(1.4)
    expect(resolveCompanionMotion(slots, 'poke', { idle: 1.2, poke: 1.75 }).playbackRate).toBe(1.75)
  })

  it('propagates parsed GIF durationMs for exact one-shot poke auto-return', () => {
    const slots: CompanionMediaSlots = {
      idle: { ...makeSlot('a1-idle.gif', 'image'), durationMs: 3000 },
      poke: { ...makeSlot('a1-poke.gif', 'image'), durationMs: 2400 },
    }
    expect(resolveCompanionMotion(slots, 'poke')).toMatchObject({
      resolvedSlot: 'poke',
      loop: false,
      durationMs: 2400,
    })
  })

  it('computes exact GIF one-shot timeout and integer-loop preview durations', () => {
    expect(resolveGifOneShotTimeoutMs(3000)).toBe(2880)
    expect(resolveGifOneShotTimeoutMs(null)).toBe(3380)
    expect(resolveGifOneShotTimeoutMs(400)).toBe(320)
    expect(resolvePreviewDurationMs(3000)).toBe(6000)
    expect(resolvePreviewDurationMs(5000)).toBe(5000)
    expect(resolvePreviewDurationMs(undefined)).toBe(5500)
  })
})
