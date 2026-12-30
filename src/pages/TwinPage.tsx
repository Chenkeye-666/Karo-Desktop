import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { autoUpdate, flip, FloatingPortal, offset, shift, useFloating } from '@floating-ui/react'
import {
  AlertCircle,
  ArrowRight,
  Bell,
  BookMarked,
  CheckCircle2,
  Clock,
  Film,
  Flame,
  Heart,
  History,
  Layers,
  LayoutPanelLeft,
  Loader2,
  Plus,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { CompanionMediaMap, CompanionSlot } from '../../electron/media'
import { api } from '../api/client'
import { AmbientParticles } from '../components/AmbientParticles'
import { CompanionMediaStage } from '../components/CompanionMediaStage'
import { CompanionStudioModal } from '../components/CompanionStudioModal'
import { type CompanionBrief, LosModuleBanner } from '../components/LosDispatchUI'
import { NumberTicker } from '../components/MagicEffects'
import { MarkdownView } from '../components/MarkdownView'
import {
  ANIME_COMPANIONS,
  buildCustomPersonaPayload,
  buildStudyAwareGreeting,
  type CompanionStudySnapshot,
  type CustomOcProfile,
  filterCleanProactive,
  isCustomAvatarId,
  loadCallNames,
  loadCustomOcs,
  notifyCompanionChanged,
  removeCustomOcFromList,
  resolveCompanion,
  resolveProactiveNote,
  saveCallName,
  saveCustomOcs,
  upsertCustomOc,
} from '../constants/companions'
import { LOS_DISPATCH_EVENT, type LosDispatchDetail, requestLosRefresh } from '../constants/losDispatch'
import { SPRING_DRAWER, SPRING_POP, SPRING_SNAPPY, TRANSITION_FADE } from '../constants/motion'
import type {
  LosFeedbackAction,
  LosSignal,
  TwinAvatarId,
  TwinAgentClientAction,
  TwinMemoryItem,
  TwinMessage,
  TwinMood,
  TwinProactiveItem,
  TwinProfile,
  TwinQuickScene,
  TwinToolRunItem,
} from '../types/api'
import {
  type CompanionMotionState,
  hasAnyMotionVideo,
  resolvePreviewDurationMs,
} from '../utils/companionMotion'

interface TwinPageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  isActive?: boolean
  focusSceneId?: string
  onViewModeChange?: (mode: 'standard' | 'theater') => void
  losSignal?: LosSignal | null
  losCompanion?: CompanionBrief
  onExecuteLosSignal?: (signal: LosSignal) => void
  onFeedbackLosSignal?: (signal: LosSignal, action: Exclude<LosFeedbackAction, 'accepted'>) => void
  onExecuteAgentAction?: (action: TwinAgentClientAction) => void
}

const MEMORY_TYPE_LABELS: Record<string, string> = {
  weakness: '薄弱点',
  goal: '目标',
  habit: '习惯',
  emotion: '情绪',
  fact: '背景',
}

const QUICK_SCENE_ORDER: TwinQuickScene[] = ['scold', 'comfort', 'plan', 'quiz', 'chat']
const VIEW_MODE_KEY = 'karo_twin_view_mode_v1'

export function TwinPage({
  onToast,
  isActive = true,
  focusSceneId = 'sanctuary',
  onViewModeChange,
  losSignal = null,
  losCompanion,
  onExecuteLosSignal,
  onFeedbackLosSignal,
  onExecuteAgentAction,
}: TwinPageProps) {
  const [profile, setProfile] = useState<TwinProfile | null>(null)
  const [mood, setMood] = useState<TwinMood | null>(null)
  const [messages, setMessages] = useState<TwinMessage[]>([])
  const [nextBeforeId, setNextBeforeId] = useState<number | null>(null)
  const [proactive, setProactive] = useState<TwinProactiveItem[]>([])

  const [studySnap, setStudySnap] = useState<CompanionStudySnapshot>({
    todayFocusMin: 0,
    streak: 0,
    dueFlashcards: 0,
    wrongSubjects: [],
  })

  const [viewMode, setViewMode] = useState<'standard' | 'theater'>(() => {
    try {
      return localStorage.getItem(VIEW_MODE_KEY) === 'theater' ? 'theater' : 'standard'
    } catch {
      return 'standard'
    }
  })

  const [customOcs, setCustomOcs] = useState<CustomOcProfile[]>(() => loadCustomOcs())
  const [callNames, setCallNames] = useState<Record<string, string>>(() => loadCallNames())

  const [studioOpen, setStudioOpen] = useState(false)
  const [studioTab, setStudioTab] = useState<'bond' | 'motion' | 'oc'>('bond')
  const [studioOcCreate, setStudioOcCreate] = useState(false)
  const [theaterDrawer, setTheaterDrawer] = useState<'none' | 'log' | 'memory'>('none')

  // L2 Multi-State Video Media Map & Motion State
  const [mediaMap, setMediaMap] = useState<CompanionMediaMap>({})
  const [pokeMotionActive, setPokeMotionActive] = useState(false)
  const [happyPulseActive, setHappyPulseActive] = useState(false)
  const [previewStateOverride, setPreviewStateOverride] = useState<CompanionMotionState | null>(null)
  const [replayToken, setReplayToken] = useState(0)
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const happyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [confirmClearChat, setConfirmClearChat] = useState(false)
  const clearConfirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Poke interaction state
  const [pokeBubble, setPokeBubble] = useState<string | null>(null)
  const [pokeSeq, setPokeSeq] = useState(0)
  const [poking, setPoking] = useState(false)
  const pokeIdxRef = useRef(0)
  const pokeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showPokeBubble = Boolean(pokeBubble && isActive)
  const {
    refs: pokeRefs,
    floatingStyles: pokeFloatingStyles,
    placement: pokePlacement,
  } = useFloating({
    open: showPokeBubble,
    placement: 'right-start',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset({
        mainAxis: viewMode === 'theater' ? 18 : 14,
        crossAxis: viewMode === 'theater' ? 32 : 54,
      }),
      flip({
        padding: 14,
        fallbackPlacements: ['left-start', 'bottom'],
      }),
      shift({ padding: 14 }),
    ],
  })

  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamDraft, setStreamDraft] = useState('')
  const [liveToolRuns, setLiveToolRuns] = useState<TwinToolRunItem[]>([])
  const [msgToolRuns, setMsgToolRuns] = useState<Record<number, TwinToolRunItem[]>>({})
  const abortRef = useRef<AbortController | null>(null)
  const streamEndRef = useRef<HTMLDivElement | null>(null)
  const switchSeqRef = useRef(0)

  const [memTab, setMemTab] = useState<'list' | 'search'>('list')
  const [memories, setMemories] = useState<TwinMemoryItem[]>([])
  const [memQuery, setMemQuery] = useState('')
  const [searchResults, setSearchResults] = useState<TwinMemoryItem[]>([])
  const [personalizedEnabled, setPersonalizedEnabled] = useState(true)

  useEffect(() => {
    const onTourStep = (e: Event) => {
      const detail = (e as CustomEvent<{ nav?: string }>).detail
      if (detail?.nav === 'twin') {
        setViewMode('standard')
      }
    }
    window.addEventListener('xingye:tour-step', onTourStep)
    return () => window.removeEventListener('xingye:tour-step', onTourStep)
  }, [])

  useEffect(() => {
    const onLosDispatch = (e: Event) => {
      const detail = (e as CustomEvent<LosDispatchDetail>).detail
      if (!detail || detail.targetModule !== 'twin') return
      const p = detail.signal.action_payload || {}
      const prefill = typeof p.prefill === 'string' ? p.prefill.trim() : ''
      if (prefill && !streaming) {
        setInput(prefill)
      }
    }
    window.addEventListener(LOS_DISPATCH_EVENT, onLosDispatch)
    return () => window.removeEventListener(LOS_DISPATCH_EVENT, onLosDispatch)
  }, [streaming])

  const rawAvatarId: TwinAvatarId = (profile?.avatar_id as TwinAvatarId) || 'a1'
  const currentAvatarId: TwinAvatarId =
    isCustomAvatarId(rawAvatarId) && !customOcs.some((c) => c.id === rawAvatarId)
      ? 'a1'
      : rawAvatarId
  const activeCustomOc = useMemo(
    () => (isCustomAvatarId(currentAvatarId) ? customOcs.find((c) => c.id === currentAvatarId) || null : null),
    [currentAvatarId, customOcs]
  )
  const activeChar = useMemo(
    () => resolveCompanion(currentAvatarId, customOcs),
    [currentAvatarId, customOcs]
  )
  const activeMediaSlots = mediaMap[currentAvatarId]
  const activePosterUrl = activeMediaSlots?.poster?.url || activeChar.img
  const activeAvatarUrl =
    activeMediaSlots?.poster?.source === 'custom'
      ? activeMediaSlots.poster.url
      : activeChar.avatar
  const activeHasLiveVideo = hasAnyMotionVideo(activeMediaSlots)
  const activeCallName = callNames[currentAvatarId]?.trim() || activeChar.defaultCallName

  const dynamicGreeting = useMemo(
    () => buildStudyAwareGreeting(activeChar, activeCallName, studySnap),
    [activeChar, activeCallName, studySnap]
  )

  const displayProactive = useMemo(
    () => proactive.map((item) => resolveProactiveNote(activeChar, activeCallName, item)),
    [activeCallName, activeChar, proactive]
  )

  const loadStudySnapshot = useCallback(async () => {
    const [statsRes, cardRes, wrongRes] = await Promise.all([
      api.getTimerStats('week').catch(() => null),
      api.listFlashcards({ due_only: true, page: 1, page_size: 1 }).catch(() => null),
      api.listWrongs({ review_status: 'new' }).catch(() => null),
    ])
    const wrongSubjects: string[] = []
    for (const w of wrongRes?.items || []) {
      if (w.subject_tag && !wrongSubjects.includes(w.subject_tag)) {
        wrongSubjects.push(w.subject_tag)
      }
      if (wrongSubjects.length >= 3) break
    }
    setStudySnap({
      todayFocusMin: Math.floor((statsRes?.today_duration_sec || 0) / 60),
      streak: statsRes?.streak || 0,
      dueFlashcards: cardRes?.due_count || 0,
      wrongSubjects,
    })
  }, [])

  const clickedProactiveIdsRef = useRef<Set<number>>(new Set())
  const callNamesRef = useRef(callNames)
  callNamesRef.current = callNames
  const customOcsRef = useRef(customOcs)
  customOcsRef.current = customOcs

  const fetchProactiveNotes = useCallback(async (avatarId: TwinAvatarId) => {
    const ocs = customOcsRef.current
    const char = resolveCompanion(avatarId, ocs)
    const callName = (callNamesRef.current[avatarId] || char.defaultCallName || '').trim()
    const customOc = isCustomAvatarId(avatarId) ? ocs.find((c) => c.id === avatarId) : undefined
    try {
      const proRes = await api.getTwinProactive({
        call_name: callName || undefined,
        companion_name: customOc?.name?.trim() || undefined,
        companion_style: customOc?.style?.trim() || undefined,
      })
      setProactive(filterCleanProactive(proRes.items || []))
    } catch {
      // 小纸条为后台增强提醒，拉取失败不阻断学伴主页面
    }
  }, [])

  const loadAll = useCallback(async () => {
    try {
      const [prof, moodRes, msgRes, memRes] = await Promise.all([
        api.getTwinProfile(),
        api.getTwinMood(),
        api.getTwinMessages(undefined, 30),
        api.listTwinMemories(undefined, 1, 30),
      ])
      setProfile(prof)
      setMood(moodRes)
      setMessages([...(msgRes.items || [])].reverse())
      setNextBeforeId(msgRes.next_before_id)
      setMemories(memRes.items || [])
      setPersonalizedEnabled(memRes.personalized_enabled)

      // 异步拉取混合机制小纸条（不阻塞首屏渲染，同时带上当前称呼与自定义人设）
      void fetchProactiveNotes(prof.avatar_id)

      // 为当前激活学伴登记今日首次问候羁绊（每角色每日幂等一次），若有加分立即刷新展示
      const loginRes = await api.reportIntimacy('daily_login', prof.avatar_id).catch(() => null)
      if (loginRes && (loginRes.delta ?? 0) > 0) {
        const refreshed = await api.getTwinProfile().catch(() => null)
        if (refreshed) setProfile(refreshed)
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载学伴数据失败', 'error')
    }
  }, [fetchProactiveNotes, onToast])

  useEffect(() => {
    void loadAll()
    void loadStudySnapshot()
    if (window.karoDesktop) {
      void window.karoDesktop.listCompanionMedia().then(setMediaMap).catch(() => undefined)
    }
  }, [loadAll, loadStudySnapshot])

  useEffect(() => {
    onViewModeChange?.(viewMode)
  }, [viewMode, onViewModeChange])

  useEffect(() => {
    if (isActive) {
      void loadStudySnapshot()
      if (profile?.avatar_id) {
        void fetchProactiveNotes(profile.avatar_id)
      }
    } else {
      setPokeBubble(null)
    }
  }, [isActive, loadStudySnapshot, fetchProactiveNotes, profile?.avatar_id])

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, streamDraft])

  useEffect(() => {
    return () => {
      if (pokeTimerRef.current) clearTimeout(pokeTimerRef.current)
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current)
      if (happyTimerRef.current) clearTimeout(happyTimerRef.current)
      if (clearConfirmTimerRef.current) clearTimeout(clearConfirmTimerRef.current)
    }
  }, [])

  function handleToggleViewMode(next: 'standard' | 'theater') {
    setViewMode(next)
    setTheaterDrawer('none')
    setPokeBubble(null)
    try {
      localStorage.setItem(VIEW_MODE_KEY, next)
    } catch {
      // ignore
    }
  }

  async function handleSwitchAvatar(id: TwinAvatarId) {
    if (id === currentAvatarId) return
    if (streaming) {
      onToast('请等待当前回复完成或先点击停止', 'info')
      return
    }
    const seq = ++switchSeqRef.current
    try {
      const [updated, msgRes] = await Promise.all([
        api.setTwinAvatar(id),
        api.getTwinMessages(undefined, 30, id),
      ])
      if (switchSeqRef.current !== seq) return
      setProfile(updated)
      setMessages([...(msgRes.items || [])].reverse())
      setNextBeforeId(msgRes.next_before_id)
      setPokeBubble(null)
      setPokeMotionActive(false)
      setHappyPulseActive(false)
      setPreviewStateOverride(null)
      setConfirmClearChat(false)
      const nextChar = resolveCompanion(id, customOcs)
      notifyCompanionChanged(id)
      onToast(`已切换学伴：${nextChar.name}`, 'success')
      void fetchProactiveNotes(id)

      const loginRes = await api.reportIntimacy('daily_login', id).catch(() => null)
      if (switchSeqRef.current === seq && loginRes && (loginRes.delta ?? 0) > 0) {
        const refreshed = await api.getTwinProfile().catch(() => null)
        if (switchSeqRef.current === seq && refreshed) setProfile(refreshed)
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '切换失败', 'error')
    }
  }

  function handlePokePortrait() {
    const lines = activeChar.pokeLines
    const line = lines[pokeIdxRef.current % lines.length]
    pokeIdxRef.current += 1
    setPokeBubble(line)
    setPokeSeq((n) => n + 1)
    setPoking(false)
    requestAnimationFrame(() => setPoking(true))

    if (activeMediaSlots?.poke) {
      setPokeMotionActive(true)
      setReplayToken((n) => n + 1)
    }

    if (pokeTimerRef.current) clearTimeout(pokeTimerRef.current)
    pokeTimerRef.current = setTimeout(() => {
      setPokeBubble(null)
      setPoking(false)
    }, 4400)
  }

  async function handleImportSlotMedia(slot: CompanionSlot) {
    if (!window.karoDesktop) {
      onToast('动态立绘导入仅在桌面客户端可用', 'info')
      return
    }
    const res = await window.karoDesktop.importCompanionSlotMedia(currentAvatarId, slot)
    if (res.canceled) return
    if (res.error) {
      onToast(res.error, 'error')
      return
    }
    if (res.media) {
      setMediaMap(res.media)
      if (slot === 'poster') notifyCompanionChanged(currentAvatarId)
      onToast('素材已导入并立即生效', 'success')
    }
  }

  async function handleRemoveSlotMedia(slot: CompanionSlot) {
    if (!window.karoDesktop) return
    const next = await window.karoDesktop.removeCompanionSlotMedia(currentAvatarId, slot)
    setMediaMap(next)
    if (slot === 'poster') notifyCompanionChanged(currentAvatarId)
    onToast('已恢复默认立绘', 'info')
  }

  function handlePreviewMotionState(state: CompanionMotionState) {
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current)
    if (state === 'poke') {
      setPokeMotionActive(true)
      setReplayToken((n) => n + 1)
      return
    }
    setPreviewStateOverride(state)
    const previewMs = resolvePreviewDurationMs(activeMediaSlots?.[state]?.durationMs)
    previewTimerRef.current = setTimeout(() => {
      setPreviewStateOverride(null)
    }, previewMs)
  }

  function handleSaveCallName(nextName: string) {
    setCallNames(saveCallName(currentAvatarId, nextName))
  }

  function handleSaveCustomOc(nextOc: CustomOcProfile, switchToOc: boolean) {
    const nextList = upsertCustomOc(customOcs, nextOc)
    setCustomOcs(nextList)
    saveCustomOcs(nextList)
    if (switchToOc) {
      const saved = nextList.find((c) => c.id === nextOc.id) || nextList[nextList.length - 1]
      if (saved) void handleSwitchAvatar(saved.id)
    } else if (nextOc.id === currentAvatarId) {
      notifyCompanionChanged(currentAvatarId)
    }
  }

  async function handleDeleteCustomOc(id: TwinAvatarId) {
    const nextList = removeCustomOcFromList(customOcs, id)
    setCustomOcs(nextList)
    saveCustomOcs(nextList)
    if (window.karoDesktop) {
      const nextMedia = await window.karoDesktop.removeAllCompanionMedia(id).catch(() => null)
      if (nextMedia) setMediaMap(nextMedia)
    }
    if (currentAvatarId === id) {
      await handleSwitchAvatar('a1')
    } else {
      notifyCompanionChanged(currentAvatarId)
    }
    onToast('自定义角色已删除', 'info')
  }

  async function handleLoadMore() {
    if (!nextBeforeId) return
    const targetAvatarId = currentAvatarId
    try {
      const older = await api.getTwinMessages(nextBeforeId, 30, targetAvatarId)
      setMessages((prev) => [...[...(older.items || [])].reverse(), ...prev])
      setNextBeforeId(older.next_before_id)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载历史失败', 'error')
    }
  }

  async function handleSend(textOverride?: string, quickScene?: TwinQuickScene) {
    const content = (textOverride ?? input).trim()
    if (!content || streaming) return

    const targetAvatarId = currentAvatarId
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setStreaming(true)
    setStreamDraft('')
    setLiveToolRuns([])
    if (!textOverride) setInput('')

    const optimisticUser: TwinMessage = {
      id: -Date.now(),
      avatar_id: targetAvatarId,
      role: 'user',
      content,
      created_at: new Date().toISOString(),
    }
    setMessages((prev) => [...prev, optimisticUser])

    try {
      let acc = ''
      const done = await api.sendTwinMessageStream(
        content,
        {
          signal: ctrl.signal,
          onDelta: (chunk) => {
            acc += chunk
            setStreamDraft(acc)
          },
          onToolCall: (ev) => {
            setLiveToolRuns((prev) => [
              ...prev,
              {
                call_id: ev.call_id,
                name: ev.name,
                label: ev.label,
                status: 'running',
              },
            ])
          },
          onToolResult: (ev) => {
            setLiveToolRuns((prev) => {
              const exists = prev.some((r) => r.call_id === ev.call_id)
              const updated: TwinToolRunItem = {
                call_id: ev.call_id,
                name: ev.name,
                label: ev.label,
                status: ev.ok ? 'done' : 'error',
                ok: ev.ok,
                summary: ev.summary,
                client_action: ev.client_action || null,
              }
              if (!exists) return [...prev, updated]
              return prev.map((r) => (r.call_id === ev.call_id ? updated : r))
            })
          },
        },
        {
          avatar_id: targetAvatarId,
          user_call_name: activeCallName,
          quick_scene: quickScene,
          ...(activeCustomOc
            ? { custom_persona: buildCustomPersonaPayload(activeCustomOc) }
            : {}),
        }
      )
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUser.id),
        done.user_message,
        done.message,
      ])
      if (done.tool_runs && done.tool_runs.length > 0) {
        const finalizedRuns: TwinToolRunItem[] = done.tool_runs.map((r) => ({
          ...r,
          status: r.ok === false ? 'error' : 'done',
        }))
        setMsgToolRuns((prev) => ({ ...prev, [done.message.id]: finalizedRuns }))
        void loadStudySnapshot()
        const autoTimerAction = (done.client_actions || []).find(
          (act) => act.target_module === 'timer' && Boolean(act.payload?.auto_start)
        )
        if (autoTimerAction && onExecuteAgentAction) {
          onExecuteAgentAction(autoTimerAction)
        }
      }
      setStreamDraft('')
      setLiveToolRuns([])

      await api.reportIntimacy('chat', targetAvatarId).catch(() => undefined)
      const [prof, moodRes, memRes] = await Promise.all([
        api.getTwinProfile(),
        api.getTwinMood(),
        api.listTwinMemories(undefined, 1, 30),
      ])
      setProfile(prof)
      setMood(moodRes)
      setMemories(memRes.items || [])
      if (moodRes.emotion === 'happy') {
        setHappyPulseActive(true)
        if (happyTimerRef.current) clearTimeout(happyTimerRef.current)
        happyTimerRef.current = setTimeout(() => setHappyPulseActive(false), 10_000)
      } else {
        setHappyPulseActive(false)
      }
      requestLosRefresh({ useAi: false, silent: true })
      void fetchProactiveNotes(targetAvatarId)
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id))
      if (!textOverride) setInput(content)
      setStreamDraft('')
      setLiveToolRuns([])
      if ((err as Error).name !== 'AbortError') {
        onToast(err instanceof Error ? err.message : '发送失败', 'error')
      } else {
        onToast('已停止生成', 'info')
      }
    } finally {
      abortRef.current = null
      setStreaming(false)
    }
  }

  async function handleResetMood() {
    try {
      const nextMood = await api.resetTwinMood('calm')
      setMood(nextMood)
      setHappyPulseActive(false)
      setProfile((prev) => (prev ? { ...prev, emotion: 'calm' } : prev))
      onToast('已恢复平静待机状态', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '恢复心境失败', 'error')
    }
  }

  async function handleClearMessages() {
    if (streaming) {
      onToast('请等待当前回复完成或先点击停止', 'info')
      return
    }
    if (!confirmClearChat) {
      setConfirmClearChat(true)
      if (clearConfirmTimerRef.current) clearTimeout(clearConfirmTimerRef.current)
      clearConfirmTimerRef.current = setTimeout(() => setConfirmClearChat(false), 3500)
      return
    }
    setConfirmClearChat(false)
    if (clearConfirmTimerRef.current) clearTimeout(clearConfirmTimerRef.current)
    const targetAvatarId = currentAvatarId
    try {
      await api.clearTwinMessages(targetAvatarId)
      setMessages([])
      setNextBeforeId(null)
      setHappyPulseActive(false)
      const nextMood = await api.getTwinMood().catch(() => null)
      if (nextMood) setMood(nextMood)
      setProfile((prev) => (prev ? { ...prev, emotion: 'calm' } : prev))
      onToast(`已清空与 ${activeChar.name} 的当前对话并恢复平静状态`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '清空对话失败', 'error')
    }
  }

  async function handleSearchMemories() {
    if (!memQuery.trim()) return
    try {
      const res = await api.searchTwinMemories(memQuery.trim(), 8)
      setSearchResults(res.items || [])
      setPersonalizedEnabled(res.personalized_enabled)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '搜索记忆失败', 'error')
    }
  }

  async function handleDeleteMemory(id: number) {
    try {
      await api.deleteTwinMemory(id)
      setMemories((prev) => prev.filter((m) => m.id !== id))
      setSearchResults((prev) => prev.filter((m) => m.id !== id))
      onToast('记忆条目已删除', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  const level = profile?.level ?? 1
  const levelTitle = profile?.level_title || '初识同桌'
  const intimacy = profile?.intimacy ?? 0
  const levelThresholds = [0, 20, 60, 120]
  const nextGoal = levelThresholds[level] ?? null
  const floorVal = levelThresholds[level - 1] ?? 0
  const intimacyPct = nextGoal
    ? Math.min(100, Math.round(((intimacy - floorVal) / Math.max(1, nextGoal - floorVal)) * 100))
    : 100

  const moodKey = mood?.emotion || 'calm'
  const currentMotionState: CompanionMotionState = previewStateOverride
    ? previewStateOverride
    : streaming
      ? 'thinking'
      : pokeMotionActive
        ? 'poke'
        : happyPulseActive
          ? 'happy'
          : 'idle'

  const latestAssistantMsg = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return messages[i]
    }
    return null
  }, [messages])

  const rosterItems = useMemo(
    () => [
      ...ANIME_COMPANIONS.map((c) => ({
        id: c.id,
        name: c.name,
        img: mediaMap[c.id]?.poster?.source === 'custom' ? mediaMap[c.id]?.poster?.url || c.avatar : c.avatar,
        sub: c.roleTitle,
        isCustom: false,
      })),
      ...customOcs.map((oc) => ({
        id: oc.id,
        name: oc.name,
        img: mediaMap[oc.id]?.poster?.url || oc.portraitUrl || '',
        sub: oc.title || '自定义角色',
        isCustom: true,
      })),
    ],
    [customOcs, mediaMap]
  )

  const openBondModal = () => {
    setStudioOcCreate(false)
    setStudioTab('bond')
    setStudioOpen(true)
  }

  const openMotionModal = () => {
    setStudioOcCreate(false)
    setStudioTab('motion')
    setStudioOpen(true)
  }

  const openOcModal = (createNew = false) => {
    setStudioOcCreate(createNew)
    setStudioTab('oc')
    setStudioOpen(true)
  }

  const pokeSide = pokePlacement.startsWith('left')
    ? 'left'
    : pokePlacement.startsWith('bottom')
      ? 'bottom'
      : 'right'

  const renderPokePortal = () => (
    <FloatingPortal>
      <AnimatePresence>
        {showPokeBubble && pokeBubble && (
          <div
            ref={pokeRefs.setFloating}
            style={{
              ...pokeFloatingStyles,
              zIndex: 940,
              '--char-accent': activeChar.accent,
            } as React.CSSProperties}
          >
            <motion.div
              key={pokeSeq}
              className={`poke-comic-bubble side-${pokeSide} ${viewMode === 'theater' ? 'is-theater' : ''}`}
              initial={{
                opacity: 0,
                scale: 0.86,
                x: pokeSide === 'left' ? 10 : pokeSide === 'right' ? -10 : 0,
                y: pokeSide === 'bottom' ? -8 : 0,
              }}
              animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
              exit={{
                opacity: 0,
                scale: 0.92,
                x: pokeSide === 'left' ? 6 : pokeSide === 'right' ? -6 : 0,
                y: pokeSide === 'bottom' ? -4 : 0,
              }}
              transition={SPRING_POP}
              onClick={() => setPokeBubble(null)}
              title="点击收起气泡"
            >
              <span className="poke-comic-tail" aria-hidden="true" />
              <div className="poke-comic-header">
                <Sparkles size={12} color={activeChar.accent} />
                <span className="poke-comic-name">{activeChar.name}</span>
              </div>
              <div className="poke-comic-text">{pokeBubble}</div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </FloatingPortal>
  )

  // ==================== 模式二：Galgame 剧场模式 ====================
  if (viewMode === 'theater') {
    const dialogueText = streaming
      ? streamDraft || '正在想怎么回复你…'
      : latestAssistantMsg?.content || dynamicGreeting

    return (
      <div className="vn-stage" style={{ '--char-accent': activeChar.accent } as React.CSSProperties}>
        {/* 角色柔焦光影背景 + 星尘微粒（暂缓启用白底抠图换背景） */}
        <img className="vn-backdrop" src={activePosterUrl} alt="" aria-hidden="true" />
        <div className={`vn-atmosphere mood-${moodKey}`} />
        <AmbientParticles preset="stars" active={isActive} />

        {/* 顶部悬浮玻璃导航栏 */}
        <div className="vn-topbar">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {rosterItems.map((item) => {
              const selected = currentAvatarId === item.id
              return (
                <button
                  key={item.id}
                  className={`vn-char-pill ${selected ? 'active' : ''}`}
                  onClick={() => void handleSwitchAvatar(item.id)}
                >
                  {item.img ? (
                    <img src={item.img} alt={item.name} />
                  ) : (
                    <span className="vn-char-pill-plus"><Sparkles size={12} /></span>
                  )}
                  <span>{item.name}</span>
                </button>
              )
            })}
            <button
              className="vn-char-pill"
              title="新建自定义角色"
              onClick={() => openOcModal(true)}
            >
              <span className="vn-char-pill-plus"><Plus size={12} /></span>
              <span>新建</span>
            </button>
          </div>

          <div className="row" style={{ gap: 8 }}>
            <button className="glass-btn" onClick={openBondModal}>
              <Heart size={13} color="#e6b873" fill="#e6b873" /> Lv.{level} {levelTitle}
            </button>
            <button className="glass-btn" onClick={openMotionModal}>
              <Film size={13} /> 动态立绘
            </button>
            <button className="glass-btn" onClick={() => openOcModal(false)}>
              <Sparkles size={13} /> {activeCustomOc ? '编辑角色' : '自定义角色'}
            </button>
            <button
              className={`glass-btn ${theaterDrawer === 'log' ? 'active' : ''}`}
              onClick={() => setTheaterDrawer((d) => (d === 'log' ? 'none' : 'log'))}
            >
              <History size={13} /> 对话回顾
            </button>
            <button
              className={`glass-btn ${theaterDrawer === 'memory' ? 'active' : ''}`}
              onClick={() => setTheaterDrawer((d) => (d === 'memory' ? 'none' : 'memory'))}
            >
              <BookMarked size={13} /> 记忆 ({memories.length})
            </button>
            <button className="glass-btn active" onClick={() => handleToggleViewMode('standard')}>
              <LayoutPanelLeft size={13} /> 返回日常模式
            </button>
          </div>
        </div>

        {/* 中央可互动二次元立绘 */}
        <div className="vn-stage-center">
          <div
            ref={pokeRefs.setReference}
            className={`vn-portrait-frame mood-${moodKey} ${poking ? 'poking' : ''}`}
            onClick={handlePokePortrait}
            title={`戳一戳 ${activeChar.name}`}
          >
            <CompanionMediaStage
              posterUrl={activePosterUrl}
              alt={activeChar.name}
              slots={activeMediaSlots}
              motionState={currentMotionState}
              active={isActive && viewMode === 'theater'}
              replayToken={replayToken}
              onOneShotComplete={() => setPokeMotionActive(false)}
            />
            <div className="vn-portrait-hint">戳一戳互动</div>
          </div>
        </div>
        {renderPokePortal()}

        {/* 底部经典 Galgame 对话框 */}
        <div className="vn-dialogue-shell">
          <div className="vn-nameplate-row">
            <div className="vn-nameplate">
              <span className="vn-name-main">{activeChar.name}</span>
              <span className="vn-name-sub">{activeChar.roleTitle}</span>
            </div>
            <div className="row" style={{ gap: 8 }}>
              {studySnap.todayFocusMin > 0 && (
                <span className="glass-pill" style={{ fontSize: 11.5 }}>
                  <Clock size={11} color="#e6b873" /> 今日专注 {studySnap.todayFocusMin} 分钟
                </span>
              )}
              {studySnap.streak > 0 && (
                <span className="glass-pill" style={{ fontSize: 11.5 }}>
                  <Flame size={11} color="#e6b873" /> 连签 {studySnap.streak} 天
                </span>
              )}
              {mood?.label && (
                <span className="glass-pill" style={{ fontSize: 11.5 }}>
                  {mood.label}
                </span>
              )}
            </div>
          </div>

          <div className="vn-dialogue-box">
            <div className="vn-dialogue-content">
              <MarkdownView content={dialogueText} />
            </div>

            <div className="vn-quick-row">
              {QUICK_SCENE_ORDER.map((sceneKey) => {
                const sc = activeChar.scenePrompts[sceneKey]
                return (
                  <button
                    key={sceneKey}
                    className="vn-scene-chip"
                    disabled={streaming}
                    onClick={() => void handleSend(sc.message, sceneKey)}
                  >
                    {sc.label}
                  </button>
                )
              })}
            </div>

            <div className="vn-input-row">
              <input
                className="vn-input"
                placeholder={`对 ${activeChar.name} 说点什么…（Enter 发送）`}
                maxLength={500}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
              />
              {streaming ? (
                <button className="btn btn-danger btn-sm" onClick={() => abortRef.current?.abort()}>
                  <Square size={13} /> 停止
                </button>
              ) : (
                <button className="btn btn-primary btn-sm" disabled={!input.trim()} onClick={() => void handleSend()}>
                  <Send size={13} /> 发送
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 剧场模式侧滑抽屉：对话回顾 / 长期记忆 */}
        <AnimatePresence>
          {theaterDrawer !== 'none' && (
            <motion.div
              className="studio-drawer-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={TRANSITION_FADE}
              onClick={() => setTheaterDrawer('none')}
            >
              <motion.div
                className="studio-drawer"
                style={{ width: 440 }}
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={SPRING_DRAWER}
                onClick={(e) => e.stopPropagation()}
              >
              <div className="between" style={{ marginBottom: 14 }}>
                <strong style={{ fontFamily: 'var(--font-serif)', fontSize: 18 }}>
                  {theaterDrawer === 'log' ? `${activeChar.name} 的对话回顾` : `长期记忆（${memories.length}）`}
                </strong>
                <div className="row" style={{ gap: 6 }}>
                  {theaterDrawer === 'log' && messages.length > 0 && (
                    <button
                      className={`btn btn-sm ${confirmClearChat ? 'btn-danger' : 'btn-ghost'}`}
                      onClick={() => void handleClearMessages()}
                    >
                      <Trash2 size={13} /> {confirmClearChat ? '再点确认清空' : '清空对话'}
                    </button>
                  )}
                  <button className="btn btn-ghost btn-sm" onClick={() => setTheaterDrawer('none')}>
                    <X size={16} />
                  </button>
                </div>
              </div>

              {theaterDrawer === 'log' ? (
                <div className="studio-drawer-scroll col" style={{ gap: 10 }}>
                  {nextBeforeId && (
                    <button className="btn btn-sm btn-ghost" onClick={() => void handleLoadMore()}>
                      加载更早对话
                    </button>
                  )}
                  {messages.length === 0 ? (
                    <div className="empty-state">还没有对话记录</div>
                  ) : (
                    messages.map((m) => (
                      <div key={m.id} className="card-subtle" style={{ padding: '10px 12px' }}>
                        <div className="between" style={{ marginBottom: 4, fontSize: 11.5 }}>
                          <strong style={{ color: m.role === 'assistant' ? activeChar.accent : 'var(--text-primary)' }}>
                            {m.role === 'assistant' ? activeChar.name : activeCallName}
                          </strong>
                          <span className="muted">{new Date(m.created_at).toLocaleTimeString()}</span>
                        </div>
                        <MarkdownView content={m.content} />
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="studio-drawer-scroll col" style={{ gap: 8 }}>
                  {memories.length === 0 ? (
                    <div className="empty-state">聊过的目标、习惯与薄弱点会自动沉淀到这里</div>
                  ) : (
                    memories.map((mem) => (
                      <div key={mem.id} className="card-subtle" style={{ padding: '8px 10px' }}>
                        <div className="between" style={{ marginBottom: 3 }}>
                          <span className="badge" style={{ fontSize: 10.5 }}>
                            {MEMORY_TYPE_LABELS[mem.memory_type] || mem.memory_type}
                          </span>
                          <button
                            className="btn btn-ghost btn-sm"
                            style={{ padding: 3, color: 'var(--danger)' }}
                            onClick={() => void handleDeleteMemory(mem.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                        <div style={{ fontSize: 12.5 }}>{mem.content}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <CompanionStudioModal
          open={studioOpen}
          initialTab={studioTab}
          initialOcCreate={studioOcCreate}
          onClose={() => setStudioOpen(false)}
          character={activeChar}
          activeAvatarId={currentAvatarId}
          posterUrl={activePosterUrl}
          mediaSlots={activeMediaSlots}
          mediaMap={mediaMap}
          onImportSlotMedia={handleImportSlotMedia}
          onRemoveSlotMedia={handleRemoveSlotMedia}
          onPreviewMotionState={handlePreviewMotionState}
          level={level}
          levelTitle={levelTitle}
          intimacy={intimacy}
          callName={callNames[currentAvatarId] || ''}
          onSaveCallName={handleSaveCallName}
          customOcs={customOcs}
          onSaveCustomOc={handleSaveCustomOc}
          onDeleteCustomOc={handleDeleteCustomOc}
          onSwitchAvatar={handleSwitchAvatar}
          onToast={onToast}
        />
      </div>
    )
  }

  // ==================== 模式一：日常大立绘舞台 + 清爽对话 ====================
  return (
    <div className="page-full" style={{ '--char-accent': activeChar.accent } as React.CSSProperties}>
      <div style={{ display: 'grid', gridTemplateColumns: '336px 1fr', gap: 18, flex: 1, minHeight: 0 }}>
        {/* 左侧：二次元立绘舞台 + 学习感知条 + 长期记忆 */}
        <div className="col" style={{ minHeight: 0, overflow: 'hidden', gap: 12 }}>
          <div className="card" data-tour="twin-portrait" style={{ padding: 12, flexShrink: 0 }}>
            <div
              ref={pokeRefs.setReference}
              className={`anime-stage-card mood-${moodKey} ${poking ? 'poking' : ''}`}
              onClick={handlePokePortrait}
              title={`点击戳一戳 ${activeChar.name}`}
            >
              <CompanionMediaStage
                posterUrl={activePosterUrl}
                alt={activeChar.name}
                slots={activeMediaSlots}
                motionState={currentMotionState}
                active={isActive && viewMode === 'standard'}
                replayToken={replayToken}
                onOneShotComplete={() => setPokeMotionActive(false)}
              />

              <div className="anime-stage-top">
                <button
                  className="glass-pill"
                  style={{ cursor: 'pointer' }}
                  onClick={(e) => {
                    e.stopPropagation()
                    openBondModal()
                  }}
                >
                  <Heart size={11} color="#e6b873" fill="#e6b873" />
                  <span>Lv.{level} · {levelTitle}</span>
                </button>
                <span className="glass-pill" style={{ fontSize: 11, opacity: 0.9 }}>
                  {activeHasLiveVideo && <span className="floating-dot live" style={{ width: 6, height: 6 }} />}
                  戳一戳
                </span>
              </div>

              <div className="anime-stage-bottom">
                <div className="between">
                  <div>
                    <div style={{ fontFamily: 'var(--font-serif)', fontSize: 20, fontWeight: 700, lineHeight: 1.15 }}>
                      {activeChar.name}
                    </div>
                    <div style={{ fontSize: 11.5, opacity: 0.82, marginTop: 2 }}>
                      {activeChar.roleTitle} · 叫你「{activeCallName}」
                    </div>
                  </div>
                </div>
                <div style={{ marginTop: 8 }}>
                  <div className="between" style={{ fontSize: 11, opacity: 0.8, marginBottom: 4 }}>
                    <span>羁绊值 <NumberTicker value={intimacy} /></span>
                    <span>{nextGoal ? `${intimacy} / ${nextGoal}` : 'MAX'}</span>
                  </div>
                  <div style={{ height: 4, borderRadius: 99, background: 'rgba(255,255,255,0.2)', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${intimacyPct}%`,
                        height: '100%',
                        background: activeChar.accent,
                        transition: 'width 0.35s ease',
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 角色切换条（4 位内置 + 全部自定义 OC + 新建按钮） */}
            <div className="between" style={{ marginTop: 10, gap: 6 }}>
              <div className="row" style={{ gap: 7, overflowX: 'auto', paddingBottom: 2, flex: 1 }}>
                {rosterItems.map((item) => {
                  const isCurrent = currentAvatarId === item.id
                  const bondLv = profile?.bonds?.[item.id]?.level ?? 1
                  return (
                    <button
                      key={item.id}
                      className={`avatar-thumb ${isCurrent ? 'active' : ''}`}
                      style={{ flexShrink: 0, ...(isCurrent ? { borderColor: activeChar.accent } : {}) }}
                      title={`${item.name} · Lv.${bondLv} · ${item.sub}`}
                      onClick={() => void handleSwitchAvatar(item.id)}
                    >
                      {item.img ? (
                        <img src={item.img} alt={item.name} />
                      ) : (
                        <span
                          style={{
                            width: '100%',
                            height: '100%',
                            display: 'grid',
                            placeItems: 'center',
                            background: 'var(--bg-elevated)',
                            color: 'var(--accent)',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          {item.name.slice(0, 1)}
                        </span>
                      )}
                    </button>
                  )
                })}
                <button
                  className="avatar-thumb"
                  style={{ flexShrink: 0 }}
                  title="新建自定义角色"
                  onClick={() => openOcModal(true)}
                >
                  <span
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'grid',
                      placeItems: 'center',
                      background: 'var(--bg-elevated)',
                      color: 'var(--accent)',
                    }}
                  >
                    <Plus size={15} />
                  </span>
                </button>
              </div>
              <button
                className="btn btn-ghost btn-sm"
                style={{ padding: '4px 8px', flexShrink: 0 }}
                onClick={() => openOcModal(false)}
              >
                <Sparkles size={13} color="var(--accent)" /> {activeCustomOc ? '编辑' : '管理'}
              </button>
            </div>

            {/* 实时学习感知微条 */}
            <div className="chips" style={{ marginTop: 10, gap: 6 }}>
              <span className="badge badge-gold" style={{ fontSize: 11 }}>
                <Clock size={10} /> 今日 {studySnap.todayFocusMin} 分钟
              </span>
              {studySnap.streak > 0 && (
                <span className="badge badge-success" style={{ fontSize: 11 }}>
                  <Flame size={10} /> 连签 {studySnap.streak} 天
                </span>
              )}
              {studySnap.dueFlashcards > 0 && (
                <span className="badge" style={{ fontSize: 11 }}>
                  <Layers size={10} /> 待复习 {studySnap.dueFlashcards} 卡
                </span>
              )}
            </div>
          </div>

          {/* 主动关怀小纸条（规则触发 + 有 Key 时 AI 结合近况与记忆亲笔撰写） */}
          {displayProactive.length > 0 && (
            <div className="card" style={{ padding: 12, flexShrink: 0, background: 'var(--gold-soft)', borderColor: 'var(--border-strong)' }}>
              <div className="between" style={{ marginBottom: 6, gap: 6 }}>
                <div className="row" style={{ color: 'var(--accent)', fontWeight: 600, fontSize: 12.5, gap: 5 }}>
                  <Bell size={13} /> {activeChar.name} 的小纸条
                  <span className="muted" style={{ fontSize: 11, fontWeight: 500 }}>({displayProactive.length})</span>
                </div>
                {displayProactive.some((p) => p.aiGenerated) && (
                  <span className="badge badge-gold" style={{ fontSize: 10, padding: '1px 6px' }}>
                    <Sparkles size={9} /> AI 亲笔
                  </span>
                )}
              </div>
              <div className="col" style={{ gap: 6, maxHeight: 176, overflowY: 'auto' }}>
                {displayProactive.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="twin-proactive-note"
                    title="点击回信并增加羁绊"
                    onClick={() => {
                      setInput((prev) => (prev.trim() ? prev : `收到你的小纸条「${p.title}」啦，`))
                      if (!clickedProactiveIdsRef.current.has(p.id)) {
                        clickedProactiveIdsRef.current.add(p.id)
                        void api
                          .reportIntimacy('proactive_click', currentAvatarId)
                          .then((res) => {
                            if (res && (res.delta ?? 0) > 0) {
                              onToast(`收到 ${activeChar.name} 的小纸条，羁绊 +${res.delta}`, 'success')
                              void api.getTwinProfile().then(setProfile).catch(() => undefined)
                            }
                          })
                          .catch(() => undefined)
                      }
                    }}
                  >
                    <div className="row" style={{ gap: 5, alignItems: 'center', marginBottom: 2 }}>
                      <strong style={{ fontSize: 12 }}>{p.title}</strong>
                      {p.aiGenerated && (
                        <Sparkles size={10} color="var(--accent)" aria-label="AI 亲笔" />
                      )}
                    </div>
                    <div style={{ fontSize: 11.8, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
                      {p.content}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 长期记忆抽屉 */}
          <div className="card" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 12 }}>
            <div className="between" style={{ marginBottom: 8 }}>
              <span className="row" style={{ gap: 6, fontWeight: 600, fontSize: 13 }}>
                <BookMarked size={14} color="var(--accent)" /> 长期记忆
              </span>
              <div className="tabs">
                {(
                  [
                    ['list', `全部 (${memories.length})`],
                    ['search', '搜索'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    className={`tab tab-motion ${memTab === k ? 'active' : ''}`}
                    style={{ padding: '3px 8px', fontSize: 11 }}
                    onClick={() => setMemTab(k)}
                  >
                    {memTab === k && (
                      <motion.span
                        layoutId="twin-mem-tab"
                        className="tab-active-bg"
                        transition={SPRING_SNAPPY}
                        aria-hidden="true"
                      />
                    )}
                    <span className="tab-content">{label}</span>
                  </button>
                ))}
              </div>
            </div>

            {!personalizedEnabled && (
              <div className="badge badge-warning" style={{ marginBottom: 6 }}>
                已在隐私设置停用记忆提炼
              </div>
            )}

            {memTab === 'search' && (
              <div className="row" style={{ marginBottom: 8, gap: 6 }}>
                <input
                  className="input"
                  style={{ padding: '5px 9px', fontSize: 12 }}
                  placeholder="搜索记忆..."
                  value={memQuery}
                  onChange={(e) => setMemQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleSearchMemories()}
                />
                <button className="btn btn-primary btn-sm" onClick={() => void handleSearchMemories()}>
                  <Search size={12} />
                </button>
              </div>
            )}

            <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 6 }}>
              {(memTab === 'list' ? memories : searchResults).length === 0 ? (
                <div className="muted" style={{ textAlign: 'center', padding: '14px 8px', fontSize: 12 }}>
                  {memTab === 'list' ? '聊过的目标与薄弱点会自动记在这里' : '输入关键词搜索记忆'}
                </div>
              ) : (
                (memTab === 'list' ? memories : searchResults).map((mem) => (
                  <div key={mem.id} className="card-subtle" style={{ padding: '7px 9px' }}>
                    <div className="between" style={{ marginBottom: 2 }}>
                      <span className="badge" style={{ fontSize: 10 }}>
                        {MEMORY_TYPE_LABELS[mem.memory_type] || mem.memory_type}
                      </span>
                      <button
                        className="btn btn-ghost btn-sm"
                        style={{ padding: 2, color: 'var(--danger)' }}
                        title="删除记忆"
                        onClick={() => void handleDeleteMemory(mem.id)}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-primary)' }}>{mem.content}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* 右侧：宽舒对话舞台 + 情景快捷按钮 */}
        <div
          className="card"
          data-tour="twin-chat"
          style={{ display: 'flex', flexDirection: 'column', minHeight: 0, padding: '14px 22px 16px' }}
        >
          <div className="between" style={{ paddingBottom: 12, borderBottom: '1px solid var(--border-subtle)', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="row" style={{ gap: 9 }}>
                <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: 20, margin: 0 }}>
                  {activeChar.name}
                </h1>
                <span className="badge" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                  {activeChar.archetype}
                </span>
                {mood && mood.emotion !== 'calm' && (
                  <button
                    className={`badge ${mood.reduce_push ? 'badge-warning' : ''}`}
                    style={{
                      cursor: 'pointer',
                      border: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                    title="点击退出当前情绪状态，恢复平静待机"
                    onClick={() => void handleResetMood()}
                  >
                    <span>{mood.reduce_push ? '温和陪伴中' : `心境：${mood.label}`}</span>
                    <X size={11} />
                  </button>
                )}
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                {mood?.label ? `当前心境：${mood.label}` : activeChar.roleTitle} · 称呼你「{activeCallName}」
              </div>
            </div>

            <div className="row" style={{ gap: 8 }}>
              {messages.length > 0 && (
                <button
                  className={`btn btn-sm ${confirmClearChat ? 'btn-danger' : 'btn-ghost'}`}
                  title="仅清空当前学伴的聊天记录并恢复平静心境，不扣羁绊也不删长期记忆"
                  onClick={() => void handleClearMessages()}
                >
                  <Trash2 size={13} /> {confirmClearChat ? '确认清空？' : '清空对话'}
                </button>
              )}
              <button className="btn btn-sm" onClick={openMotionModal}>
                <Film size={13} color="var(--teal)" /> 动态立绘
              </button>
              <button className="btn btn-sm" onClick={openBondModal}>
                <Heart size={13} color="var(--accent)" /> 羁绊与称呼
              </button>
              <button className="btn btn-primary btn-sm" onClick={() => handleToggleViewMode('theater')}>
                <Film size={13} /> 剧场模式
              </button>
            </div>
          </div>

          <div className="chat-stream">
            <div className="chat-column">
              {losCompanion && onExecuteLosSignal && onFeedbackLosSignal && (
                <LosModuleBanner
                  signal={losSignal}
                  companion={losCompanion}
                  onExecute={onExecuteLosSignal}
                  onFeedback={onFeedbackLosSignal}
                />
              )}
              {nextBeforeId && (
                <div style={{ textAlign: 'center' }}>
                  <button className="btn btn-sm btn-ghost" onClick={() => void handleLoadMore()}>
                    查看更早对话记录
                  </button>
                </div>
              )}

              {/* 动态时段与学习感知问候卡片 */}
              <div
                className="card-subtle row"
                style={{
                  gap: 12,
                  alignItems: 'flex-start',
                  borderColor: 'var(--border-strong)',
                  background: 'var(--accent-soft)',
                  padding: '12px 14px',
                }}
              >
                <div className="chat-avatar" style={{ marginTop: 2 }}>
                  <img src={activeAvatarUrl} alt={activeChar.name} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ gap: 6, marginBottom: 3 }}>
                    <strong style={{ fontSize: 13 }}>{activeChar.name}</strong>
                    <span className="muted" style={{ fontSize: 11.5 }}>· 此刻问候</span>
                  </div>
                  <div style={{ fontSize: 13.5, lineHeight: 1.65, color: 'var(--text-primary)' }}>
                    {dynamicGreeting}
                  </div>
                </div>
              </div>

              {messages.map((m) => {
                const runs = m.role === 'assistant' ? msgToolRuns[m.id] : undefined
                const quickActions = runs
                  ? runs
                      .map((r) => r.client_action)
                      .filter((a): a is TwinAgentClientAction => Boolean(a))
                  : []
                return (
                <motion.div
                  key={m.id}
                  className={`bubble-row ${m.role}`}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  {m.role === 'assistant' && (
                    <div className="chat-avatar">
                      <img src={activeAvatarUrl} alt={activeChar.name} />
                    </div>
                  )}
                  <div className="bubble">
                    {runs && runs.length > 0 && (
                      <div className="twin-tool-trace">
                        <div className="twin-tool-trace-head">
                          <Wrench size={11} color="var(--accent)" />
                          <span>{activeChar.name} 自主协同执行了 {runs.length} 步工具</span>
                        </div>
                        <div className="twin-tool-trace-list">
                          {runs.map((r) => (
                            <div key={r.call_id} className="twin-tool-step">
                              {r.status === 'error' ? (
                                <AlertCircle size={12} color="var(--warning)" style={{ flexShrink: 0 }} />
                              ) : (
                                <CheckCircle2 size={12} color="var(--teal)" style={{ flexShrink: 0 }} />
                              )}
                              <span className="twin-tool-step-label">{r.label}</span>
                              {r.summary && <span className="twin-tool-step-summary">{r.summary}</span>}
                            </div>
                          ))}
                        </div>
                        {quickActions.length > 0 && onExecuteAgentAction && (
                          <div className="twin-tool-actions">
                            {quickActions.map((act, idx) => (
                              <button
                                key={`${act.target_module}-${idx}`}
                                type="button"
                                className="btn btn-sm twin-tool-action-btn"
                                onClick={() => onExecuteAgentAction(act)}
                              >
                                {act.label} <ArrowRight size={11} />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    <MarkdownView content={m.content} />
                    <div
                      style={{
                        fontSize: 11,
                        opacity: 0.55,
                        marginTop: 6,
                        textAlign: m.role === 'user' ? 'right' : 'left',
                      }}
                    >
                      {new Date(m.created_at).toLocaleTimeString()}
                    </div>
                  </div>
                </motion.div>
                )
              })}

              {streaming && (
                <motion.div
                  className="bubble-row assistant"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18 }}
                >
                  <div className="chat-avatar">
                    <img src={activeAvatarUrl} alt={activeChar.name} />
                  </div>
                  <div className="bubble">
                    {liveToolRuns.length > 0 && (
                      <div className="twin-tool-trace is-live">
                        <div className="twin-tool-trace-head">
                          <Wrench size={11} color="var(--accent)" />
                          <span>正在跨模块执行学习工具…</span>
                        </div>
                        <div className="twin-tool-trace-list">
                          {liveToolRuns.map((r) => (
                            <div key={r.call_id} className="twin-tool-step">
                              {r.status === 'running' ? (
                                <Loader2 size={12} className="spin" color="var(--accent)" style={{ flexShrink: 0 }} />
                              ) : r.status === 'error' ? (
                                <AlertCircle size={12} color="var(--warning)" style={{ flexShrink: 0 }} />
                              ) : (
                                <CheckCircle2 size={12} color="var(--teal)" style={{ flexShrink: 0 }} />
                              )}
                              <span className="twin-tool-step-label">{r.label}</span>
                              {r.summary && <span className="twin-tool-step-summary">{r.summary}</span>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <MarkdownView
                      content={
                        streamDraft ||
                        (liveToolRuns.length > 0 ? '工具执行完毕，正在整理汇报…' : '正在想怎么回复你…')
                      }
                    />
                  </div>
                </motion.div>
              )}
              <div ref={streamEndRef} />
            </div>
          </div>

          {/* 情景快捷按钮 + 输入框 */}
          <div style={{ maxWidth: 780, width: '100%', margin: '4px auto 0' }}>
            <div className="chips" style={{ marginBottom: 8, gap: 6 }}>
              {QUICK_SCENE_ORDER.map((sceneKey) => {
                const sc = activeChar.scenePrompts[sceneKey]
                return (
                  <button
                    key={sceneKey}
                    className="chip"
                    disabled={streaming}
                    onClick={() => void handleSend(sc.message, sceneKey)}
                  >
                    <Sparkles size={11} style={{ marginRight: 4, verticalAlign: -1, color: 'var(--accent)' }} />
                    {sc.label}
                  </button>
                )
              })}
            </div>

            <div className="composer-box">
              <textarea
                placeholder={`对 ${activeChar.name} 说点什么…（Enter 发送，Shift+Enter 换行）`}
                maxLength={500}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
              />
              {streaming ? (
                <button className="btn btn-danger" onClick={() => abortRef.current?.abort()}>
                  <Square size={14} /> 停止
                </button>
              ) : (
                <button className="btn btn-primary" disabled={!input.trim()} onClick={() => void handleSend()}>
                  <Send size={14} /> 发送
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <CompanionStudioModal
        open={studioOpen}
        initialTab={studioTab}
        initialOcCreate={studioOcCreate}
        onClose={() => setStudioOpen(false)}
        character={activeChar}
        activeAvatarId={currentAvatarId}
        posterUrl={activePosterUrl}
        mediaSlots={activeMediaSlots}
        mediaMap={mediaMap}
        onImportSlotMedia={handleImportSlotMedia}
        onRemoveSlotMedia={handleRemoveSlotMedia}
        onPreviewMotionState={handlePreviewMotionState}
        level={level}
        levelTitle={levelTitle}
        intimacy={intimacy}
        callName={callNames[currentAvatarId] || ''}
        onSaveCallName={handleSaveCallName}
        customOcs={customOcs}
        onSaveCustomOc={handleSaveCustomOc}
        onDeleteCustomOc={handleDeleteCustomOc}
        onSwitchAvatar={handleSwitchAvatar}
        onToast={onToast}
      />
      {renderPokePortal()}
    </div>
  )
}
