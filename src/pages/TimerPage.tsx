import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BarChart3,
  Check,
  CheckCircle2,
  Flame,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  Wind,
  X,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { DndStatus } from '../../electron/dndManager'
import type { CustomAudioTrack, CustomWallpaper } from '../../electron/media'
import type { DesktopSettings } from '../../electron/sidecar'
import { api } from '../api/client'
import { AmbientParticles } from '../components/AmbientParticles'
import { FocusAudioDrawer, FocusSceneDrawer, type PlayMode } from '../components/FocusStudioDrawers'
import { type CompanionBrief, LosDispatchCard } from '../components/LosDispatchUI'
import { BorderBeam, NumberTicker, triggerCelebration } from '../components/MagicEffects'
import { SubjectSelect } from '../components/SubjectSelect'
import { WeeklyReportModal } from '../components/WeeklyReportModal'
import {
  AMBIENT_SOUNDS,
  BUILTIN_MUSIC,
  BUILTIN_SCENES,
  type AmbientParticlePreset,
} from '../constants/focusScenes'
import { LOS_DISPATCH_EVENT, type LosDispatchDetail, requestLosRefresh } from '../constants/losDispatch'
import { SPRING_SNAPPY } from '../constants/motion'
import {
  buildSelectableSubjects,
  getSubjectColor,
  loadLastTimerSubject,
  MAX_SUBJECT_LENGTH,
  pickDefaultSubject,
  saveLastTimerSubject,
  UNCATEGORIZED_SUBJECT,
} from '../constants/subjects'
import { ambientAudio, musicAudio } from '../core/focusAudio'
import type {
  LosAdoptionStats,
  LosFeedbackAction,
  LosGuardrailState,
  LosPreferenceProfile,
  LosProfile,
  LosSignal,
  TimerMode,
  TimerMonthStats,
  TimerSession,
  TimerStats,
} from '../types/api'
import {
  formatClock,
  formatDurationHuman,
  resolveCountdownTarget,
  toTimeInputValue,
} from '../utils/timerUtils'

interface TimerPageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  onActiveBadgeChange: (badge: string | null) => void
  immersive: boolean
  onSetImmersive: (enable: boolean) => Promise<void>
  desktopSettings: DesktopSettings
  onUpdateDesktopSettings: (partial: Partial<DesktopSettings>) => void
  userSubjects: string[]
  onAddSubject: (rawName: string) => string | null
  onRemoveSubject: (name: string) => void
  onResetSubjects: () => void
  losSignals: LosSignal[]
  losGuardrail: LosGuardrailState | null
  losAdoption: LosAdoptionStats | null
  losPreference?: LosPreferenceProfile | null
  losEvalBusy: boolean
  losCompanion: CompanionBrief
  onRefreshLosSignals: () => void
  onExecuteLosSignal: (signal: LosSignal) => void
  onFeedbackLosSignal: (signal: LosSignal, action: Exclude<LosFeedbackAction, 'accepted'>) => void
  onOpenSettings: () => void
}

function currentMonthStr(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

const QUICK_MINUTES = [25, 45, 60, 90]

function defaultCountdownTime(): string {
  return toTimeInputValue(new Date(Date.now() + 90 * 60_000))
}

export function TimerPage({
  onToast,
  onActiveBadgeChange,
  immersive,
  onSetImmersive,
  desktopSettings,
  onUpdateDesktopSettings,
  userSubjects,
  onAddSubject,
  onRemoveSubject,
  onResetSubjects,
  losSignals,
  losGuardrail,
  losAdoption,
  losPreference = null,
  losEvalBusy,
  losCompanion,
  onRefreshLosSignals,
  onExecuteLosSignal,
  onFeedbackLosSignal,
  onOpenSettings,
}: TimerPageProps) {
  const [active, setActive] = useState<TimerSession | null>(null)
  const [mode, setMode] = useState<TimerMode>('pomodoro')
  const [subject, setSubject] = useState<string>(() =>
    pickDefaultSubject(userSubjects, loadLastTimerSubject())
  )
  const [addingSubject, setAddingSubject] = useState(false)
  const [newSubjectDraft, setNewSubjectDraft] = useState('')
  const [editingSubjects, setEditingSubjects] = useState(false)
  const newSubjectInputRef = useRef<HTMLInputElement | null>(null)
  const [pomodoroMin, setPomodoroMin] = useState(25)
  const [countdownTime, setCountdownTime] = useState<string>(defaultCountdownTime)

  const selectableSubjects = useMemo(() => buildSelectableSubjects(userSubjects), [userSubjects])

  useEffect(() => {
    if (!selectableSubjects.includes(subject)) {
      const next = pickDefaultSubject(userSubjects)
      setSubject(next)
      saveLastTimerSubject(next)
    }
  }, [selectableSubjects, subject, userSubjects])

  useEffect(() => {
    if (addingSubject) {
      newSubjectInputRef.current?.focus()
    }
  }, [addingSubject])

  const handleSelectSubject = useCallback((next: string) => {
    setSubject(next)
    saveLastTimerSubject(next)
  }, [])

  const handleCommitNewSubject = useCallback(() => {
    const added = onAddSubject(newSubjectDraft)
    if (added) {
      handleSelectSubject(added)
      setNewSubjectDraft('')
      setAddingSubject(false)
    } else {
      newSubjectInputRef.current?.focus()
    }
  }, [handleSelectSubject, newSubjectDraft, onAddSubject])

  const [stats, setStats] = useState<TimerStats | null>(null)
  const [monthStats, setMonthStats] = useState<TimerMonthStats | null>(null)
  const [month, setMonth] = useState(currentMonthStr())
  const [filterSubject, setFilterSubject] = useState('')
  const [history, setHistory] = useState<TimerSession[]>([])
  const [losProfile, setLosProfile] = useState<LosProfile | null>(null)
  const [rightTab, setRightTab] = useState<'suggestions' | 'history' | 'status'>('suggestions')
  const [losBusy, setLosBusy] = useState(false)
  const [weeklyReportOpen, setWeeklyReportOpen] = useState(false)
  const [sundayReportBadge, setSundayReportBadge] = useState(() => {
    try {
      const now = new Date()
      if (now.getDay() !== 0) return false
      const monday = new Date(now)
      monday.setDate(now.getDate() - 6)
      const key = `xingye_weekly_report_seen_${monday.toISOString().slice(0, 10)}`
      return !window.localStorage.getItem(key)
    } catch {
      return false
    }
  })

  const [nowTick, setNowTick] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const autoSettledIdRef = useRef<number | null>(null)

  // Focus Study Room Studio State
  const [sceneDrawerOpen, setSceneDrawerOpen] = useState(false)
  const [audioDrawerOpen, setAudioDrawerOpen] = useState(false)
  const [customWallpapers, setCustomWallpapers] = useState<CustomWallpaper[]>([])
  const [customTracks, setCustomTracks] = useState<CustomAudioTrack[]>([])
  const [selectedSceneId, setSelectedSceneId] = useState<string>(desktopSettings.focusSceneId || 'sanctuary')

  const [ambientId, setAmbientId] = useState<string>(desktopSettings.focusAmbientId || 'none')
  const [ambientVol, setAmbientVol] = useState<number>(desktopSettings.focusAmbientVolume ?? 0.45)

  const [activeTrackId, setActiveTrackId] = useState<string | null>(BUILTIN_MUSIC[0].id)
  const [musicPlaying, setMusicPlaying] = useState(false)
  const [musicVol, setMusicVol] = useState<number>(desktopSettings.focusMusicVolume ?? 0.5)
  const [playMode, setPlayMode] = useState<PlayMode>('list')

  const [dndStatus, setDndStatus] = useState<DndStatus>({
    enabled: false,
    supported: false,
    platform: 'unknown',
    mutedApps: [],
  })
  const [dndBusy, setDndBusy] = useState(false)
  const [floatingOpen, setFloatingOpen] = useState(false)

  // Immersive HUD idle fade
  const [hudVisible, setHudVisible] = useState(true)
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (desktopSettings.focusSceneId) setSelectedSceneId(desktopSettings.focusSceneId)
    if (desktopSettings.focusAmbientId) setAmbientId(desktopSettings.focusAmbientId)
    if (typeof desktopSettings.focusAmbientVolume === 'number') setAmbientVol(desktopSettings.focusAmbientVolume)
    if (typeof desktopSettings.focusMusicVolume === 'number') setMusicVol(desktopSettings.focusMusicVolume)
  }, [
    desktopSettings.focusSceneId,
    desktopSettings.focusAmbientId,
    desktopSettings.focusAmbientVolume,
    desktopSettings.focusMusicVolume,
  ])

  // 加载自定义壁纸/音频 + DND 状态
  useEffect(() => {
    const loadDesktopStudio = async () => {
      if (!window.karoDesktop) return
      const [wps, snds, dnd, floatVis] = await Promise.all([
        window.karoDesktop.listWallpapers().catch(() => []),
        window.karoDesktop.listSounds().catch(() => []),
        window.karoDesktop.getDndStatus().catch(() => ({
          enabled: false,
          supported: false,
          platform: 'unknown',
          mutedApps: [],
        })),
        window.karoDesktop.isFloatingTimerOpen().catch(() => false),
      ])
      setCustomWallpapers(wps)
      setCustomTracks(snds)
      setDndStatus(dnd)
      setFloatingOpen(floatVis)
    }
    void loadDesktopStudio()

    const unsubDnd = window.karoDesktop?.onDndChanged((st) => setDndStatus(st))
    return () => unsubDnd?.()
  }, [])

  // 解析当前场景对象
  const currentScene = useMemo(() => {
    const custom = customWallpapers.find((w) => w.id === selectedSceneId)
    if (custom) {
      return {
        id: custom.id,
        name: custom.name,
        kind: custom.kind,
        url: custom.url,
        particles: 'none' as AmbientParticlePreset,
      }
    }
    const builtin = BUILTIN_SCENES.find((s) => s.id === selectedSceneId) || BUILTIN_SCENES[0]
    return {
      id: builtin.id,
      name: builtin.name,
      kind: 'image' as const,
      url: builtin.url,
      particles: builtin.particles,
    }
  }, [customWallpapers, selectedSceneId])

  const allMusicTracks = useMemo(
    () => [
      ...BUILTIN_MUSIC.map((t) => ({ id: t.id, name: t.name, url: t.url })),
      ...customTracks.map((t) => ({ id: t.id, name: t.name, url: t.url })),
    ],
    [customTracks]
  )

  // 自然白噪音轨道控制
  useEffect(() => {
    ambientAudio.setCallbacks({
      onError: (msg) => onToast(`自然环境音：${msg}`, 'error'),
    })
    const def = AMBIENT_SOUNDS.find((s) => s.id === ambientId)
    if (!def || !def.url) {
      ambientAudio.stop(220)
    } else {
      ambientAudio.play(def.url, ambientVol)
    }
  }, [ambientId, ambientVol, onToast])

  // 纯音乐轨道控制与自动切歌
  const playNextTrack = useCallback(
    (direction: 1 | -1 = 1) => {
      if (allMusicTracks.length === 0) return
      const curIdx = allMusicTracks.findIndex((t) => t.id === activeTrackId)
      let nextIdx = 0
      if (playMode === 'single' && curIdx >= 0) {
        nextIdx = curIdx
      } else if (playMode === 'shuffle' && allMusicTracks.length > 1) {
        do {
          nextIdx = Math.floor(Math.random() * allMusicTracks.length)
        } while (nextIdx === curIdx)
      } else {
        nextIdx = (curIdx + direction + allMusicTracks.length) % allMusicTracks.length
      }
      const next = allMusicTracks[nextIdx]
      setActiveTrackId(next.id)
      setMusicPlaying(true)
      musicAudio.stopImmediate()
      musicAudio.play(next.url, musicVol)
    },
    [activeTrackId, allMusicTracks, musicVol, playMode]
  )

  useEffect(() => {
    musicAudio.setCallbacks({
      onEnded: () => playNextTrack(1),
      onError: (msg) => {
        setMusicPlaying(false)
        onToast(`纯音乐：${msg}`, 'error')
      },
    })
  }, [onToast, playNextTrack])

  useEffect(() => {
    musicAudio.setVolume(musicVol)
  }, [musicVol])

  const refreshAll = useCallback(async () => {
    try {
      const [activeRes, statsRes, monthRes, listRes, losRes] = await Promise.all([
        api.getActiveTimer(),
        api.getTimerStats('week', filterSubject || undefined),
        api.getTimerMonthStats(month, filterSubject || undefined),
        api.listTimerSessions(25, filterSubject || undefined),
        api.getLosProfile().catch(() => null),
      ])
      setActive(activeRes.session)
      setStats(statsRes)
      setMonthStats(monthRes)
      setHistory(listRes.items || [])
      if (losRes) setLosProfile(losRes)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载专注数据失败', 'error')
    }
  }, [filterSubject, month, onToast])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  useEffect(() => {
    const intervalMs = active && active.status === 'ongoing' ? 1000 : 15_000
    const t = setInterval(() => setNowTick(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [active])

  const countdownPreview = useMemo(
    () => resolveCountdownTarget(countdownTime, new Date(nowTick)),
    [countdownTime, nowTick]
  )

  const timing = useMemo(() => {
    if (!active) return { elapsed: 0, remaining: null as number | null, progress: 0 }
    const startMs = Date.parse(active.start_at)
    const refMs =
      active.status === 'paused' && active.paused_at
        ? Date.parse(active.paused_at)
        : Math.max(nowTick, startMs)
    const elapsed = Math.max(0, Math.floor((refMs - startMs) / 1000) - (active.paused_sec || 0))

    if (active.mode === 'pomodoro' && active.planned_sec) {
      const rem = Math.max(0, active.planned_sec - elapsed)
      return { elapsed, remaining: rem, progress: Math.min(1, elapsed / active.planned_sec) }
    }
    if (active.mode === 'countdown' && active.target_end_at) {
      const targetMs = Date.parse(active.target_end_at)
      const total = Math.max(1, Math.floor((targetMs - startMs) / 1000))
      const rem = Math.max(0, Math.floor((targetMs - refMs) / 1000))
      return { elapsed, remaining: rem, progress: Math.min(1, (total - rem) / total) }
    }
    return { elapsed, remaining: null, progress: (elapsed % 3600) / 3600 }
  }, [active, nowTick])

  const displayTime = active
    ? formatClock(timing.remaining !== null ? timing.remaining : timing.elapsed)
    : mode === 'pomodoro'
      ? formatClock(pomodoroMin * 60)
      : mode === 'countdown'
        ? countdownPreview.valid
          ? formatClock(countdownPreview.diffSec)
          : '--:--'
        : '00:00'

  const statusSubtitle = active
    ? active.mode === 'countdown' && active.target_end_at
      ? `至 ${toTimeInputValue(new Date(active.target_end_at))} 截止`
      : `已专注 ${formatDurationHuman(timing.elapsed)}`
    : mode === 'countdown'
      ? countdownPreview.valid
        ? `${countdownPreview.isTomorrow ? '明日 ' : '今日 '}${countdownTime} 准时结束`
        : countdownPreview.error || '请选择截止时间'
      : `当前科目：${subject}`

  // 同步侧栏徽章 + 悬浮迷你窗 + 系统托盘
  useEffect(() => {
    if (!active) {
      onActiveBadgeChange(null)
    } else if (active.status === 'paused') {
      onActiveBadgeChange('暂停')
    } else {
      const val = timing.remaining !== null ? timing.remaining : timing.elapsed
      onActiveBadgeChange(formatClock(val))
    }

    window.karoDesktop?.syncTimerState({
      active: Boolean(active),
      status: active ? (active.status === 'paused' ? 'paused' : 'ongoing') : 'idle',
      mode: active ? active.mode : mode,
      subject: active ? active.subject_tag || '未分类' : subject,
      displayTime,
      subtitle: statusSubtitle,
      progress: active ? timing.progress : 0,
    })
  }, [active, displayTime, mode, onActiveBadgeChange, statusSubtitle, subject, timing.elapsed, timing.progress, timing.remaining])

  // 全屏沉浸模式 Esc 退出与鼠标静止自动淡出工具栏
  useEffect(() => {
    if (!immersive) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (sceneDrawerOpen) {
          setSceneDrawerOpen(false)
        } else if (audioDrawerOpen) {
          setAudioDrawerOpen(false)
        } else {
          void onSetImmersive(false)
        }
      }
    }
    const wakeHud = () => {
      setHudVisible(true)
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current)
      hudTimerRef.current = setTimeout(() => {
        setHudVisible(false)
      }, 3600)
    }
    wakeHud()
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousemove', wakeHud)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousemove', wakeHud)
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current)
    }
  }, [audioDrawerOpen, immersive, onSetImmersive, sceneDrawerOpen])

  const handleComplete = useCallback(async () => {
    if (!active) return
    setBusy(true)
    try {
      const res = await api.completeTimer(active.id)
      setActive(null)
      const finishedSec = res.session.duration_sec || 0
      let bondTip = ''
      if (finishedSec >= 300 && typeof api.reportIntimacy === 'function') {
        const bondRes = await api.reportIntimacy('focus_complete').catch(() => null)
        if (bondRes && (bondRes.delta ?? 0) > 0) {
          bondTip = ` · 羁绊 +${bondRes.delta}`
        }
      }
      const checkinTip = res.checkin ? ` · 已连签 ${res.checkin.streak} 天！` : ''
      onToast(`专注结算完成（${formatDurationHuman(finishedSec)}）${bondTip}${checkinTip}`, 'success')
      triggerCelebration({ x: 0.42, y: 0.45, count: 52 })
      if (desktopSettings.focusAutoDnd && dndStatus.enabled) {
        void window.karoDesktop?.setDndEnabled(false)
      }
      await refreshAll()
      api.rebuildLosProfile({ include_ai: false }).then(setLosProfile).catch(() => {})
      requestLosRefresh({ useAi: false, silent: true })
    } catch (err) {
      onToast(err instanceof Error ? err.message : '结算失败', 'error')
    } finally {
      setBusy(false)
    }
  }, [active, desktopSettings.focusAutoDnd, dndStatus.enabled, onToast, refreshAll])

  // 到点自动结算（防死循环）
  useEffect(() => {
    if (
      active &&
      active.status === 'ongoing' &&
      (active.mode === 'pomodoro' || active.mode === 'countdown') &&
      timing.remaining === 0 &&
      !busy &&
      autoSettledIdRef.current !== active.id
    ) {
      autoSettledIdRef.current = active.id
      void handleComplete()
    }
  }, [active, busy, handleComplete, timing.remaining])

  const handleStart = useCallback(async () => {
    setBusy(true)
    try {
      const payload: {
        mode: TimerMode
        subject_tag: string
        planned_sec?: number
        target_end_at?: string
      } = { mode, subject_tag: subject }

      if (mode === 'pomodoro') {
        payload.planned_sec = pomodoroMin * 60
      } else if (mode === 'countdown') {
        const resolved = resolveCountdownTarget(countdownTime, api.getSyncedNow())
        if (!resolved.valid) {
          onToast(resolved.error || '截止时间不合法', 'error')
          setBusy(false)
          return
        }
        payload.target_end_at = resolved.target.toISOString()
      }

      const res = await api.startTimer(payload)
      setActive(res.session)
      setNowTick(Date.now())
      onToast(`进入专注状态 · ${subject}`, 'success')

      if (desktopSettings.focusAutoDnd && dndStatus.supported && !dndStatus.enabled) {
        void window.karoDesktop?.setDndEnabled(true)
      }
      if (desktopSettings.focusAutoImmersive && !immersive) {
        void onSetImmersive(true)
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动计时失败', 'error')
    } finally {
      setBusy(false)
    }
  }, [
    countdownTime,
    desktopSettings.focusAutoDnd,
    desktopSettings.focusAutoImmersive,
    dndStatus.enabled,
    dndStatus.supported,
    immersive,
    mode,
    onSetImmersive,
    onToast,
    pomodoroMin,
    subject,
  ])

  const handlePauseResume = useCallback(async () => {
    if (!active) return
    setBusy(true)
    try {
      const action = active.status === 'ongoing' ? 'pause' : 'resume'
      const res = await api.updateTimer(active.id, action)
      setActive(res.session)
      setNowTick(Date.now())
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败', 'error')
    } finally {
      setBusy(false)
    }
  }, [active, onToast])

  const handleAbort = useCallback(async () => {
    if (!active) return
    setBusy(true)
    try {
      await api.abortTimer(active.id)
      setActive(null)
      onToast('已结束本次专注', 'info')
      if (desktopSettings.focusAutoDnd && dndStatus.enabled) {
        void window.karoDesktop?.setDndEnabled(false)
      }
      await refreshAll()
      api.rebuildLosProfile({ include_ai: false }).then(setLosProfile).catch(() => {})
      requestLosRefresh({ useAi: false, silent: true })
    } catch (err) {
      onToast(err instanceof Error ? err.message : '放弃失败', 'error')
    } finally {
      setBusy(false)
    }
  }, [active, desktopSettings.focusAutoDnd, dndStatus.enabled, onToast, refreshAll])

  // 响应 LOS 总智能体向专注圣殿下发的预设番茄钟指令
  useEffect(() => {
    const onLosDispatch = (e: Event) => {
      const detail = (e as CustomEvent<LosDispatchDetail>).detail
      if (!detail || detail.targetModule !== 'timer') return
      if (active) {
        onToast('当前已有专注进行中，本轮结束后再按建议调整时长即可', 'info')
        return
      }
      const p = detail.signal.action_payload || {}
      const targetMode = (p.mode === 'focus' || p.mode === 'countdown' ? p.mode : 'pomodoro') as TimerMode
      const plannedMin = Number(p.planned_min)
      const subj = typeof p.subject_tag === 'string' ? p.subject_tag.trim() : ''
      setMode(targetMode)
      if (Number.isFinite(plannedMin) && plannedMin >= 5 && plannedMin <= 120) {
        setPomodoroMin(Math.round(plannedMin))
      }
      if (subj) {
        if (selectableSubjects.includes(subj)) {
          handleSelectSubject(subj)
        } else {
          const added = onAddSubject(subj)
          if (added) handleSelectSubject(added)
        }
      }
      onToast(
        Number.isFinite(plannedMin) && plannedMin >= 5
          ? `已为你预设 ${Math.round(plannedMin)} 分钟${subj ? `「${subj}」` : ''}番茄钟，点击开始即可专注`
          : '已为你准备好专注圣殿，随时点击开始',
        'success'
      )
    }
    window.addEventListener(LOS_DISPATCH_EVENT, onLosDispatch)
    return () => window.removeEventListener(LOS_DISPATCH_EVENT, onLosDispatch)
  }, [active, handleSelectSubject, onAddSubject, onToast, selectableSubjects])

  // 监听悬浮小窗 / 系统托盘指令
  useEffect(() => {
    const unsub = window.karoDesktop?.onTimerCommand((cmd) => {
      if (cmd.action === 'toggle') {
        if (active) void handlePauseResume()
        else void handleStart()
      } else if (cmd.action === 'complete') {
        void handleComplete()
      } else if (cmd.action === 'abort') {
        void handleAbort()
      }
    })
    return () => unsub?.()
  }, [active, handleAbort, handleComplete, handlePauseResume, handleStart])

  async function handleToggleDnd() {
    if (!window.karoDesktop) {
      onToast('专注勿扰仅在桌面客户端可用', 'info')
      return
    }
    setDndBusy(true)
    try {
      const next = await window.karoDesktop.setDndEnabled(!dndStatus.enabled)
      setDndStatus(next)
      if (next.error) {
        onToast(next.error, 'error')
      } else if (next.enabled) {
        const apps = next.mutedApps.length ? `（已静音：${next.mutedApps.slice(0, 4).join('、')}）` : ''
        onToast(`已开启专注勿扰${apps}`, 'success')
      } else {
        onToast('已关闭专注勿扰，外部应用声音已恢复', 'info')
      }
    } finally {
      setDndBusy(false)
    }
  }

  async function handleToggleFloating() {
    if (!window.karoDesktop) {
      onToast('置顶悬浮窗仅在桌面客户端可用', 'info')
      return
    }
    const next = await window.karoDesktop.toggleFloatingTimer()
    setFloatingOpen(next)
  }

  function handleSelectScene(id: string) {
    setSelectedSceneId(id)
    onUpdateDesktopSettings({ focusSceneId: id })
  }

  function handleSelectAmbient(id: string) {
    setAmbientId(id)
    onUpdateDesktopSettings({ focusAmbientId: id })
  }

  function handleAmbientVolume(v: number) {
    setAmbientVol(v)
    onUpdateDesktopSettings({ focusAmbientVolume: v })
  }

  function handleMusicVolume(v: number) {
    setMusicVol(v)
    onUpdateDesktopSettings({ focusMusicVolume: v })
  }

  function handleToggleMusicTrack(trackId: string) {
    const track = allMusicTracks.find((t) => t.id === trackId)
    if (!track) return
    if (activeTrackId === trackId && musicPlaying) {
      musicAudio.pause()
      setMusicPlaying(false)
    } else {
      setActiveTrackId(trackId)
      setMusicPlaying(true)
      musicAudio.play(track.url, musicVol)
    }
  }

  function handleMusicPlayPause() {
    const track = allMusicTracks.find((t) => t.id === activeTrackId) || allMusicTracks[0]
    if (!track) return
    if (musicPlaying) {
      musicAudio.pause()
      setMusicPlaying(false)
    } else {
      setActiveTrackId(track.id)
      setMusicPlaying(true)
      musicAudio.play(track.url, musicVol)
    }
  }

  async function handleImportWallpaper(fromWE = false) {
    if (!window.karoDesktop) {
      onToast('壁纸导入仅在桌面客户端可用', 'info')
      return
    }
    const res = fromWE
      ? await window.karoDesktop.importWallpaperEngine()
      : await window.karoDesktop.importWallpaper()
    if (res.canceled) return
    if (res.error) {
      onToast(res.error, 'error')
      return
    }
    if (res.wallpaper) {
      const list = await window.karoDesktop.listWallpapers()
      setCustomWallpapers(list)
      handleSelectScene(res.wallpaper.id)
      onToast(`已导入并切换至《${res.wallpaper.name}》`, 'success')
    }
  }

  async function handleRemoveWallpaper(filename: string) {
    if (!window.karoDesktop) return
    await window.karoDesktop.removeWallpaper(filename)
    const list = await window.karoDesktop.listWallpapers()
    setCustomWallpapers(list)
    if (selectedSceneId === `custom:${filename}`) {
      handleSelectScene('sanctuary')
    }
    onToast('已删除自定义壁纸', 'info')
  }

  async function handleImportMusic() {
    if (!window.karoDesktop) {
      onToast('本地音乐导入仅在桌面客户端可用', 'info')
      return
    }
    const res = await window.karoDesktop.importSounds()
    if (res.canceled) return
    if (res.error) {
      onToast(res.error, 'error')
      return
    }
    if (res.sounds && res.sounds.length > 0) {
      const list = await window.karoDesktop.listSounds()
      setCustomTracks(list)
      const first = res.sounds[0]
      setActiveTrackId(first.id)
      setMusicPlaying(true)
      musicAudio.play(first.url, musicVol)
      onToast(`已导入 ${res.sounds.length} 首本地专注音乐`, 'success')
    }
  }

  async function handleRemoveCustomTrack(filename: string) {
    if (!window.karoDesktop) return
    await window.karoDesktop.removeSound(filename)
    const list = await window.karoDesktop.listSounds()
    setCustomTracks(list)
    if (activeTrackId === `custom:${filename}`) {
      musicAudio.stop(180)
      setMusicPlaying(false)
      setActiveTrackId(BUILTIN_MUSIC[0].id)
    }
    onToast('已移除本地音乐', 'info')
  }

  async function handleRebuildLos(includeAi = true) {
    if (losBusy) return
    setLosBusy(true)
    try {
      const rebuilt = await api.rebuildLosProfile({ include_ai: includeAi })
      setLosProfile(rebuilt)
      if (includeAi) {
        const emo = rebuilt.emotion_summary
        if (emo?.ai_powered) {
          onToast('AI 已结合近期专注、错题与学伴聊天更新心境点评', 'success')
        } else if (emo?.ai_comment) {
          onToast('学习状态已同步（配置 AI 密钥后可解锁深度 AI 心境点评）', 'success')
        } else {
          onToast('学习状态已刷新', 'success')
        }
      }
    } catch (err) {
      if (includeAi) {
        onToast(err instanceof Error ? err.message : '刷新失败', 'error')
      }
    } finally {
      setLosBusy(false)
    }
  }

  function handleSelectRightTab(next: 'suggestions' | 'history' | 'status') {
    setRightTab(next)
    if (next === 'status') {
      void handleRebuildLos(false)
    }
  }

  function applyCountdownPreset(kind: 'nextHour' | number) {
    const base = api.getSyncedNow()
    if (kind === 'nextHour') {
      const next = new Date(base.getTime())
      next.setMinutes(0, 0, 0)
      next.setHours(next.getHours() + 1)
      if (next.getTime() - base.getTime() < 5 * 60_000) next.setHours(next.getHours() + 1)
      setCountdownTime(toTimeInputValue(next))
    } else {
      setCountdownTime(toTimeInputValue(new Date(base.getTime() + kind * 60_000)))
    }
    setNowTick(Date.now())
  }

  const audioActive = ambientId !== 'none' || musicPlaying

  // ==================== 全屏纯净沉浸自习室视图 ====================
  if (immersive) {
    return (
      <div className="immersive-stage">
        {currentScene.kind === 'video' ? (
          <video className="immersive-bg" src={currentScene.url} autoPlay loop muted playsInline />
        ) : (
          <img className="immersive-bg" src={currentScene.url} alt={currentScene.name} />
        )}
        <AmbientParticles preset={currentScene.particles} active={immersive} />
        <div className="immersive-vignette" />

        {/* 顶部悬浮磨砂玻璃控制胶囊（静止自动淡出，滑鼠唤起） */}
        <div className={`immersive-topbar ${hudVisible || sceneDrawerOpen || audioDrawerOpen ? 'visible' : ''}`}>
          <div className="glass-pill">
            <Sparkles size={13} color="var(--accent)" />
            <span>{currentScene.name}</span>
          </div>

          <div className="row" style={{ gap: 8 }}>
            <button className="glass-btn" onClick={() => setSceneDrawerOpen(true)}>
              <ImageIcon size={14} /> 切换场景
            </button>
            <button className={`glass-btn ${audioActive ? 'active' : ''}`} onClick={() => setAudioDrawerOpen(true)}>
              {musicPlaying ? <Music size={14} /> : <Wind size={14} />}
              {audioActive ? '声景播放中' : '白噪音 / 音乐'}
            </button>
            <button
              className={`glass-btn ${dndStatus.enabled ? 'active' : ''}`}
              disabled={dndBusy}
              onClick={() => void handleToggleDnd()}
              title={dndStatus.mutedApps.length ? `已静音：${dndStatus.mutedApps.join('、')}` : '静音微信 / QQ / 浏览器等外部应用，保留星页内的白噪音与音乐'}
            >
              {dndStatus.enabled ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
              {dndStatus.enabled ? `勿扰已开 (${dndStatus.mutedApps.length})` : '专注勿扰'}
            </button>
            <button className="glass-btn" onClick={() => void handleToggleFloating()}>
              <PictureInPicture2 size={14} /> 悬浮小窗
            </button>
            <button className="glass-btn" onClick={() => void onSetImmersive(false)}>
              <Minimize2 size={14} /> 退出全屏
            </button>
          </div>
        </div>

        {/* 左下角液态磨砂玻璃倒计时 HUD */}
        <div className="immersive-hud">
          <BorderBeam active={active?.status === 'ongoing'} borderRadius={20} durationSec={8} />
          <div className="between" style={{ marginBottom: 6 }}>
            <div className="row" style={{ gap: 7, fontSize: 12.5, opacity: 0.9 }}>
              <span className={`floating-dot ${active?.status === 'ongoing' ? 'live' : ''}`} />
              <span>{active ? `${active.subject_tag || '未分类'} · ${active.status === 'paused' ? '已暂停' : '深度专注中'}` : `${subject} · 就绪`}</span>
            </div>
            {audioActive && <Volume2 size={13} color="var(--accent)" />}
          </div>

          <div className="immersive-digits">{displayTime}</div>

          <div className="immersive-progress">
            <div className="immersive-progress-fill" style={{ width: `${Math.round((active ? timing.progress : 0) * 100)}%` }} />
          </div>

          <div className="between" style={{ marginTop: 10 }}>
            <span style={{ fontSize: 12, opacity: 0.78 }}>{statusSubtitle}</span>
            <div className="row" style={{ gap: 6 }}>
              {!active ? (
                <button className="glass-btn active" disabled={busy} onClick={() => void handleStart()}>
                  <Play size={13} fill="currentColor" /> 开始
                </button>
              ) : (
                <>
                  <button className="glass-btn" disabled={busy} onClick={() => void handlePauseResume()}>
                    {active.status === 'ongoing' ? <Pause size={13} /> : <Play size={13} />}
                    {active.status === 'ongoing' ? '暂停' : '继续'}
                  </button>
                  <button className="glass-btn active" disabled={busy} onClick={() => void handleComplete()}>
                    <CheckCircle2 size={13} /> 完成
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        <div className={`immersive-hint ${hudVisible ? 'visible' : ''}`}>
          按 Esc 退出全屏
        </div>

        <FocusSceneDrawer
          open={sceneDrawerOpen}
          onClose={() => setSceneDrawerOpen(false)}
          selectedSceneId={selectedSceneId}
          customWallpapers={customWallpapers}
          onSelectScene={handleSelectScene}
          onImportWallpaper={() => void handleImportWallpaper(false)}
          onImportWallpaperEngine={() => void handleImportWallpaper(true)}
          onRemoveWallpaper={(f) => void handleRemoveWallpaper(f)}
        />
        <FocusAudioDrawer
          open={audioDrawerOpen}
          onClose={() => setAudioDrawerOpen(false)}
          ambientId={ambientId}
          ambientVolume={ambientVol}
          onSelectAmbient={handleSelectAmbient}
          onAmbientVolumeChange={handleAmbientVolume}
          customTracks={customTracks}
          activeTrackId={activeTrackId}
          musicPlaying={musicPlaying}
          musicVolume={musicVol}
          playMode={playMode}
          onToggleMusicTrack={handleToggleMusicTrack}
          onMusicPlayPause={handleMusicPlayPause}
          onMusicPrev={() => playNextTrack(-1)}
          onMusicNext={() => playNextTrack(1)}
          onCyclePlayMode={() => setPlayMode((m) => (m === 'list' ? 'single' : m === 'single' ? 'shuffle' : 'list'))}
          onMusicVolumeChange={handleMusicVolume}
          onImportMusic={() => void handleImportMusic()}
          onRemoveCustomTrack={(f) => void handleRemoveCustomTrack(f)}
        />
      </div>
    )
  }

  // ==================== 常规工作台视图 ====================
  const isRoseTheme = desktopSettings.theme === 'rose' || (desktopSettings.theme as string) === 'matcha'
  const radius = 104
  const circumference = 2 * Math.PI * radius
  const visualProgress = active
    ? timing.progress
    : mode === 'pomodoro'
      ? (pomodoroMin / 120) * 0.25
      : mode === 'countdown' && countdownPreview.valid
        ? Math.min(1, countdownPreview.diffSec / (12 * 3600))
        : 0
  const dashOffset = circumference * (1 - visualProgress)
  const cometAngle = visualProgress * Math.PI * 2 - Math.PI / 2
  const cometX = 124 + radius * Math.cos(cometAngle)
  const cometY = 124 + radius * Math.sin(cometAngle)

  return (
    <div className="page-full timer-studio-page">
      <div className="page-header timer-studio-header">
        <div>
          <h1 className="page-title">专注圣殿</h1>
          <p className="page-desc">挑一方静谧书桌，开启今天的沉浸学习</p>
        </div>

        {/* 桌面级自习室快捷工具栏 */}
        <div className="row" data-tour="timer-studio" style={{ flexWrap: 'wrap', gap: 7 }}>
          <button className="btn btn-sm" onClick={() => setSceneDrawerOpen(true)}>
            <ImageIcon size={14} color="var(--accent)" /> 场景：{currentScene.name}
          </button>
          <button
            className={`btn btn-sm ${audioActive ? 'btn-teal' : ''}`}
            onClick={() => setAudioDrawerOpen(true)}
          >
            {musicPlaying ? <Music size={14} /> : <Wind size={14} />}
            {audioActive ? '声景播放中' : '白噪音 / 音乐'}
          </button>
          <button
            className={`btn btn-sm ${dndStatus.enabled ? 'btn-teal' : ''}`}
            disabled={dndBusy}
            onClick={() => void handleToggleDnd()}
            title={
              dndStatus.mutedApps.length
                ? `已静音：${dndStatus.mutedApps.join('、')}`
                : '专注时自动静音微信、QQ、浏览器等外部提醒音'
            }
          >
            {dndStatus.enabled ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
            {dndStatus.enabled ? `勿扰已开 (${dndStatus.mutedApps.length})` : '专注勿扰'}
          </button>
          <button
            className={`btn btn-sm ${floatingOpen ? 'btn-primary' : ''}`}
            onClick={() => void handleToggleFloating()}
          >
            <PictureInPicture2 size={14} /> 悬浮小窗
          </button>
          <button
            className="btn btn-sm"
            style={{ position: 'relative' }}
            onClick={() => {
              setWeeklyReportOpen(true)
              setSundayReportBadge(false)
            }}
            title="查看每周学习复盘、薄弱科目、遗忘曲线与学伴鼓励"
          >
            <BarChart3 size={14} color="var(--accent)" /> 学习周报
            {sundayReportBadge && (
              <span
                style={{
                  position: 'absolute',
                  top: -2,
                  right: -2,
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: 'var(--accent)',
                  boxShadow: '0 0 6px var(--accent)',
                }}
              />
            )}
          </button>
          <button className="btn btn-primary btn-sm btn-shimmer" onClick={() => void onSetImmersive(true)}>
            <Maximize2 size={14} /> 沉浸全屏
          </button>
        </div>
      </div>

      {/* 一屏锁高、左右严格齐平的双栏 Bento 工作台 */}
      <div className="timer-bento-grid">
        <div className="sanctuary-card timer-hero-card" data-tour="timer-card">
          <BorderBeam active={active?.status === 'ongoing'} borderRadius={20} durationSec={8} />
          <div className="sanctuary-banner timer-hero-banner">
            {currentScene.kind === 'video' ? (
              <video
                src={currentScene.url}
                autoPlay
                loop
                muted
                playsInline
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <img src={currentScene.url} alt={currentScene.name} />
            )}
            <AmbientParticles preset={currentScene.particles} active={!immersive} />
            <div className="sanctuary-overlay-bar">
              <div className="glass-pill">
                <Sparkles size={13} color="var(--accent)" />
                <span>
                  {active
                    ? `${active.subject_tag || '未分类'} · ${active.status === 'paused' ? '已暂停' : '深度专注中'}`
                    : currentScene.name}
                </span>
              </div>
              <div className="row" style={{ gap: 8 }}>
                {stats && stats.streak > 0 && (
                  <div className="glass-pill">
                    <Flame size={13} color="var(--accent)" />
                    <span>连签 {stats.streak} 天</span>
                  </div>
                )}
                <button
                  className="glass-btn"
                  style={{ padding: '4px 10px', fontSize: 11.5 }}
                  onClick={() => void onSetImmersive(true)}
                >
                  <Maximize2 size={12} /> 沉浸进入
                </button>
              </div>
            </div>
          </div>

          <div className="dial-wrap timer-hero-dial">
              {isRoseTheme && <div className="rose-eclipse-corona" aria-hidden="true" />}
              <svg width="100%" height="100%" viewBox="0 0 248 248">
                <defs>
                  {isRoseTheme ? (
                    <>
                      <linearGradient id="karoDialGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#7b6d9e" />
                        <stop offset="52%" stopColor="#f09bb0" />
                        <stop offset="100%" stopColor="#fff0f3" />
                      </linearGradient>
                      <linearGradient id="roseOrbitGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#fff0f3" stopOpacity="0.92" />
                        <stop offset="46%" stopColor="#f09bb0" stopOpacity="0.58" />
                        <stop offset="100%" stopColor="#7b6d9e" stopOpacity="0" />
                      </linearGradient>
                      <filter id="roseDialGlow" x="-35%" y="-35%" width="170%" height="170%">
                        <feGaussianBlur stdDeviation="3.8" result="blur" />
                        <feMerge>
                          <feMergeNode in="blur" />
                          <feMergeNode in="SourceGraphic" />
                        </feMerge>
                      </filter>
                    </>
                  ) : (
                    <linearGradient id="karoDialGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#f4d69e" />
                      <stop offset="100%" stopColor="#5ec2b7" />
                    </linearGradient>
                  )}
                </defs>
                {Array.from({ length: 48 }).map((_, i) => {
                  const angle = (i * 360) / 48
                  const major = i % 4 === 0
                  return (
                    <line
                      key={i}
                      x1="124"
                      y1={major ? '6' : '9'}
                      x2="124"
                      y2={major ? '14' : '13'}
                      stroke={isRoseTheme ? (major ? '#f09bb0' : '#fff0f3') : 'var(--text-muted)'}
                      strokeOpacity={isRoseTheme ? (major ? '0.62' : '0.2') : major ? '0.45' : '0.2'}
                      strokeWidth={major ? '1.3' : '0.9'}
                      transform={`rotate(${angle} 124 124)`}
                    />
                  )
                })}
                <circle
                  cx="124"
                  cy="124"
                  r={radius}
                  fill={isRoseTheme ? '#08060c' : 'var(--bg-card-subtle)'}
                  stroke={isRoseTheme ? 'rgba(240, 155, 176, 0.18)' : 'var(--border)'}
                  strokeWidth={isRoseTheme ? '5.5' : '7'}
                />
                {isRoseTheme && (
                  <>
                    <circle
                      cx="124"
                      cy="124"
                      r={radius - 6.5}
                      fill="none"
                      stroke="rgba(240, 155, 176, 0.16)"
                      strokeWidth="1"
                    />
                    <g className="rose-dial-orbit">
                      <circle
                        cx="124"
                        cy="124"
                        r={radius}
                        fill="none"
                        stroke="url(#roseOrbitGrad)"
                        strokeWidth="3.2"
                        strokeLinecap="round"
                        filter="url(#roseDialGlow)"
                        strokeDasharray={`${circumference * 0.28} ${circumference * 0.72}`}
                      />
                    </g>
                  </>
                )}
                <circle
                  cx="124"
                  cy="124"
                  r={radius}
                  fill="none"
                  stroke="url(#karoDialGrad)"
                  strokeWidth={isRoseTheme ? '5.5' : '7'}
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90 124 124)"
                  filter={isRoseTheme ? 'url(#roseDialGlow)' : undefined}
                  style={{ transition: 'stroke-dashoffset 0.75s cubic-bezier(0.22, 1, 0.36, 1)' }}
                />
                {isRoseTheme && visualProgress > 0.004 && (
                  <g
                    style={{
                      transform: `translate(${cometX}px, ${cometY}px)`,
                      transition: 'transform 0.75s cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                  >
                    <circle r="13" fill="#f09bb0" opacity="0.38" />
                    <circle r="7" fill="#f09bb0" opacity="0.82" />
                    <circle r="3.2" fill="#fff0f3" />
                  </g>
                )}
              </svg>
              <div className="dial-center">
                <div className="muted" style={{ fontSize: 11.5, letterSpacing: 1.2, textTransform: 'uppercase' }}>
                  {active
                    ? active.mode === 'pomodoro'
                      ? '番茄专注'
                      : active.mode === 'countdown'
                        ? '目标倒计时'
                        : '自由专注'
                    : mode === 'pomodoro'
                      ? '番茄专注'
                      : mode === 'focus'
                        ? '自由正向'
                        : '目标倒计时'}
                </div>
                <div className="dial-digits" style={{ marginTop: 4 }}>{displayTime}</div>
                <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>{statusSubtitle}</div>
              </div>
            </div>

          <div className="timer-hero-body">
            {isRoseTheme && audioActive && (
              <button
                type="button"
                className="rose-audio-wave"
                onClick={() => setAudioDrawerOpen(true)}
                title="声景播放中 · 点击打开调音台"
                style={{ cursor: 'pointer' }}
              >
                {[0.55, 0.85, 0.45, 0.95, 0.65, 1, 0.72, 0.4, 0.88, 0.6, 0.96, 0.52, 0.82, 0.68, 0.92, 0.48, 0.76, 0.5].map(
                  (hScale, idx) => (
                    <span
                      key={idx}
                      className="rose-audio-bar"
                      style={{
                        height: `${Math.round(8 + hScale * 8)}px`,
                        animationDelay: `${(idx * 0.18).toFixed(2)}s`,
                        animationDuration: `${(2.8 + (idx % 4) * 0.36).toFixed(2)}s`,
                      }}
                    />
                  )
                )}
              </button>
            )}

            {!active ? (
              <>
                <div className="tabs">
                  {(['pomodoro', 'focus', 'countdown'] as TimerMode[]).map((m) => (
                    <button key={m} className={`tab tab-motion ${mode === m ? 'active' : ''}`} onClick={() => setMode(m)}>
                      {mode === m && (
                        <motion.span
                          layoutId="timer-mode-tab"
                          className="tab-active-bg"
                          transition={SPRING_SNAPPY}
                          aria-hidden="true"
                        />
                      )}
                      <span className="tab-content">
                        {m === 'pomodoro' ? '番茄钟' : m === 'focus' ? '自由正向' : '倒计时'}
                      </span>
                    </button>
                  ))}
                </div>

                {mode === 'pomodoro' && (
                  <div className="col" style={{ width: '100%', maxWidth: 420, gap: 8 }}>
                    <div className="between">
                      <div className="chips">
                        {QUICK_MINUTES.map((m) => (
                          <button key={m} className={`chip ${pomodoroMin === m ? 'selected' : ''}`} onClick={() => setPomodoroMin(m)}>
                            {m} min
                          </button>
                        ))}
                      </div>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--accent)' }}>
                        {pomodoroMin} min
                      </span>
                    </div>
                    <input type="range" min={5} max={120} step={5} value={pomodoroMin} onChange={(e) => setPomodoroMin(Number(e.target.value))} />
                  </div>
                )}

                {mode === 'countdown' && (
                  <div className="col" style={{ width: '100%', maxWidth: 440, gap: 10 }}>
                    <div className="card-subtle between" style={{ padding: '10px 14px' }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>设定截止时间</div>
                        <div className="muted" style={{ fontSize: 11.5 }}>到点准时结束，适合模考与限时冲刺</div>
                      </div>
                      <input
                        type="time"
                        className="input"
                        style={{ width: 120, fontFamily: 'var(--font-mono)', fontWeight: 700, textAlign: 'center' }}
                        value={countdownTime}
                        onChange={(e) => {
                          setCountdownTime(e.target.value)
                          setNowTick(Date.now())
                        }}
                      />
                    </div>
                    <div className="chips" style={{ justifyContent: 'center' }}>
                      <button className="chip" onClick={() => applyCountdownPreset('nextHour')}>到下一整点</button>
                      <button className="chip" onClick={() => applyCountdownPreset(90)}>模考 90m</button>
                      <button className="chip" onClick={() => applyCountdownPreset(120)}>模考 120m</button>
                      <button className="chip" onClick={() => applyCountdownPreset(180)}>模考 180m</button>
                    </div>
                    {!countdownPreview.valid && (
                      <div className="badge badge-danger" style={{ justifyContent: 'center' }}>
                        {countdownPreview.error}
                      </div>
                    )}
                  </div>
                )}

                <div className="subject-picker-box timer-subject-strip">
                  <div className="chips" style={{ justifyContent: 'center' }}>
                    {selectableSubjects.map((s) => {
                      const removable = editingSubjects && s !== UNCATEGORIZED_SUBJECT
                      return (
                        <span
                          key={s}
                          role="button"
                          tabIndex={0}
                          className={`chip subject-chip ${subject === s ? 'selected' : ''} ${removable ? 'editing' : ''}`}
                          onClick={() => {
                            if (!removable) handleSelectSubject(s)
                          }}
                          onKeyDown={(e) => {
                            if (!removable && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault()
                              handleSelectSubject(s)
                            }
                          }}
                        >
                          <span>{s}</span>
                          {removable && (
                            <button
                              type="button"
                              className="chip-remove-btn"
                              title={`移除「${s}」`}
                              aria-label={`移除科目 ${s}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                onRemoveSubject(s)
                              }}
                            >
                              <X size={11} />
                            </button>
                          )}
                        </span>
                      )
                    })}

                    {addingSubject ? (
                      <form
                        className="subject-chip-input-wrap"
                        onSubmit={(e) => {
                          e.preventDefault()
                          handleCommitNewSubject()
                        }}
                      >
                        <input
                          ref={newSubjectInputRef}
                          className="subject-chip-input"
                          value={newSubjectDraft}
                          maxLength={MAX_SUBJECT_LENGTH}
                          placeholder="输入科目名…"
                          onChange={(e) => setNewSubjectDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              setAddingSubject(false)
                              setNewSubjectDraft('')
                            }
                          }}
                        />
                        <button
                          type="submit"
                          className="subject-chip-action confirm"
                          title="确认添加"
                          onMouseDown={(e) => e.preventDefault()}
                        >
                          <Check size={12} />
                        </button>
                        <button
                          type="button"
                          className="subject-chip-action"
                          title="取消"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setAddingSubject(false)
                            setNewSubjectDraft('')
                          }}
                        >
                          <X size={12} />
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="chip chip-add"
                        onClick={() => {
                          setAddingSubject(true)
                          setNewSubjectDraft('')
                        }}
                      >
                        <Plus size={12} /> 添加科目
                      </button>
                    )}

                    {(userSubjects.length > 0 || editingSubjects) && (
                      <button
                        type="button"
                        className={`chip chip-manage ${editingSubjects ? 'active' : ''}`}
                        onClick={() => setEditingSubjects((v) => !v)}
                        title={editingSubjects ? '完成科目编辑' : '编辑或删除科目'}
                      >
                        {editingSubjects ? (
                          <>
                            <Check size={12} /> 完成
                          </>
                        ) : (
                          <>
                            <SlidersHorizontal size={11} /> 管理
                          </>
                        )}
                      </button>
                    )}

                    {(editingSubjects || userSubjects.length === 0) && (
                      <button
                        type="button"
                        className="chip chip-manage"
                        onClick={() => {
                          onResetSubjects()
                          setEditingSubjects(false)
                        }}
                        title="恢复默认推荐科目"
                      >
                        恢复默认
                      </button>
                    )}
                  </div>
                  {editingSubjects && (
                    <div className="muted" style={{ fontSize: 11.5, textAlign: 'center', marginTop: 6 }}>
                      点击 × 移除不需要的科目（不影响已有专注记录）
                    </div>
                  )}
                </div>

                {/* 自动联动偏好 */}
                <div className="row muted" style={{ fontSize: 12, gap: 16 }}>
                  <label className="row" style={{ gap: 5, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={desktopSettings.focusAutoImmersive}
                      onChange={(e) => onUpdateDesktopSettings({ focusAutoImmersive: e.target.checked })}
                    />
                    开始时自动全屏沉浸
                  </label>
                  <label className="row" style={{ gap: 5, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={desktopSettings.focusAutoDnd}
                      onChange={(e) => onUpdateDesktopSettings({ focusAutoDnd: e.target.checked })}
                    />
                    开始时自动开启勿扰
                  </label>
                </div>

                <button
                  className="btn btn-primary btn-shimmer"
                  disabled={busy || (mode === 'countdown' && !countdownPreview.valid)}
                  onClick={() => void handleStart()}
                  style={{ width: '100%', maxWidth: 300, padding: '12px 24px', fontSize: 15, borderRadius: 12 }}
                >
                  <Play size={16} fill="currentColor" />
                  {mode === 'countdown'
                    ? `开始倒计时（至 ${countdownTime}）`
                    : mode === 'focus'
                      ? '开启自由专注'
                      : '开启这一轮番茄钟'}
                </button>
              </>
            ) : (
              <div className="row" style={{ gap: 12 }}>
                <button className="btn" disabled={busy} onClick={() => void handlePauseResume()} style={{ padding: '10px 18px' }}>
                  {active.status === 'ongoing' ? <Pause size={15} /> : <Play size={15} />}
                  {active.status === 'ongoing' ? '暂歇片刻' : '继续专注'}
                </button>
                <button className="btn btn-primary" disabled={busy} onClick={() => void handleComplete()} style={{ padding: '10px 22px' }}>
                  <CheckCircle2 size={15} /> 完成并打卡
                </button>
                <button className="btn btn-danger" disabled={busy} onClick={() => void handleAbort()} style={{ padding: '10px 16px' }}>
                  <Square size={14} /> 放弃
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 右侧信息列：顶部 4 格精简数据丝带 + 下方自适应「今日建议 / 专注足迹 / 状态概览」三合一卡 */}
        <div className="timer-right-col">
          <div className="card timer-kpi-ribbon">
            <div className="timer-kpi-cell">
              <div className="timer-kpi-label">今日专注</div>
              <div className="timer-kpi-val" style={{ color: 'var(--accent)' }}>
                <NumberTicker
                  value={stats?.today_duration_sec ?? 0}
                  format={(s) => formatDurationHuman(Math.round(s))}
                />
              </div>
              <div className="timer-kpi-sub">本周 {formatDurationHuman(stats?.week_duration_sec ?? 0)}</div>
            </div>

            <div className="timer-kpi-cell">
              <div className="timer-kpi-label">连续打卡</div>
              <div className="timer-kpi-val row" style={{ color: 'var(--teal)', gap: 4 }}>
                <Flame size={17} />
                <span><NumberTicker value={stats?.streak ?? 0} /> 天</span>
              </div>
              <div className="timer-kpi-sub">累计 {stats?.total_checkin_days ?? 0} 天</div>
            </div>

            <div className="timer-kpi-cell">
              <div className="timer-kpi-label">本周完成</div>
              <div className="timer-kpi-val">
                <NumberTicker value={stats?.session_count ?? 0} /> 次
              </div>
              <div className="timer-kpi-sub">有效 {stats?.valid_session_count ?? 0} 次</div>
            </div>

            <div className="timer-kpi-cell">
              <div className="between" style={{ gap: 4 }}>
                <span className="timer-kpi-label">月度总计</span>
                <input
                  type="month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                  className="timer-month-input"
                  aria-label="选择统计月份"
                />
              </div>
              <div className="timer-kpi-val">
                <NumberTicker
                  value={monthStats?.month_duration_sec ?? 0}
                  format={(s) => formatDurationHuman(Math.round(s))}
                />
              </div>
              <div className="timer-kpi-sub">打卡 {monthStats?.month_checkin_days ?? 0} 天</div>
            </div>
          </div>

          <div className="card timer-hub-card">
            <div className="timer-hub-head">
              <div className="tabs timer-hub-tabs" role="tablist" aria-label="专注圣殿信息面板">
                {(
                  [
                    { key: 'suggestions', label: '今日建议', count: losSignals.length },
                    { key: 'history', label: '专注足迹', count: history.length },
                    { key: 'status', label: '状态概览', count: 0 },
                  ] as const
                ).map((t) => {
                  const activeTab = rightTab === t.key
                  return (
                    <button
                      key={t.key}
                      type="button"
                      role="tab"
                      aria-selected={activeTab}
                      className={`tab tab-motion ${activeTab ? 'active' : ''}`}
                      onClick={() => handleSelectRightTab(t.key)}
                    >
                      {activeTab && (
                        <motion.span
                          layoutId="timer-hub-tab"
                          className="tab-active-bg"
                          transition={SPRING_SNAPPY}
                          aria-hidden="true"
                        />
                      )}
                      <span className="tab-content row" style={{ gap: 5 }}>
                        <span>{t.label}</span>
                        {t.count > 0 && <span className="timer-hub-badge">{t.count}</span>}
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                {rightTab === 'suggestions' && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={losEvalBusy}
                    onClick={onRefreshLosSignals}
                    title="重新结合 5 大模块进度与当前心境评估建议"
                  >
                    <RefreshCw size={12} className={losEvalBusy ? 'spin' : undefined} />
                    {losEvalBusy ? '评估中…' : '刷新'}
                  </button>
                )}
                {rightTab === 'history' && (
                  <>
                    <SubjectSelect
                      subjects={userSubjects}
                      value={filterSubject}
                      onChange={setFilterSubject}
                      includeAllOption
                      extraSubjects={history.map((item) => item.subject_tag)}
                      width={112}
                      compact
                    />
                    <button className="btn btn-ghost btn-sm" onClick={() => void refreshAll()} title="刷新专注足迹">
                      <RefreshCw size={13} />
                    </button>
                  </>
                )}
                {rightTab === 'status' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={losBusy}
                    onClick={() => void handleRebuildLos(true)}
                    title="同步全部学习记录并生成 AI 心境点评"
                  >
                    <RefreshCw size={12} className={losBusy ? 'spin' : undefined} />
                    {losBusy ? '分析中…' : 'AI 洞察'}
                  </button>
                )}
              </div>
            </div>

            <div className="timer-hub-body">
              <AnimatePresence mode="wait" initial={false}>
                {rightTab === 'suggestions' && (
                  <motion.div
                    key="hub-suggestions"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -3 }}
                    transition={{ duration: 0.14 }}
                  >
                    <LosDispatchCard
                      embedded
                      signals={losSignals}
                      guardrail={losGuardrail}
                      adoption={losAdoption}
                      preference={losPreference}
                      busy={losEvalBusy}
                      companion={losCompanion}
                      onRefresh={onRefreshLosSignals}
                      onExecute={onExecuteLosSignal}
                      onFeedback={onFeedbackLosSignal}
                      onOpenSettings={onOpenSettings}
                    />
                  </motion.div>
                )}

                {rightTab === 'history' && (
                  <motion.div
                    key="hub-history"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -3 }}
                    transition={{ duration: 0.14 }}
                  >
                    {history.length === 0 ? (
                      <div className="empty-state" style={{ padding: '44px 16px' }}>
                        暂无专注记录，点击左侧开启今天的第一轮沉浸学习
                      </div>
                    ) : (
                      <div className="col" style={{ gap: 8 }}>
                        {history.map((item) => (
                          <div
                            key={item.id}
                            className="between"
                            style={{
                              padding: '10px 12px',
                              borderRadius: 11,
                              background: 'var(--bg-card-subtle)',
                              border: '1px solid var(--border-subtle)',
                            }}
                          >
                            <div>
                              <div className="row" style={{ gap: 8 }}>
                                <span
                                  style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: 99,
                                    background: getSubjectColor(item.subject_tag),
                                  }}
                                />
                                <strong style={{ fontSize: 13.5 }}>{item.subject_tag || '未分类'}</strong>
                                <span className={`badge ${item.status === 'completed' ? 'badge-success' : 'badge-warning'}`}>
                                  {item.status === 'completed' ? '已完成' : '已放弃'}
                                </span>
                              </div>
                              <div className="muted" style={{ marginTop: 2, fontSize: 11.5 }}>
                                {new Date(item.start_at).toLocaleString()}
                              </div>
                            </div>
                            <strong style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent)', fontSize: 13 }}>
                              {formatDurationHuman(item.duration_sec || 0)}
                            </strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </motion.div>
                )}

                {rightTab === 'status' && (() => {
                  const focus = losProfile?.focus_summary
                  const weakness = losProfile?.weakness_summary
                  const emotion = losProfile?.emotion_summary
                  const review = losProfile?.review_summary
                  const emotionMap: Record<string, string> = {
                    calm: '平静平稳',
                    happy: '状态积极',
                    anxious: '略感焦虑',
                    crushed: '有些疲惫',
                  }
                  const focusReady = focus?.status === 'ready'
                  const weakReady = weakness?.status === 'ready'
                  const emoReady = emotion?.status === 'ready'
                  const revReady = review?.status === 'ready'
                  const topSubjects = Array.isArray(weakness?.top_subjects)
                    ? (weakness.top_subjects as string[])
                    : []
                  const focusBySubject =
                    focus?.by_subject && typeof focus.by_subject === 'object'
                      ? Object.entries(focus.by_subject as Record<string, number>)
                          .filter(([, sec]) => Number(sec) > 0)
                          .sort((a, b) => Number(b[1]) - Number(a[1]))
                          .slice(0, 2)
                          .map(([k]) => k)
                      : []
                  const avgQuality =
                    typeof review?.avg_quality === 'number' ? Number(review.avg_quality) : null
                  const moodLabel =
                    (typeof emotion?.mood_label === 'string' && emotion.mood_label.trim()) ||
                    emotionMap[String(emotion?.latest_emotion || '')] ||
                    ''
                  const aiComment = typeof emotion?.ai_comment === 'string' ? emotion.ai_comment.trim() : ''
                  const aiPowered = Boolean(emotion?.ai_powered)
                  const hasAnyData = focusReady || weakReady || emoReady || revReady
                  return (
                    <motion.div
                      key="hub-status"
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -3 }}
                      transition={{ duration: 0.14 }}
                      className="col"
                      style={{ gap: 11 }}
                    >
                      <div className="grid-2" style={{ gap: 10 }}>
                        <div className="card-subtle" style={{ padding: 12 }}>
                          <div className="muted" style={{ fontSize: 12 }}>专注积累</div>
                          <div style={{ marginTop: 5, fontWeight: 600, fontSize: 13.5 }}>
                            {focusReady
                              ? `${Number(focus?.total_sessions || 0)} 次 · ${formatDurationHuman(Number(focus?.total_duration_sec || 0))}`
                              : '尚无记录'}
                          </div>
                          {focusBySubject.length > 0 && (
                            <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                              主攻：{focusBySubject.join('、')}
                            </div>
                          )}
                        </div>
                        <div className="card-subtle" style={{ padding: 12 }}>
                          <div className="muted" style={{ fontSize: 12 }}>错题攻克</div>
                          <div style={{ marginTop: 5, fontWeight: 600, fontSize: 13.5 }}>
                            {weakReady
                              ? `收录 ${Number(weakness?.wrong_added || 0)} 题 · 掌握 ${Number(weakness?.wrong_mastered || 0)} 题`
                              : '暂无错题'}
                          </div>
                          {topSubjects.length > 0 && (
                            <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                              重点关注：{topSubjects.join('、')}
                            </div>
                          )}
                        </div>
                        <div className="card-subtle" style={{ padding: 12 }}>
                          <div className="between">
                            <span className="muted" style={{ fontSize: 12 }}>近期心境</span>
                            {aiPowered && (
                              <span className="badge badge-gold" style={{ fontSize: 10, padding: '1px 6px' }}>
                                AI
                              </span>
                            )}
                          </div>
                          <div style={{ marginTop: 5, fontWeight: 600, fontSize: 13.5 }}>
                            {emoReady ? moodLabel || '平稳' : '与学伴聊天后更新'}
                          </div>
                        </div>
                        <div className="card-subtle" style={{ padding: 12 }}>
                          <div className="muted" style={{ fontSize: 12 }}>记忆复习</div>
                          <div style={{ marginTop: 5, fontWeight: 600, fontSize: 13.5 }}>
                            {revReady
                              ? `闪卡 ${Number(review?.flashcards_reviewed || 0)} 次 · 宫殿 ${Number(review?.palace_reviews || 0)} 次`
                              : '暂无复习记录'}
                          </div>
                          {avgQuality !== null && (
                            <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                              平均记忆度：{avgQuality.toFixed(1)} / 5
                            </div>
                          )}
                        </div>
                      </div>

                      {aiComment ? (
                        <div className="los-insight-box">
                          <div className="between" style={{ marginBottom: 4 }}>
                            <span className="row" style={{ gap: 5, fontSize: 11.5, fontWeight: 600, color: 'var(--accent)' }}>
                              <Sparkles size={12} />
                              {aiPowered ? 'AI 心境与学习点评' : '学习状态简评'}
                            </span>
                            {emotion?.ai_updated_at && (
                              <span className="muted" style={{ fontSize: 11 }}>
                                {new Date(emotion.ai_updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} 更新
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 12.5, lineHeight: 1.65, color: 'var(--text-primary)' }}>
                            {aiComment}
                          </div>
                        </div>
                      ) : hasAnyData ? (
                        <button
                          type="button"
                          className="los-insight-cta"
                          disabled={losBusy}
                          onClick={() => void handleRebuildLos(true)}
                        >
                          <Sparkles size={12} />
                          {losBusy ? '正在生成心境点评…' : '点击生成 AI 近期心境与学习状态点评'}
                        </button>
                      ) : null}
                    </motion.div>
                  )
                })()}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>

      {/* 场景选择抽屉 & 双轨混音抽屉 */}
      <FocusSceneDrawer
        open={sceneDrawerOpen}
        onClose={() => setSceneDrawerOpen(false)}
        selectedSceneId={selectedSceneId}
        customWallpapers={customWallpapers}
        onSelectScene={handleSelectScene}
        onImportWallpaper={() => void handleImportWallpaper(false)}
        onImportWallpaperEngine={() => void handleImportWallpaper(true)}
        onRemoveWallpaper={(f) => void handleRemoveWallpaper(f)}
      />
      <FocusAudioDrawer
        open={audioDrawerOpen}
        onClose={() => setAudioDrawerOpen(false)}
        ambientId={ambientId}
        ambientVolume={ambientVol}
        onSelectAmbient={handleSelectAmbient}
        onAmbientVolumeChange={handleAmbientVolume}
        customTracks={customTracks}
        activeTrackId={activeTrackId}
        musicPlaying={musicPlaying}
        musicVolume={musicVol}
        playMode={playMode}
        onToggleMusicTrack={handleToggleMusicTrack}
        onMusicPlayPause={handleMusicPlayPause}
        onMusicPrev={() => playNextTrack(-1)}
        onMusicNext={() => playNextTrack(1)}
        onCyclePlayMode={() => setPlayMode((m) => (m === 'list' ? 'single' : m === 'single' ? 'shuffle' : 'list'))}
        onMusicVolumeChange={handleMusicVolume}
        onImportMusic={() => void handleImportMusic()}
        onRemoveCustomTrack={(f) => void handleRemoveCustomTrack(f)}
      />
      <WeeklyReportModal
        open={weeklyReportOpen}
        onClose={() => setWeeklyReportOpen(false)}
        companion={losCompanion}
        companionStyle={losCompanion.style}
        onToast={onToast}
      />
    </div>
  )
}
