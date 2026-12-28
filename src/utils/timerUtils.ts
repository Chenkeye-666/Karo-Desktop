export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

export function formatDurationHuman(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  const m = Math.floor(safe / 60)
  const h = Math.floor(m / 60)
  const rm = m % 60
  if (h > 0) return `${h}h ${rm}m`
  if (m > 0) return `${m} 分钟`
  return `${safe} 秒`
}

export function toTimeInputValue(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function resolveCountdownTarget(timeStr: string, baseNow: Date) {
  const match = /^(\d{2}):(\d{2})$/.exec(timeStr.trim())
  if (!match) {
    return { target: baseNow, diffSec: 0, isTomorrow: false, valid: false, error: '请选择有效截止时间' }
  }
  const hh = Number(match[1])
  const mm = Number(match[2])
  if (hh > 23 || mm > 59) {
    return { target: baseNow, diffSec: 0, isTomorrow: false, valid: false, error: '请选择有效截止时间' }
  }
  const candidate = new Date(baseNow.getTime())
  candidate.setHours(hh, mm, 0, 0)
  let isTomorrow = false
  if (candidate.getTime() <= baseNow.getTime() + 30_000) {
    candidate.setDate(candidate.getDate() + 1)
    isTomorrow = true
  }
  const diffSec = Math.floor((candidate.getTime() - baseNow.getTime()) / 1000)
  if (diffSec > 12 * 3600 - 10) {
    return { target: candidate, diffSec, isTomorrow, valid: false, error: '倒计时跨度不能超过 12 小时' }
  }
  if (diffSec < 60) {
    return { target: candidate, diffSec, isTomorrow, valid: false, error: '截止时刻需至少晚于当前 1 分钟' }
  }
  return { target: candidate, diffSec, isTomorrow, valid: true, error: null }
}
