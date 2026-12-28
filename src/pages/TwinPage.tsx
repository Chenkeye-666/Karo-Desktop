import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  BookMarked,
  Clock,
  Film,
  Flame,
  Heart,
  History,
  Layers,
  LayoutPanelLeft,
  Plus,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import type { CompanionMediaMap, CompanionSlot, CustomWallpaper } from '../../electron/media'
import { api } from '../api/client'
import { AmbientParticles } from '../components/AmbientParticles'
import { CompanionMediaStage, type CompanionSceneBackdrop } from '../components/CompanionMediaStage'
import { CompanionStudioModal } from '../components/CompanionStudioModal'
import { MarkdownView } from '../components/MarkdownView'
import {
  ANIME_COMPANIONS,
  buildCustomPersonaPayload,
  buildStudyAwareGreeting,
  type CompanionStudySnapshot,
  type CustomOcProfile,
  filterCleanProactive,
  loadCallNames,
  loadCustomOc,
  resolveCompanion,
  resolveProactiveNote,
  saveCallName,
  saveCustomOc,
} from '../constants/companions'
import { type AmbientParticlePreset, BUILTIN_SCENES } from '../constants/focusScenes'
import type {
  TwinAvatarId,
  TwinMemoryItem,
  TwinMessage,
  TwinMood,
  TwinProactiveItem,
  TwinProfile,
  TwinQuickScene,
} from '../types/api'
import {
  type CompanionBackdropConfig,
  type CompanionBackdropsMap,
  type CompanionMotionRatesMap,
  type CompanionMotionState,
  DEFAULT_BACKDROP_CONFIG,
  hasAnyMotionVideo,
  loadBackdrops,
  loadMotionRates,
  saveBackdropConfig,
  saveMotionRate,
} from '../utils/companionMotion'

interface TwinPageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  isActive?: boolean
  focusSceneId?: string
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

export function TwinPage({ onToast, isActive = true, focusSceneId = 'sanctuary' }: TwinPageProps) {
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

  const [customOc, setCustomOc] = useState<CustomOcProfile>(() => loadCustomOc())
  const [callNames, setCallNames] = useState<Partial<Record<TwinAvatarId, string>>>(() => loadCallNames())

  const [studioOpen, setStudioOpen] = useState(false)
  const [studioTab, setStudioTab] = useState<'bond' | 'motion' | 'oc'>('bond')
  const [theaterDrawer, setTheaterDrawer] = useState<'none' | 'log' | 'memory'>('none')

  // L2 Multi-State Video Media Map, Motion Speed & Swappable Backdrop State
  const [mediaMap, setMediaMap] = useState<CompanionMediaMap>({})
  const [customWallpapers, setCustomWallpapers] = useState<CustomWallpaper[]>([])
  const [motionRatesMap, setMotionRatesMap] = useState<CompanionMotionRatesMap>(() => loadMotionRates())
  const [backdropsMap, setBackdropsMap] = useState<CompanionBackdropsMap>(() => loadBackdrops())
  const [pokeMotionActive, setPokeMotionActive] = useState(false)
  const [previewStateOverride, setPreviewStateOverride] = useState<CompanionMotionState | null>(null)
  const [replayToken, setReplayToken] = useState(0)
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Poke interaction state
  const [pokeBubble, setPokeBubble] = useState<string | null>(null)
  const [poking, setPoking] = useState(false)
  const pokeIdxRef = useRef(0)
  const pokeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamDraft, setStreamDraft] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const streamEndRef = useRef<HTMLDivElement | null>(null)

  const [memTab, setMemTab] = useState<'list' | 'search'>('list')
  const [memories, setMemories] = useState<TwinMemoryItem[]>([])
  const [memQuery, setMemQuery] = useState('')
  const [searchResults, setSearchResults] = useState<TwinMemoryItem[]>([])
  const [personalizedEnabled, setPersonalizedEnabled] = useState(true)

  const currentAvatarId: TwinAvatarId = (profile?.avatar_id as TwinAvatarId) || 'a1'
  const activeChar = useMemo(
    () => resolveCompanion(currentAvatarId, customOc),
    [currentAvatarId, customOc]
  )
  const activeMediaSlots = mediaMap[currentAvatarId]
  const activeMotionRates = motionRatesMap[currentAvatarId]
  const activeBackdropConfig: CompanionBackdropConfig =
    backdropsMap[currentAvatarId] || DEFAULT_BACKDROP_CONFIG
  const activePosterUrl = activeMediaSlots?.poster?.url || activeChar.img
  const activeHasLiveVideo = hasAnyMotionVideo(activeMediaSlots)
  const activeCallName = callNames[currentAvatarId]?.trim() || activeChar.defaultCallName

  const resolvedSceneBackdrop = useMemo<CompanionSceneBackdrop | null>(() => {
    if (!activeBackdropConfig.whiteBgKeying) return null
    const targetId =
      activeBackdropConfig.sceneId === 'follow-focus'
        ? focusSceneId || 'sanctuary'
        : activeBackdropConfig.sceneId
    const customWp = customWallpapers.find((w) => w.id === targetId)
    if (customWp) {
      return {
        url: customWp.url,
        kind: customWp.kind,
        particles: 'none' as AmbientParticlePreset,
        showParticles: false,
        blurPx: activeBackdropConfig.bgBlur,
      }
    }
    const builtin = BUILTIN_SCENES.find((s) => s.id === targetId) || BUILTIN_SCENES[0]
    return {
      url: builtin.url,
      kind: 'image',
      particles: builtin.particles,
      showParticles: activeBackdropConfig.particles,
      blurPx: activeBackdropConfig.bgBlur,
    }
  }, [activeBackdropConfig, customWallpapers, focusSceneId])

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

  const loadAll = useCallback(async () => {
    try {
      const [prof, moodRes, msgRes, proRes, memRes] = await Promise.all([
        api.getTwinProfile(),
        api.getTwinMood(),
        api.getTwinMessages(undefined, 30),
        api.getTwinProactive(),
        api.listTwinMemories(undefined, 1, 30),
      ])
      setProfile(prof)
      setMood(moodRes)
      setMessages([...(msgRes.items || [])].reverse())
      setNextBeforeId(msgRes.next_before_id)
      setProactive(filterCleanProactive(proRes.items || []))
      setMemories(memRes.items || [])
      setPersonalizedEnabled(memRes.personalized_enabled)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载学伴数据失败', 'error')
    }
  }, [onToast])

  useEffect(() => {
    void loadAll()
    void loadStudySnapshot()
    void api.reportIntimacy('daily_login').catch(() => undefined)
    if (window.karoDesktop) {
      void window.karoDesktop.listCompanionMedia().then(setMediaMap).catch(() => undefined)
      void window.karoDesktop.listWallpapers().then(setCustomWallpapers).catch(() => undefined)
    }
  }, [loadAll, loadStudySnapshot])

  useEffect(() => {
    if (isActive) {
      void loadStudySnapshot()
      if (window.karoDesktop) {
        void window.karoDesktop.listWallpapers().then(setCustomWallpapers).catch(() => undefined)
      }
    }
  }, [isActive, loadStudySnapshot])

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, streamDraft])

  useEffect(() => {
    return () => {
      if (pokeTimerRef.current) clearTimeout(pokeTimerRef.current)
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current)
    }
  }, [])

  function handleToggleViewMode(next: 'standard' | 'theater') {
    setViewMode(next)
    setTheaterDrawer('none')
    try {
      localStorage.setItem(VIEW_MODE_KEY, next)
    } catch {
      // ignore
    }
  }

  async function handleSwitchAvatar(id: TwinAvatarId) {
    try {
      const updated = await api.setTwinAvatar(id)
      setProfile(updated)
      setPokeBubble(null)
      setPokeMotionActive(false)
      setPreviewStateOverride(null)
      const nextChar = resolveCompanion(id, customOc)
      onToast(`已切换学伴：${nextChar.name}`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '切换失败', 'error')
    }
  }

  function handlePokePortrait() {
    const lines = activeChar.pokeLines
    const line = lines[pokeIdxRef.current % lines.length]
    pokeIdxRef.current += 1
    setPokeBubble(line)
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
      onToast('素材已导入并立即生效', 'success')
    }
  }

  async function handleRemoveSlotMedia(slot: CompanionSlot) {
    if (!window.karoDesktop) return
    const next = await window.karoDesktop.removeCompanionSlotMedia(currentAvatarId, slot)
    setMediaMap(next)
    onToast('已恢复默认立绘', 'info')
  }

  function handleChangeMotionRate(slot: CompanionMotionState, rate: number) {
    setMotionRatesMap(saveMotionRate(currentAvatarId, slot, rate))
  }

  function handleChangeBackdrop(partial: Partial<CompanionBackdropConfig>) {
    setBackdropsMap(saveBackdropConfig(currentAvatarId, partial))
  }

  function handlePreviewMotionState(state: CompanionMotionState) {
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current)
    if (state === 'poke') {
      setPokeMotionActive(true)
      setReplayToken((n) => n + 1)
      return
    }
    setPreviewStateOverride(state)
    previewTimerRef.current = setTimeout(() => {
      setPreviewStateOverride(null)
    }, 5500)
  }

  function handleSaveCallName(nextName: string) {
    setCallNames(saveCallName(currentAvatarId, nextName))
  }

  function handleSaveCustomOc(nextOc: CustomOcProfile, switchToCustom: boolean) {
    setCustomOc(nextOc)
    saveCustomOc(nextOc)
    if (switchToCustom) {
      void handleSwitchAvatar('custom')
    }
  }

  async function handleLoadMore() {
    if (!nextBeforeId) return
    try {
      const older = await api.getTwinMessages(nextBeforeId, 30)
      setMessages((prev) => [...[...(older.items || [])].reverse(), ...prev])
      setNextBeforeId(older.next_before_id)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载历史失败', 'error')
    }
  }

  async function handleSend(textOverride?: string, quickScene?: TwinQuickScene) {
    const content = (textOverride ?? input).trim()
    if (!content || streaming) return

    const ctrl = new AbortController()
    abortRef.current = ctrl
    setStreaming(true)
    setStreamDraft('')
    if (!textOverride) setInput('')

    const optimisticUser: TwinMessage = {
      id: -Date.now(),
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
        },
        {
          user_call_name: activeCallName,
          quick_scene: quickScene,
          ...(currentAvatarId === 'custom'
            ? { custom_persona: buildCustomPersonaPayload(customOc) }
            : {}),
        }
      )
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUser.id),
        done.user_message,
        done.message,
      ])
      setStreamDraft('')

      await api.reportIntimacy('chat').catch(() => undefined)
      const [prof, moodRes, memRes] = await Promise.all([
        api.getTwinProfile(),
        api.getTwinMood(),
        api.listTwinMemories(undefined, 1, 30),
      ])
      setProfile(prof)
      setMood(moodRes)
      setMemories(memRes.items || [])
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id))
      if (!textOverride) setInput(content)
      setStreamDraft('')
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
        : moodKey === 'happy'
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
        img: mediaMap[c.id]?.poster?.url || c.img,
        sub: c.roleTitle,
      })),
      {
        id: 'custom' as TwinAvatarId,
        name: customOc.name || '自定义',
        img: mediaMap.custom?.poster?.url || customOc.portraitUrl || '',
        sub: '自定义 OC',
      },
    ],
    [customOc.name, customOc.portraitUrl, mediaMap]
  )

  const openBondModal = () => {
    setStudioTab('bond')
    setStudioOpen(true)
  }

  const openMotionModal = () => {
    setStudioTab('motion')
    setStudioOpen(true)
  }

  const openOcModal = () => {
    setStudioTab('oc')
    setStudioOpen(true)
  }

  // ==================== 模式二：Galgame 剧场模式 ====================
  if (viewMode === 'theater') {
    const dialogueText = streaming
      ? streamDraft || '正在想怎么回复你…'
      : latestAssistantMsg?.content || dynamicGreeting

    return (
      <div className="vn-stage" style={{ '--char-accent': activeChar.accent } as React.CSSProperties}>
        {/* 剧场背景：开启白底抠图时直接铺满所选 4K 书房实景，否则柔和虚化原立绘 */}
        {activeBackdropConfig.whiteBgKeying && resolvedSceneBackdrop ? (
          <>
            {resolvedSceneBackdrop.kind === 'video' ? (
              <video
                className="vn-scene-backdrop"
                src={resolvedSceneBackdrop.url}
                autoPlay
                loop
                muted
                playsInline
                style={{
                  filter: resolvedSceneBackdrop.blurPx > 0 ? `blur(${resolvedSceneBackdrop.blurPx}px)` : undefined,
                  transform: resolvedSceneBackdrop.blurPx > 0 ? 'scale(1.04)' : undefined,
                }}
              />
            ) : (
              <img
                className="vn-scene-backdrop"
                src={resolvedSceneBackdrop.url}
                alt=""
                aria-hidden="true"
                style={{
                  filter: resolvedSceneBackdrop.blurPx > 0 ? `blur(${resolvedSceneBackdrop.blurPx}px)` : undefined,
                  transform: resolvedSceneBackdrop.blurPx > 0 ? 'scale(1.04)' : undefined,
                }}
              />
            )}
            <div className="vn-scene-vignette" />
            {resolvedSceneBackdrop.showParticles && resolvedSceneBackdrop.particles !== 'none' && (
              <AmbientParticles preset={resolvedSceneBackdrop.particles} active={isActive} />
            )}
          </>
        ) : (
          <>
            <img className="vn-backdrop" src={activePosterUrl} alt="" aria-hidden="true" />
            <div className={`vn-atmosphere mood-${moodKey}`} />
            <AmbientParticles preset="stars" active={isActive} />
          </>
        )}

        {/* 顶部悬浮玻璃导航栏 */}
        <div className="vn-topbar">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {rosterItems.map((item) => {
              const selected = currentAvatarId === item.id
              return (
                <button
                  key={item.id}
                  className={`vn-char-pill ${selected ? 'active' : ''}`}
                  onClick={() => {
                    if (item.id === 'custom' && !customOc.portraitUrl && currentAvatarId !== 'custom') {
                      openOcModal()
                    } else {
                      void handleSwitchAvatar(item.id)
                    }
                  }}
                >
                  {item.img ? (
                    <img src={item.img} alt={item.name} />
                  ) : (
                    <span className="vn-char-pill-plus"><Plus size={12} /></span>
                  )}
                  <span>{item.name}</span>
                </button>
              )
            })}
          </div>

          <div className="row" style={{ gap: 8 }}>
            <button className="glass-btn" onClick={openBondModal}>
              <Heart size={13} color="#e6b873" fill="#e6b873" /> Lv.{level} {levelTitle}
            </button>
            <button className="glass-btn" onClick={openMotionModal}>
              <Film size={13} /> 动态立绘
            </button>
            <button className="glass-btn" onClick={openOcModal}>
              <Sparkles size={13} /> OC 工坊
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

        {/* 中央可互动二次元立绘（开启白底抠图时去框无缝融进全屏场景） */}
        <div className="vn-stage-center">
          <div
            className={`vn-portrait-frame mood-${moodKey} ${poking ? 'poking' : ''} ${
              activeBackdropConfig.whiteBgKeying ? 'keyed' : ''
            }`}
            onClick={handlePokePortrait}
            title={`戳一戳 ${activeChar.name}`}
          >
            <CompanionMediaStage
              posterUrl={activePosterUrl}
              alt={activeChar.name}
              slots={activeMediaSlots}
              rates={activeMotionRates}
              motionState={currentMotionState}
              active={isActive && viewMode === 'theater'}
              replayToken={replayToken}
              whiteBgKeying={activeBackdropConfig.whiteBgKeying}
              backdrop={null}
              onOneShotComplete={() => setPokeMotionActive(false)}
            />
            <div className="vn-portrait-hint">戳一戳互动</div>
          </div>

          {pokeBubble && (
            <div className="vn-poke-bubble">
              <Sparkles size={13} color={activeChar.accent} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{pokeBubble}</span>
            </div>
          )}
        </div>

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
        {theaterDrawer !== 'none' && (
          <div className="studio-drawer-backdrop" onClick={() => setTheaterDrawer('none')}>
            <div className="studio-drawer" style={{ width: 440 }} onClick={(e) => e.stopPropagation()}>
              <div className="between" style={{ marginBottom: 14 }}>
                <strong style={{ fontFamily: 'var(--font-serif)', fontSize: 18 }}>
                  {theaterDrawer === 'log' ? '对话回顾' : `长期记忆（${memories.length}）`}
                </strong>
                <button className="btn btn-ghost btn-sm" onClick={() => setTheaterDrawer('none')}>
                  <X size={16} />
                </button>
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
            </div>
          </div>
        )}

        <CompanionStudioModal
          open={studioOpen}
          initialTab={studioTab}
          onClose={() => setStudioOpen(false)}
          character={activeChar}
          posterUrl={activePosterUrl}
          mediaSlots={activeMediaSlots}
          motionRates={activeMotionRates}
          backdropConfig={activeBackdropConfig}
          customWallpapers={customWallpapers}
          onChangeBackdrop={handleChangeBackdrop}
          onChangeMotionRate={handleChangeMotionRate}
          onImportSlotMedia={handleImportSlotMedia}
          onRemoveSlotMedia={handleRemoveSlotMedia}
          onPreviewMotionState={handlePreviewMotionState}
          level={level}
          levelTitle={levelTitle}
          intimacy={intimacy}
          callName={callNames[currentAvatarId] || ''}
          onSaveCallName={handleSaveCallName}
          customOc={customOc}
          onSaveCustomOc={handleSaveCustomOc}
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
              className={`anime-stage-card mood-${moodKey} ${poking ? 'poking' : ''}`}
              onClick={handlePokePortrait}
              title={`点击戳一戳 ${activeChar.name}`}
            >
              <CompanionMediaStage
                posterUrl={activePosterUrl}
                alt={activeChar.name}
                slots={activeMediaSlots}
                rates={activeMotionRates}
                motionState={currentMotionState}
                active={isActive && viewMode === 'standard'}
                replayToken={replayToken}
                whiteBgKeying={activeBackdropConfig.whiteBgKeying}
                backdrop={resolvedSceneBackdrop}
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

              {pokeBubble && (
                <div className="anime-poke-bubble" onClick={(e) => e.stopPropagation()}>
                  {pokeBubble}
                </div>
              )}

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
                    <span>羁绊值 {intimacy}</span>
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

            {/* 5 槽位角色切换条（4 位二次元美少女 + OC 工坊） */}
            <div className="between" style={{ marginTop: 10 }}>
              <div className="row" style={{ gap: 7 }}>
                {rosterItems.map((item) => {
                  const isCurrent = currentAvatarId === item.id
                  return (
                    <button
                      key={item.id}
                      className={`avatar-thumb ${isCurrent ? 'active' : ''}`}
                      style={isCurrent ? { borderColor: activeChar.accent } : undefined}
                      title={`${item.name} · ${item.sub}`}
                      onClick={() => {
                        if (item.id === 'custom' && !customOc.portraitUrl && currentAvatarId !== 'custom') {
                          openOcModal()
                        } else {
                          void handleSwitchAvatar(item.id)
                        }
                      }}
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
                          }}
                        >
                          <Plus size={15} />
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
              <button className="btn btn-ghost btn-sm" style={{ padding: '4px 8px' }} onClick={openOcModal}>
                <Sparkles size={13} color="var(--accent)" /> OC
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

          {/* 主动关怀 */}
          {displayProactive.length > 0 && (
            <div className="card" style={{ padding: 12, flexShrink: 0, background: 'var(--gold-soft)', borderColor: 'var(--border-strong)' }}>
              <div className="row" style={{ marginBottom: 4, color: 'var(--accent)', fontWeight: 600, fontSize: 12.5 }}>
                <Bell size={13} /> {activeChar.name} 的小纸条
              </div>
              <div className="col" style={{ gap: 5, maxHeight: 84, overflowY: 'auto' }}>
                {displayProactive.map((p) => (
                  <div key={p.id} style={{ fontSize: 12 }}>
                    <strong>{p.title}：</strong>
                    <span style={{ color: 'var(--text-secondary)' }}>{p.content}</span>
                  </div>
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
                <button className={`tab ${memTab === 'list' ? 'active' : ''}`} style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => setMemTab('list')}>
                  全部 ({memories.length})
                </button>
                <button className={`tab ${memTab === 'search' ? 'active' : ''}`} style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => setMemTab('search')}>
                  搜索
                </button>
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
        <div className="card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, padding: '14px 22px 16px' }}>
          <div className="between" style={{ paddingBottom: 12, borderBottom: '1px solid var(--border-subtle)', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="row" style={{ gap: 9 }}>
                <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: 20, margin: 0 }}>
                  {activeChar.name}
                </h1>
                <span className="badge" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                  {activeChar.archetype}
                </span>
                {mood?.reduce_push && <span className="badge badge-warning">温和陪伴中</span>}
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                {mood?.label ? `当前心境：${mood.label}` : activeChar.roleTitle} · 称呼你「{activeCallName}」
              </div>
            </div>

            <div className="row" style={{ gap: 8 }}>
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
                  <img src={activePosterUrl} alt={activeChar.name} />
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

              {messages.map((m) => (
                <div key={m.id} className={`bubble-row ${m.role}`}>
                  {m.role === 'assistant' && (
                    <div className="chat-avatar">
                      <img src={activePosterUrl} alt={activeChar.name} />
                    </div>
                  )}
                  <div className="bubble">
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
                </div>
              ))}

              {streaming && (
                <div className="bubble-row assistant">
                  <div className="chat-avatar">
                    <img src={activePosterUrl} alt={activeChar.name} />
                  </div>
                  <div className="bubble">
                    <MarkdownView content={streamDraft || '正在想怎么回复你…'} />
                  </div>
                </div>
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
        onClose={() => setStudioOpen(false)}
        character={activeChar}
        posterUrl={activePosterUrl}
        mediaSlots={activeMediaSlots}
        motionRates={activeMotionRates}
        backdropConfig={activeBackdropConfig}
        customWallpapers={customWallpapers}
        onChangeBackdrop={handleChangeBackdrop}
        onChangeMotionRate={handleChangeMotionRate}
        onImportSlotMedia={handleImportSlotMedia}
        onRemoveSlotMedia={handleRemoveSlotMedia}
        onPreviewMotionState={handlePreviewMotionState}
        level={level}
        levelTitle={levelTitle}
        intimacy={intimacy}
        callName={callNames[currentAvatarId] || ''}
        onSaveCallName={handleSaveCallName}
        customOc={customOc}
        onSaveCustomOc={handleSaveCustomOc}
        onToast={onToast}
      />
    </div>
  )
}
