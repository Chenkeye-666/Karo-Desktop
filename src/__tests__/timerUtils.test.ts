import { describe, expect, it } from 'vitest'
import {
  formatClock,
  formatDurationHuman,
  resolveCountdownTarget,
  toTimeInputValue,
} from '../utils/timerUtils'

describe('timerUtils', () => {
  it('formats clock strings cleanly for minutes and hours', () => {
    expect(formatClock(0)).toBe('00:00')
    expect(formatClock(-15)).toBe('00:00')
    expect(formatClock(125)).toBe('02:05')
    expect(formatClock(3661)).toBe('01:01:01')
  })

  it('formats human durations for seconds, minutes, and hours', () => {
    expect(formatDurationHuman(45)).toBe('45 秒')
    expect(formatDurationHuman(1500)).toBe('25 分钟')
    expect(formatDurationHuman(5400)).toBe('1h 30m')
  })

  it('resolves same-day and next-day midnight rollover countdown targets', () => {
    const base = new Date(2026, 11, 28, 22, 30, 0)
    expect(toTimeInputValue(base)).toBe('22:30')

    const sameDay = resolveCountdownTarget('23:30', base)
    expect(sameDay.valid).toBe(true)
    expect(sameDay.isTomorrow).toBe(false)
    expect(sameDay.diffSec).toBe(3600)

    const tomorrow = resolveCountdownTarget('00:30', base)
    expect(tomorrow.valid).toBe(true)
    expect(tomorrow.isTomorrow).toBe(true)
    expect(tomorrow.diffSec).toBe(7200)
  })

  it('rejects invalid time strings and durations over 12 hours or under 1 minute', () => {
    const base = new Date(2026, 11, 28, 10, 0, 0)

    expect(resolveCountdownTarget('bad', base).valid).toBe(false)
    expect(resolveCountdownTarget('25:99', base).valid).toBe(false)
    expect(resolveCountdownTarget('22:30', base).valid).toBe(false) // 12.5h > 12h cap
    expect(resolveCountdownTarget('10:00', base).isTomorrow).toBe(true) // rolls to +24h -> >12h rejected
    expect(resolveCountdownTarget('10:00', base).valid).toBe(false)
  })
})
