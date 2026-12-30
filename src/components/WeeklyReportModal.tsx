import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  Download,
  Flame,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { api } from '../api/client'
import { EASE_SMOOTH, SPRING_SNAPPY } from '../constants/motion'
import { getSubjectColor } from '../constants/subjects'
import type { LosWeeklyReport } from '../types/api'
import type { CompanionBrief } from './LosDispatchUI'
import { BorderBeam, MagicCard, NumberTicker } from './MagicEffects'

interface WeeklyReportModalProps {
  open: boolean
  onClose: () => void
  companion: CompanionBrief
  companionStyle?: string
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
}

interface CachedAiLetter {
  fingerprint: string
  letter: LosWeeklyReport['companion_letter']
}

function buildReportFingerprint(report: LosWeeklyReport): string {
  const weakKey = report.subjects.weak_subjects.map((w) => `${w.subject}:${w.pending_wrongs}`).join(',')
  return [
    report.focus.total_min,
    report.focus.sessions_count,
    report.focus.active_days,
    report.flashcards.reviewed_this_week,
    report.flashcards.due_now,
    report.activity.wrongs_mastered,
    report.activity.notes_created,
    weakKey,
  ].join('|')
}

function letterCacheKey(startDate: string, companionName: string): string {
  return `xingye_weekly_ai_letter_v1:${startDate}:${companionName}`
}

function readCachedAiLetter(
  startDate: string,
  companionName: string,
  fingerprint: string
): LosWeeklyReport['companion_letter'] | null {
  try {
    const raw = window.localStorage.getItem(letterCacheKey(startDate, companionName))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CachedAiLetter>
    if (parsed?.fingerprint === fingerprint && parsed.letter?.ai_generated && parsed.letter.body) {
      return parsed.letter
    }
  } catch {
    // ignore storage errors
  }
  return null
}

function writeCachedAiLetter(
  startDate: string,
  companionName: string,
  fingerprint: string,
  letter: LosWeeklyReport['companion_letter']
): void {
  if (!letter.ai_generated || !letter.body) return
  try {
    const payload: CachedAiLetter = { fingerprint, letter }
    window.localStorage.setItem(letterCacheKey(startDate, companionName), JSON.stringify(payload))
  } catch {
    // ignore storage quota errors
  }
}

function wrapChineseLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const ch of text) {
    if (ch === '\n') {
      lines.push(line)
      line = ''
      continue
    }
    const next = line + ch
    if (ctx.measureText(next).width > maxWidth && line.length > 0) {
      lines.push(line)
      line = ch
    } else {
      line = next
    }
  }
  if (line) lines.push(line)
  return lines
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

async function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  if (!src) return null
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

function readPosterThemeTokens() {
  const st = getComputedStyle(document.documentElement)
  const pick = (name: string, fallback: string) => st.getPropertyValue(name).trim() || fallback
  const themeId = document.documentElement.getAttribute('data-theme') || 'espresso'
  const isLight = themeId === 'light' || themeId === 'cuphead'
  const curveGold =
    themeId === 'cuphead'
      ? '#c27d32'
      : themeId === 'light'
        ? '#b87a2a'
        : themeId === 'rose'
          ? '#f09bb0'
          : themeId === 'twilight'
            ? '#dfc08d'
            : pick('--gold', '#daa364')
  return {
    isLight,
    bgApp: pick('--bg-app', isLight ? '#f5f1e8' : '#15110f'),
    bgCard: pick('--bg-card', isLight ? '#fffdf9' : '#221c18'),
    border: pick('--border', isLight ? 'rgba(60,42,24,0.16)' : 'rgba(255,255,255,0.1)'),
    accent: pick('--accent', '#daa364'),
    curve: curveGold,
    dueDot:
      themeId === 'cuphead'
        ? '#c8503d'
        : themeId === 'light'
          ? '#c9563c'
          : themeId === 'rose'
            ? '#fff0f3'
            : pick('--danger', '#e07a68'),
    danger: pick('--danger', '#e07a68'),
    textPrimary: pick('--text-primary', isLight ? '#24201a' : '#f3ebe0'),
    textSecondary: pick('--text-secondary', isLight ? '#665a4d' : '#b2a494'),
    textMuted: pick('--text-muted', isLight ? '#8a7c6c' : '#85786a'),
  }
}

async function renderWeeklyPosterDataUrl(
  report: LosWeeklyReport,
  companion: CompanionBrief
): Promise<string> {
  const W = 1080
  const H = 1480
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 不可用')

  const t = readPosterThemeTokens()
  const pad = 54
  const innerW = W - pad * 2
  const fontSerif = '"Georgia", "Source Han Serif SC", "Songti SC", "Microsoft YaHei", serif'
  const fontSans = '"Microsoft YaHei", "PingFang SC", system-ui, sans-serif'

  // Theme-adaptive editorial paper/night background
  ctx.fillStyle = t.bgApp
  ctx.fillRect(0, 0, W, H)

  const glow = ctx.createRadialGradient(W * 0.85, 110, 20, W * 0.85, 110, 440)
  glow.addColorStop(0, t.isLight ? 'rgba(184, 122, 42, 0.12)' : 'rgba(218, 163, 100, 0.18)')
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)

  // Editorial Masthead
  ctx.fillStyle = t.curve
  ctx.font = `600 18px ${fontSans}`
  ctx.fillText(`WEEKLY JOURNAL  ·  ${report.period.label}`, pad, 78)

  ctx.fillStyle = t.textPrimary
  ctx.font = `700 46px ${fontSerif}`
  ctx.fillText('本周书房手记', pad, 136)

  ctx.strokeStyle = t.border
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(pad, 164)
  ctx.lineTo(W - pad, 164)
  ctx.stroke()

  // Row 1 Asymmetric Bento: Left Focus Hero (560px) | Right Companion Letter (390px)
  const row1Y = 192
  const row1H = 540
  const gap = 22
  const left1W = 562
  const right1W = innerW - left1W - gap

  // Card 1: Focus Hero + 7d Bar Chart
  roundRectPath(ctx, pad, row1Y, left1W, row1H, 26)
  ctx.fillStyle = t.bgCard
  ctx.fill()
  ctx.strokeStyle = t.border
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = t.textMuted
  ctx.font = `500 19px ${fontSans}`
  ctx.fillText('本周沉浸专注', pad + 32, row1Y + 48)

  ctx.fillStyle = t.textPrimary
  ctx.font = `800 68px ${fontSans}`
  const minText = `${report.focus.total_min}`
  ctx.fillText(minText, pad + 32, row1Y + 124)
  const minW = ctx.measureText(minText).width
  ctx.fillStyle = t.textSecondary
  ctx.font = `600 24px ${fontSans}`
  ctx.fillText('分钟', pad + 42 + minW, row1Y + 120)

  const deltaLabel =
    report.focus.delta_pct === null
      ? '新周期起步'
      : report.focus.delta_pct >= 0
        ? `↗ 较上周 +${report.focus.delta_pct}%`
        : `↘ 较上周 ${report.focus.delta_pct}%`
  ctx.fillStyle = t.accent
  ctx.font = `600 19px ${fontSans}`
  ctx.fillText(
    `${deltaLabel}  ·  活跃 ${report.focus.active_days}/7 天  ·  ${report.focus.sessions_count} 轮`,
    pad + 32,
    row1Y + 164
  )

  const maxMin = Math.max(30, ...report.focus.daily_trend.map((d) => d.minutes))
  const barBaseY = row1Y + 462
  const barMaxH = 228
  const colW = (left1W - 64) / 7
  const peakDay = report.focus.best_day?.date
  report.focus.daily_trend.forEach((d, idx) => {
    const cx = pad + 32 + idx * colW + colW / 2
    const bw = 42
    const bh = Math.max(10, (d.minutes / maxMin) * barMaxH)
    const bx = cx - bw / 2
    const by = barBaseY - bh
    const isPeak = d.date === peakDay && d.minutes > 0

    roundRectPath(ctx, bx, by, bw, bh, 11)
    ctx.fillStyle = d.minutes === 0 ? t.border : isPeak ? t.accent : t.isLight ? 'rgba(184,122,42,0.55)' : 'rgba(218,163,100,0.58)'
    ctx.fill()

    ctx.textAlign = 'center'
    if (d.minutes > 0) {
      ctx.fillStyle = isPeak ? t.accent : t.textSecondary
      ctx.font = `600 17px ${fontSans}`
      ctx.fillText(`${d.minutes}`, cx, by - 12)
    }
    ctx.fillStyle = t.textMuted
    ctx.font = `500 18px ${fontSans}`
    ctx.fillText(d.weekday_label, cx, barBaseY + 34)
  })
  ctx.textAlign = 'left'

  // Card 2: Companion Handwritten Letter Hero
  const r1X = pad + left1W + gap
  roundRectPath(ctx, r1X, row1Y, right1W, row1H, 26)
  ctx.fillStyle = t.bgCard
  ctx.fill()
  ctx.strokeStyle = t.accent
  ctx.lineWidth = 1.8
  ctx.stroke()

  const avatarImg = await loadImageSafe(companion.avatar || companion.portrait)
  const avSize = 78
  const avX = r1X + 28
  const avY = row1Y + 30
  ctx.save()
  ctx.beginPath()
  ctx.arc(avX + avSize / 2, avY + avSize / 2, avSize / 2, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  if (avatarImg) {
    const ratio = Math.max(avSize / avatarImg.width, avSize / avatarImg.height)
    const dw = avatarImg.width * ratio
    const dh = avatarImg.height * ratio
    const isSquareAvatar = Math.abs(avatarImg.width - avatarImg.height) <= 8
    const dy = isSquareAvatar ? avY + (avSize - dh) / 2 : avY - (dh - avSize) * 0.14
    ctx.drawImage(avatarImg, avX + (avSize - dw) / 2, dy, dw, dh)
  } else {
    ctx.fillStyle = t.accent
    ctx.fillRect(avX, avY, avSize, avSize)
  }
  ctx.restore()
  ctx.strokeStyle = t.accent
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.arc(avX + avSize / 2, avY + avSize / 2, avSize / 2, 0, Math.PI * 2)
  ctx.stroke()

  ctx.fillStyle = t.textPrimary
  ctx.font = `700 24px ${fontSans}`
  ctx.fillText(companion.name, avX + avSize + 18, avY + 34)
  ctx.fillStyle = t.accent
  ctx.font = `600 16px ${fontSans}`
  ctx.fillText(report.companion_letter.ai_generated ? '✦ AI 亲笔周记' : '✦ 本周伴学寄语', avX + avSize + 18, avY + 62)

  ctx.fillStyle = t.textPrimary
  ctx.font = `400 21px ${fontSans}`
  const letterLines = wrapChineseLines(ctx, report.companion_letter.body, right1W - 56).slice(0, 7)
  letterLines.forEach((ln, idx) => {
    ctx.fillText(ln, r1X + 28, row1Y + 158 + idx * 34)
  })

  ctx.strokeStyle = t.border
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(r1X + 28, row1Y + 412)
  ctx.lineTo(r1X + right1W - 28, row1Y + 412)
  ctx.stroke()

  ctx.fillStyle = t.textSecondary
  ctx.font = `500 16px ${fontSans}`
  report.companion_letter.tips.slice(0, 2).forEach((tip, idx) => {
    const tLines = wrapChineseLines(ctx, `✦ ${tip}`, right1W - 56).slice(0, 2)
    tLines.forEach((tl, j) => {
      ctx.fillText(tl, r1X + 28, row1Y + 444 + idx * 48 + j * 22)
    })
  })

  // Row 2 Asymmetric Bento: Left Forgetting Curve (510px) | Right Subject & Footprints (440px)
  const row2Y = row1Y + row1H + gap
  const row2H = 590
  const left2W = 512
  const right2W = innerW - left2W - gap

  // Card 3: SM-2 Forgetting Curve
  roundRectPath(ctx, pad, row2Y, left2W, row2H, 26)
  ctx.fillStyle = t.bgCard
  ctx.fill()
  ctx.strokeStyle = t.border
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = t.textMuted
  ctx.font = `500 19px ${fontSans}`
  ctx.fillText('SM-2 记忆保持曲线（未来 7 天）', pad + 30, row2Y + 48)

  ctx.fillStyle = t.curve
  ctx.font = `800 56px ${fontSans}`
  ctx.fillText(`${report.flashcards.retention_rate}%`, pad + 30, row2Y + 114)
  ctx.fillStyle = t.textSecondary
  ctx.font = `500 18px ${fontSans}`
  ctx.fillText(
    `本周复习 ${report.flashcards.reviewed_this_week} 次 · 待复习 ${report.flashcards.due_now} 张 · 均难度 ${report.flashcards.avg_ease}`,
    pad + 30,
    row2Y + 150
  )

  const curve = report.flashcards.forgetting_curve
  const cLeft = pad + 42
  const cW = left2W - 84
  const cTop = row2Y + 205
  const cH = 290
  ctx.strokeStyle = t.border
  ctx.lineWidth = 1
  for (const pct of [100, 60, 20]) {
    const gy = cTop + cH * (1 - pct / 100)
    ctx.beginPath()
    ctx.moveTo(cLeft, gy)
    ctx.lineTo(cLeft + cW, gy)
    ctx.stroke()
  }

  // Smooth warm gold fill under curve
  ctx.beginPath()
  curve.forEach((pt, i) => {
    const px = cLeft + (i / 6) * cW
    const py = cTop + cH * (1 - pt.estimated_retention_pct / 100)
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  })
  ctx.lineTo(cLeft + cW, cTop + cH)
  ctx.lineTo(cLeft, cTop + cH)
  ctx.closePath()
  const areaGrad = ctx.createLinearGradient(0, cTop, 0, cTop + cH)
  areaGrad.addColorStop(0, t.isLight ? 'rgba(194, 125, 50, 0.28)' : 'rgba(218, 163, 100, 0.30)')
  areaGrad.addColorStop(0.7, t.isLight ? 'rgba(194, 125, 50, 0.06)' : 'rgba(218, 163, 100, 0.06)')
  areaGrad.addColorStop(1, 'rgba(218, 163, 100, 0.0)')
  ctx.fillStyle = areaGrad
  ctx.fill()

  ctx.beginPath()
  curve.forEach((pt, i) => {
    const px = cLeft + (i / 6) * cW
    const py = cTop + cH * (1 - pt.estimated_retention_pct / 100)
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  })
  ctx.strokeStyle = t.curve
  ctx.lineWidth = 4
  ctx.stroke()

  curve.forEach((pt, i) => {
    const px = cLeft + (i / 6) * cW
    const py = cTop + cH * (1 - pt.estimated_retention_pct / 100)
    ctx.beginPath()
    ctx.arc(px, py, 7, 0, Math.PI * 2)
    ctx.fillStyle = pt.due_count > 0 ? t.dueDot : t.curve
    ctx.fill()
    ctx.textAlign = 'center'
    ctx.fillStyle = t.textPrimary
    ctx.font = `600 16px ${fontSans}`
    ctx.fillText(`${pt.estimated_retention_pct}%`, px, py - 14)
    ctx.fillStyle = t.textMuted
    ctx.font = `500 17px ${fontSans}`
    ctx.fillText(pt.label, px, cTop + cH + 34)
  })
  ctx.textAlign = 'left'

  // Card 4: Subject Focus + Editorial Footprint Strip
  const r2X = pad + left2W + gap
  roundRectPath(ctx, r2X, row2Y, right2W, row2H, 26)
  ctx.fillStyle = t.bgCard
  ctx.fill()
  ctx.strokeStyle = t.border
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = t.textMuted
  ctx.font = `500 19px ${fontSans}`
  ctx.fillText('学科投入与薄弱诊断', r2X + 30, row2Y + 48)

  const subs = report.subjects.distribution.slice(0, 5)
  if (subs.length === 0) {
    ctx.fillStyle = t.textSecondary
    ctx.font = `400 20px ${fontSans}`
    ctx.fillText('本周暂未记录学科专注。', r2X + 30, row2Y + 130)
  } else {
    subs.forEach((s, i) => {
      const sy = row2Y + 98 + i * 68
      ctx.fillStyle = t.textPrimary
      ctx.font = `600 21px ${fontSans}`
      ctx.fillText(s.subject, r2X + 30, sy)

      ctx.textAlign = 'right'
      ctx.fillStyle = s.wrong_pending > 0 ? t.danger : t.textSecondary
      ctx.font = `500 17px ${fontSans}`
      ctx.fillText(
        `${s.focus_min}m` + (s.wrong_pending > 0 ? ` · 待攻 ${s.wrong_pending} 题` : ''),
        r2X + right2W - 30,
        sy
      )
      ctx.textAlign = 'left'

      roundRectPath(ctx, r2X + 30, sy + 14, right2W - 60, 10, 5)
      ctx.fillStyle = t.border
      ctx.fill()
      const fw = Math.max(14, ((right2W - 60) * Math.max(8, s.share_pct)) / 100)
      roundRectPath(ctx, r2X + 30, sy + 14, fw, 10, 5)
      ctx.fillStyle = getSubjectColor(s.subject)
      ctx.fill()
    })
  }

  // Footprint strip at bottom of Card 4
  const fpY = row2Y + row2H - 118
  ctx.strokeStyle = t.border
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(r2X + 30, fpY)
  ctx.lineTo(r2X + right2W - 30, fpY)
  ctx.stroke()

  const footprints = [
    { lbl: '攻克错题', val: `${report.activity.wrongs_mastered}` },
    { lbl: '沉淀笔记', val: `${report.activity.notes_created}` },
    { lbl: '导入资料', val: `${report.activity.files_uploaded}` },
    { lbl: '宫殿漫步', val: `${report.activity.palace_reviews}` },
  ]
  const fpColW = (right2W - 60) / 4
  footprints.forEach((f, idx) => {
    const fx = r2X + 30 + idx * fpColW
    ctx.fillStyle = t.textPrimary
    ctx.font = `700 32px ${fontSans}`
    ctx.fillText(f.val, fx, fpY + 52)
    ctx.fillStyle = t.textMuted
    ctx.font = `500 16px ${fontSans}`
    ctx.fillText(f.lbl, fx, fpY + 84)
  })

  // Footer
  ctx.fillStyle = t.textMuted
  ctx.font = `500 18px ${fontSans}`
  ctx.fillText('星页 · 私人沉浸式自习室与 AI 伴学空间', pad, H - 44)
  ctx.textAlign = 'right'
  ctx.fillText(report.period.end_date, W - pad, H - 44)

  return canvas.toDataURL('image/png')
}

interface FocusTooltipProps {
  active?: boolean
  payload?: Array<{ payload: { date: string; weekday_label: string; minutes: number; sessions: number } }>
}

function FocusChartTooltip({ active, payload }: FocusTooltipProps) {
  if (!active || !payload?.length) return null
  const row = payload[0].payload
  return (
    <div className="wr-chart-tooltip">
      <div style={{ fontWeight: 700, marginBottom: 3 }}>
        {row.weekday_label} · {row.date.slice(5)}
      </div>
      <div style={{ color: 'var(--accent)', fontWeight: 600 }}>{row.minutes} 分钟专注</div>
      <div className="muted" style={{ fontSize: 11 }}>
        完成 {row.sessions} 轮学习
      </div>
    </div>
  )
}

interface CurveTooltipProps {
  active?: boolean
  payload?: Array<{ payload: { label: string; estimated_retention_pct: number; due_count: number } }>
}

function CurveChartTooltip({ active, payload }: CurveTooltipProps) {
  if (!active || !payload?.length) return null
  const row = payload[0].payload
  return (
    <div className="wr-chart-tooltip">
      <div style={{ fontWeight: 700, marginBottom: 3 }}>{row.label}</div>
      <div style={{ color: 'var(--wr-curve)', fontWeight: 600 }}>预计记忆保持率 {row.estimated_retention_pct}%</div>
      <div className="muted" style={{ fontSize: 11 }}>
        {row.due_count > 0 ? `当天到期 ${row.due_count} 张闪卡` : '当天无到期复盘压力'}
      </div>
    </div>
  )
}

export function WeeklyReportModal({
  open,
  onClose,
  companion,
  companionStyle = '',
  onToast,
}: WeeklyReportModalProps) {
  const uid = useId().replace(/:/g, '')
  const [weekOffset, setWeekOffset] = useState(0)
  const [report, setReport] = useState<LosWeeklyReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const reqSeqRef = useRef(0)
  const fallbackAttemptedRef = useRef<Set<string>>(new Set())

  const effectiveStyle = companionStyle || companion.style || ''

  const fetchAiLetter = useCallback(
    async (offset: number, baseReport: LosWeeklyReport, seq: number, force = false) => {
      const fp = buildReportFingerprint(baseReport)
      const cacheId = `${baseReport.period.start_date}:${companion.name}:${fp}`
      if (!force && fallbackAttemptedRef.current.has(cacheId)) return

      setAiLoading(true)
      try {
        const aiRes = await api.getLosWeeklyReport({
          week_offset: offset,
          include_ai: true,
          companion_name: companion.name,
          companion_style: effectiveStyle,
        })
        if (reqSeqRef.current !== seq) return
        if (aiRes.companion_letter.ai_generated) {
          writeCachedAiLetter(aiRes.period.start_date, companion.name, fp, aiRes.companion_letter)
          setReport(aiRes)
        } else {
          fallbackAttemptedRef.current.add(cacheId)
          if (force) {
            onToast('未检测到可用 AI 模型或暂时不可达，已保留本周数据寄语', 'info')
          }
        }
      } catch (err) {
        if (reqSeqRef.current === seq && force) {
          onToast(err instanceof Error ? err.message : '生成 AI 寄语失败，已保留当前寄语', 'error')
        }
      } finally {
        if (reqSeqRef.current === seq) {
          setAiLoading(false)
        }
      }
    },
    [companion.name, effectiveStyle, onToast]
  )

  const fetchReport = useCallback(
    async (offset: number, forceRegenerateAi = false) => {
      const seq = ++reqSeqRef.current
      if (forceRegenerateAi && report && report.period.week_offset === offset) {
        await fetchAiLetter(offset, report, seq, true)
        return
      }

      setLoading(true)
      setAiLoading(false)
      try {
        const baseRes = await api.getLosWeeklyReport({
          week_offset: offset,
          include_ai: false,
          companion_name: companion.name,
          companion_style: effectiveStyle,
        })
        if (reqSeqRef.current !== seq) return

        if (offset === 0) {
          try {
            window.localStorage.setItem(`xingye_weekly_report_seen_${baseRes.period.start_date}`, '1')
          } catch {
            // ignore
          }
        }

        const fp = buildReportFingerprint(baseRes)
        const cached = !forceRegenerateAi
          ? readCachedAiLetter(baseRes.period.start_date, companion.name, fp)
          : null

        if (cached) {
          setReport({ ...baseRes, companion_letter: cached })
          setLoading(false)
          return
        }

        setReport(baseRes)
        setLoading(false)
        void fetchAiLetter(offset, baseRes, seq, forceRegenerateAi)
      } catch (err) {
        if (reqSeqRef.current === seq) {
          setLoading(false)
          onToast(err instanceof Error ? err.message : '加载学习周报失败', 'error')
        }
      }
    },
    [companion.name, effectiveStyle, fetchAiLetter, onToast, report]
  )

  useEffect(() => {
    if (!open) return
    void fetchReport(weekOffset, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, weekOffset, companion.name, effectiveStyle])

  async function handleExportImage() {
    if (!report || exporting) return
    setExporting(true)
    try {
      const dataUrl = await renderWeeklyPosterDataUrl(report, companion)
      const filename = `星页书房手记-${report.period.start_date}.png`
      if (window.karoDesktop) {
        const saved = await window.karoDesktop.savePngFile(filename, dataUrl)
        if (!saved.canceled && saved.path) {
          onToast('周报高清长图已保存', 'success')
        }
      } else {
        const link = document.createElement('a')
        link.href = dataUrl
        link.download = filename
        link.click()
        onToast('已下载周报高清图片', 'success')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导出图片失败', 'error')
    } finally {
      setExporting(false)
    }
  }

  const peakDate = report?.focus.best_day?.date

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="wr-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: EASE_SMOOTH }}
          onClick={onClose}
        >
          <motion.div
            className="wr-shell"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.22, ease: EASE_SMOOTH }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* 杂志风卷首标题栏 */}
            <div className="wr-masthead">
              <div>
                <div className="wr-eyebrow">
                  WEEKLY JOURNAL · {report ? report.period.label : '正在翻阅书房记录'}
                </div>
                <h2 className="wr-title">本周书房手记</h2>
              </div>

              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <div className="wr-segment" role="tablist" aria-label="切换周报周期">
                  {[
                    { offset: 0, label: '本周' },
                    { offset: -1, label: '上周' },
                    { offset: -2, label: '两周前' },
                  ].map((opt) => {
                    const active = weekOffset === opt.offset
                    return (
                      <button
                        key={opt.offset}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`wr-segment-btn ${active ? 'is-active' : ''}`}
                        onClick={() => setWeekOffset(opt.offset)}
                      >
                        {active && (
                          <motion.span
                            layoutId="wr-week-pill"
                            className="wr-segment-pill"
                            transition={SPRING_SNAPPY}
                          />
                        )}
                        {opt.label}
                      </button>
                    )
                  })}
                </div>

                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={loading || aiLoading || !report}
                  onClick={() => void fetchReport(weekOffset, true)}
                  title="忽略本地缓存，让学伴重新亲笔写一段寄语"
                >
                  <RefreshCw size={13} className={aiLoading ? 'spin' : ''} />
                  {aiLoading ? '撰写中…' : '重写寄语'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary btn-shimmer"
                  disabled={!report || exporting}
                  onClick={() => void handleExportImage()}
                >
                  <Download size={13} />
                  {exporting ? '绘制中…' : '导出长图'}
                </button>
                <button
                  type="button"
                  className="wr-close-btn"
                  onClick={onClose}
                  aria-label="关闭周报"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {loading && !report ? (
              <div className="muted" style={{ textAlign: 'center', padding: '72px 0', fontSize: 13.5 }}>
                正在整理本周专注、错题与记忆曲线…
              </div>
            ) : report ? (
              <>
                {/* Row 1: 非对称 Hero Bento（左：专注主卡 + Recharts 柱状图 ｜ 右：学伴手写寄语 + BorderBeam） */}
                <div className="wr-bento-top">
                  <motion.div
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.34, delay: 0.04, ease: EASE_SMOOTH }}
                  >
                    <MagicCard>
                      <div className="wr-card-pad">
                        <div className="between" style={{ alignItems: 'flex-start', gap: 10 }}>
                          <div>
                            <div className="muted" style={{ fontSize: 12, fontWeight: 500 }}>本周沉浸专注</div>
                            <div className="row" style={{ alignItems: 'baseline', gap: 8, marginTop: 6 }}>
                              <NumberTicker value={report.focus.total_min} className="wr-hero-num" />
                              <span className="muted" style={{ fontSize: 14, fontWeight: 600 }}>分钟</span>
                              {report.focus.delta_pct !== null && (
                                <span
                                  className={`badge ${report.focus.delta_pct >= 0 ? 'badge-gold' : ''}`}
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}
                                >
                                  {report.focus.delta_pct >= 0 ? (
                                    <ArrowUpRight size={12} />
                                  ) : (
                                    <ArrowDownRight size={12} />
                                  )}
                                  {report.focus.delta_pct >= 0 ? `+${report.focus.delta_pct}%` : `${report.focus.delta_pct}%`}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="col" style={{ alignItems: 'flex-end', gap: 4 }}>
                            <span className="wr-gold-pill">
                              <Flame size={12} /> 活跃 {report.focus.active_days}/7 天
                            </span>
                            <span className="muted" style={{ fontSize: 11.5 }}>
                              共 {report.focus.sessions_count} 轮
                              {report.focus.best_day
                                ? ` · 峰值 ${report.focus.best_day.weekday_label} ${report.focus.best_day.minutes}m`
                                : ''}
                            </span>
                          </div>
                        </div>

                        <div style={{ position: 'relative', width: '100%', height: 174 }}>
                          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 460, height: 174 }}>
                            <BarChart
                              data={report.focus.daily_trend}
                              margin={{ top: 10, right: 8, left: 2, bottom: 2 }}
                              barCategoryGap="28%"
                            >
                              <defs>
                                <linearGradient id={`wrBarPeak-${uid}`} x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%" stopColor="var(--wr-curve)" stopOpacity={1} />
                                  <stop offset="100%" stopColor="var(--wr-curve)" stopOpacity={0.32} />
                                </linearGradient>
                                <linearGradient id={`wrBarNorm-${uid}`} x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%" stopColor="var(--wr-curve)" stopOpacity={0.76} />
                                  <stop offset="100%" stopColor="var(--wr-curve)" stopOpacity={0.18} />
                                </linearGradient>
                              </defs>
                              <CartesianGrid strokeDasharray="3 5" vertical={false} stroke="var(--border-subtle)" />
                              <XAxis
                                dataKey="weekday_label"
                                axisLine={false}
                                tickLine={false}
                                dy={4}
                                tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }}
                              />
                              <YAxis
                                axisLine={false}
                                tickLine={false}
                                domain={report.focus.total_min === 0 ? [0, 60] : [0, 'auto']}
                                ticks={report.focus.total_min === 0 ? [0, 30, 60] : undefined}
                                tick={{ fill: 'var(--text-muted)', fontSize: 10.5 }}
                                tickFormatter={(v: number) => `${v}m`}
                                width={40}
                              />
                              <Tooltip
                                cursor={{ fill: 'var(--wr-curve-soft)', radius: 8 }}
                                content={<FocusChartTooltip />}
                              />
                              <Bar dataKey="minutes" radius={[9, 9, 4, 4]} maxBarSize={34} isAnimationActive>
                                {report.focus.daily_trend.map((entry) => (
                                  <Cell
                                    key={entry.date}
                                    fill={
                                      entry.minutes === 0
                                        ? 'var(--border)'
                                        : entry.date === peakDate
                                          ? `url(#wrBarPeak-${uid})`
                                          : `url(#wrBarNorm-${uid})`
                                    }
                                  />
                                ))}
                              </Bar>
                            </BarChart>
                          </ResponsiveContainer>
                          {report.focus.total_min === 0 && (
                            <div className="wr-empty-chart-hint">
                              <span>开启一轮专注，这里就会记录你的 7 日曲线</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </MagicCard>
                  </motion.div>

                  <motion.div
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.34, delay: 0.1, ease: EASE_SMOOTH }}
                  >
                    <MagicCard className="wr-letter-card" spotlightColor="var(--wr-curve-soft)" style={{ height: '100%' }}>
                      <span aria-hidden="true" className="wr-letter-tape" />
                      <BorderBeam active durationSec={10} borderRadius={20} />
                      <span aria-hidden="true" className="wr-quote-mark">“</span>
                      <div className="wr-card-pad" style={{ height: '100%', justifyContent: 'space-between' }}>
                        <div className="col" style={{ gap: 14 }}>
                          <div className="row" style={{ gap: 12 }}>
                            <img
                              src={companion.avatar || companion.portrait}
                              alt={companion.name}
                              decoding="sync"
                              className="wr-companion-avatar"
                            />
                            <div>
                              <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                                <strong style={{ fontSize: 15 }}>{companion.name}</strong>
                                {aiLoading ? (
                                  <span className="wr-gold-pill">
                                    <Sparkles size={10} /> 正在亲笔撰写…
                                  </span>
                                ) : report.companion_letter.ai_generated ? (
                                  <span className="wr-gold-pill">
                                    <Sparkles size={10} /> AI 亲笔
                                  </span>
                                ) : (
                                  <span className="wr-soft-pill">本周手记</span>
                                )}
                              </div>
                              <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                                {report.companion_letter.headline}
                              </div>
                            </div>
                          </div>

                          <div className="wr-letter-body">{report.companion_letter.body}</div>
                        </div>

                        {report.companion_letter.tips.length > 0 && (
                          <div
                            className="col"
                            style={{
                              gap: 6,
                              paddingTop: 12,
                              borderTop: '1px dashed var(--border)',
                            }}
                          >
                            {report.companion_letter.tips.slice(0, 2).map((tip, idx) => (
                              <div key={idx} className="muted" style={{ fontSize: 12, lineHeight: 1.55 }}>
                                <span style={{ color: 'var(--wr-curve)', marginRight: 6 }}>✦</span>
                                {tip}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </MagicCard>
                  </motion.div>
                </div>

                {/* Row 2: 非对称洞察 Bento（左：SM-2 遗忘曲线 Recharts AreaChart ｜ 右：学科彩色条 + 足迹印记） */}
                <div className="wr-bento-bottom">
                  <motion.div
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.34, delay: 0.16, ease: EASE_SMOOTH }}
                  >
                    <MagicCard spotlightColor="var(--wr-curve-soft)">
                      <div className="wr-card-pad">
                        <div className="between" style={{ alignItems: 'flex-start', gap: 10 }}>
                          <div>
                            <div className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                              SM-2 闪卡记忆保持率 · 未来 7 天预测
                            </div>
                            <div className="row" style={{ alignItems: 'baseline', gap: 8, marginTop: 4 }}>
                              <NumberTicker
                                value={report.flashcards.retention_rate}
                                format={(v) => `${Math.round(v)}%`}
                                style={{ fontSize: 30, fontWeight: 800, color: 'var(--wr-curve)', lineHeight: 1 }}
                              />
                              <span className="muted" style={{ fontSize: 12 }}>
                                本周复习 {report.flashcards.reviewed_this_week} 次 · 待复习 {report.flashcards.due_now} 张
                              </span>
                            </div>
                          </div>
                          <div className="col" style={{ alignItems: 'flex-end', gap: 4 }}>
                            <span className="wr-soft-pill">均难度 {report.flashcards.avg_ease}</span>
                            <span className="row muted" style={{ fontSize: 10.5, gap: 5 }}>
                              <span
                                style={{
                                  width: 7,
                                  height: 7,
                                  borderRadius: '50%',
                                  background: 'var(--wr-due-dot)',
                                  boxShadow: '0 0 0 3px var(--wr-curve-soft)',
                                  display: 'inline-block',
                                }}
                              />
                              到期复习日
                            </span>
                          </div>
                        </div>

                        <div style={{ width: '100%', height: 170 }}>
                          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 420, height: 170 }}>
                            <AreaChart
                              data={report.flashcards.forgetting_curve}
                              margin={{ top: 14, right: 16, left: 2, bottom: 2 }}
                            >
                              <defs>
                                <linearGradient id={`wrCurveFill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%" stopColor="var(--wr-curve)" stopOpacity={0.28} />
                                  <stop offset="48%" stopColor="var(--wr-curve)" stopOpacity={0.12} />
                                  <stop offset="82%" stopColor="var(--wr-curve)" stopOpacity={0.03} />
                                  <stop offset="100%" stopColor="var(--wr-curve)" stopOpacity={0.0} />
                                </linearGradient>
                              </defs>
                              <CartesianGrid strokeDasharray="3 6" vertical={false} stroke="var(--border-subtle)" />
                              <ReferenceLine
                                y={80}
                                stroke="var(--wr-curve)"
                                strokeOpacity={0.38}
                                strokeDasharray="4 4"
                                label={{
                                  value: '巩固线 80%',
                                  position: 'insideTopRight',
                                  fill: 'var(--wr-curve)',
                                  fontSize: 10,
                                  opacity: 0.8,
                                }}
                              />
                              <XAxis
                                dataKey="label"
                                axisLine={false}
                                tickLine={false}
                                dy={6}
                                padding={{ left: 6, right: 6 }}
                                tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                              />
                              <YAxis
                                domain={[0, 100]}
                                ticks={[20, 60, 100]}
                                axisLine={false}
                                tickLine={false}
                                tickFormatter={(v: number) => `${v}%`}
                                tick={{ fill: 'var(--text-muted)', fontSize: 10.5 }}
                                width={40}
                              />
                              <Tooltip
                                cursor={{ stroke: 'var(--wr-curve)', strokeWidth: 1, strokeDasharray: '3 3', strokeOpacity: 0.5 }}
                                content={<CurveChartTooltip />}
                              />
                              <Area
                                type="natural"
                                dataKey="estimated_retention_pct"
                                stroke="var(--wr-curve)"
                                strokeWidth={2.5}
                                strokeLinecap="round"
                                fill={`url(#wrCurveFill-${uid})`}
                                activeDot={{ r: 5.5, fill: 'var(--wr-curve)', stroke: 'var(--bg-card)', strokeWidth: 2.2 }}
                                dot={(dotProps) => {
                                  const { cx, cy, payload, index } = dotProps as {
                                    cx?: number
                                    cy?: number
                                    payload?: { due_count: number }
                                    index?: number
                                  }
                                  if (cx === undefined || cy === undefined) return <g key={index} />
                                  const hasDue = Boolean(payload && payload.due_count > 0)
                                  if (!hasDue) {
                                    return (
                                      <circle
                                        key={index}
                                        cx={cx}
                                        cy={cy}
                                        r={2.8}
                                        fill="var(--bg-card)"
                                        stroke="var(--wr-curve)"
                                        strokeWidth={2}
                                      />
                                    )
                                  }
                                  return (
                                    <g key={index}>
                                      <circle cx={cx} cy={cy} r={8.5} fill="var(--wr-due-dot)" opacity={0.18} />
                                      <circle
                                        cx={cx}
                                        cy={cy}
                                        r={4.2}
                                        fill="var(--wr-due-dot)"
                                        stroke="var(--bg-card)"
                                        strokeWidth={2}
                                      />
                                    </g>
                                  )
                                }}
                              />
                            </AreaChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    </MagicCard>
                  </motion.div>

                  <motion.div
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.34, delay: 0.22, ease: EASE_SMOOTH }}
                  >
                    <MagicCard style={{ height: '100%' }}>
                      <div className="wr-card-pad" style={{ height: '100%' }}>
                        <div className="between">
                          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>学科投入与薄弱诊断</span>
                          {report.subjects.weak_subjects.length > 0 && (
                            <span className="badge badge-danger">
                              重点突破：{report.subjects.weak_subjects[0].subject}
                            </span>
                          )}
                        </div>

                        {report.subjects.distribution.length === 0 ? (
                          <div className="muted" style={{ fontSize: 12.5, padding: '20px 0' }}>
                            本周暂未记录学科专注，开启一轮番茄钟即可点亮分布。
                          </div>
                        ) : (
                          <div className="col" style={{ gap: 10 }}>
                            {report.subjects.distribution.slice(0, 4).map((s, idx) => {
                              const color = getSubjectColor(s.subject)
                              return (
                                <div key={s.subject} className="col" style={{ gap: 5 }}>
                                  <div className="between" style={{ fontSize: 12.5 }}>
                                    <span className="row" style={{ gap: 7, fontWeight: 600 }}>
                                      <span
                                        style={{
                                          width: 8,
                                          height: 8,
                                          borderRadius: '50%',
                                          background: color,
                                          flexShrink: 0,
                                        }}
                                      />
                                      {s.subject}
                                    </span>
                                    <span className="row" style={{ gap: 6, fontSize: 11.5 }}>
                                      <span className="muted">{s.focus_min}m</span>
                                      {s.wrong_pending > 0 && (
                                        <span className="badge badge-danger" style={{ padding: '1px 6px', fontSize: 10.5 }}>
                                          待攻 {s.wrong_pending} 题
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                  <div
                                    style={{
                                      height: 6,
                                      borderRadius: 999,
                                      background: 'var(--bg-input)',
                                      overflow: 'hidden',
                                    }}
                                  >
                                    <motion.div
                                      initial={{ width: 0 }}
                                      animate={{ width: `${Math.max(8, s.share_pct)}%` }}
                                      transition={{ duration: 0.55, delay: 0.12 + idx * 0.06, ease: EASE_SMOOTH }}
                                      style={{
                                        height: '100%',
                                        borderRadius: 999,
                                        background: color,
                                      }}
                                    />
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        )}

                        <div className="wr-footprint-strip">
                          <div className="wr-footprint-cell">
                            <span className="wr-footprint-val">{report.activity.wrongs_mastered}</span>
                            <span className="wr-footprint-lbl">攻克错题</span>
                          </div>
                          <div className="wr-footprint-cell">
                            <span className="wr-footprint-val">{report.activity.notes_created}</span>
                            <span className="wr-footprint-lbl">沉淀笔记</span>
                          </div>
                          <div className="wr-footprint-cell">
                            <span className="wr-footprint-val">{report.activity.files_uploaded}</span>
                            <span className="wr-footprint-lbl">导入资料</span>
                          </div>
                          <div className="wr-footprint-cell">
                            <span className="wr-footprint-val">{report.activity.palace_reviews}</span>
                            <span className="wr-footprint-lbl">宫殿漫步</span>
                          </div>
                        </div>
                      </div>
                    </MagicCard>
                  </motion.div>
                </div>
              </>
            ) : null}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
