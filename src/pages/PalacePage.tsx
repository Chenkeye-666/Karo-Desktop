import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRightLeft,
  Award,
  BookOpen,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Coffee,
  Compass,
  Crosshair,
  DoorOpen,
  Eye,
  Flower2,
  Frame,
  Lamp,
  LampDesk,
  Lightbulb,
  LightbulbOff,
  List,
  Lock,
  Maximize2,
  Minimize2,
  MoonStar,
  Move,
  Palette,
  Pencil,
  RotateCcw,
  Snowflake,
  Sparkles,
  Sun,
  Trash2,
  UserRound,
  Wrench,
  X,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { api } from '../api/client'
import { type CompanionBrief, LosModuleBanner } from '../components/LosDispatchUI'
import { triggerCelebration } from '../components/MagicEffects'
import { PalaceCabinetModal } from '../components/PalaceCabinetModal'
import {
  type PalaceCameraFocusTarget,
  type PalaceCompanionStandee,
  PalaceIsoStage,
} from '../components/PalaceIsoStage'
import {
  COMPANION_CHANGED_EVENT,
  getCompanionCardPortrait,
  isCustomAvatarId,
  loadCustomOcs,
  resolveCompanion,
} from '../constants/companions'
import { LOS_DISPATCH_EVENT, type LosDispatchDetail, requestLosRefresh } from '../constants/losDispatch'
import { EASE_SMOOTH, SPRING_SNAPPY, TRANSITION_COLLAPSE } from '../constants/motion'
import {
  applySkinPackToItem,
  buildNewItemSkinId,
  defaultSkinPackForRoom,
  getFurnitureSkinPack,
  isFloorLamp,
  isLampLit,
  nextSkinPack,
  PALACE_SKIN_PACKS,
  type PalaceSkinPackId,
  toggleLampSkinId,
} from '../constants/palaceSkins'
import type {
  BrainFile,
  BrainNote,
  LosFeedbackAction,
  LosSignal,
  PalaceItem,
  PalaceItemType,
  PalaceLinkType,
  PalaceReviewResult,
  PalaceRewardItem,
  PalaceRoom,
  PalaceRoomSummary,
  PalaceRoomTheme,
  PalaceShelfBook,
  TwinAvatarId,
  WrongQuestion,
} from '../types/api'
import {
  PALACE_THEMES,
  detectWallPlacement,
  isoToScreen,
  resolvePalaceTheme,
  sortPalaceItemsByDepth,
} from '../utils/palaceIso'

function renderPalaceRoomIcon(theme: PalaceRoomTheme, size = 13) {
  switch (theme) {
    case 'library':
      return <MoonStar size={size} strokeWidth={2} />
    case 'warm_study':
      return <Sun size={size} strokeWidth={2} />
    case 'snow_cabin':
      return <Snowflake size={size} strokeWidth={2} />
    case 'cuphead_parlor':
      return <Coffee size={size} strokeWidth={2} />
  }
}

interface PalacePageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  isActive?: boolean
  onImmersiveSurfaceChange?: (surface: 'none' | 'dark' | 'light') => void
  losSignal?: LosSignal | null
  losCompanion?: CompanionBrief
  onExecuteLosSignal?: (signal: LosSignal) => void
  onFeedbackLosSignal?: (signal: LosSignal, action: Exclude<LosFeedbackAction, 'accepted'>) => void
}

const ITEM_META: Record<PalaceItemType, { label: string; icon: typeof BookOpen; hint: string }> = {
  bookshelf: { label: '书架', icon: BookOpen, hint: '最多放入 12 本笔记/资料/错题，书架格子里会随藏书量切换实景书柜状态' },
  lamp: { label: '落地灯', icon: Lamp, hint: '稳稳立在地板上，可随时开关灯照亮周围地板' },
  desk: { label: '书桌', icon: LampDesk, hint: '放一本常用讲义或手账，靠墙自动对齐朝向' },
  box: { label: '记忆箱', icon: Box, hint: '收纳错题与重要记忆线索的复古雕花箱' },
  frame: { label: '挂画', icon: Frame, hint: '靠后墙自动 30° 挂在墙上，放中庭则自动变成画架' },
  plant: { label: '绿植', icon: Flower2, hint: '给书房添一点柔和生机，也可挂载学习锚点' },
}

const THEME_LIST: PalaceRoomTheme[] = ['library', 'warm_study', 'snow_cabin', 'cuphead_parlor']

const WALL_LABEL: Record<'left-wall' | 'right-wall' | 'floor', string> = {
  'left-wall': '贴左墙摆放',
  'right-wall': '贴右墙摆放',
  floor: '书房中庭',
}

function buildFallbackRooms(activeTheme: PalaceRoomTheme, items: PalaceItem[]): PalaceRoomSummary[] {
  const bookCount = items.reduce((sum, it) => sum + (it.books?.length || 0), 0)
  return THEME_LIST.map((t) => ({
    id: null,
    theme: t,
    name: PALACE_THEMES[t].label,
    custom_name: '',
    default_name: PALACE_THEMES[t].label,
    is_active: t === activeTheme,
    initialized: t === activeTheme,
    item_count: t === activeTheme ? items.length : 0,
    book_count: t === activeTheme ? bookCount : 0,
  }))
}

export function PalacePage({
  onToast,
  isActive = true,
  onImmersiveSurfaceChange,
  losSignal = null,
  losCompanion,
  onExecuteLosSignal,
  onFeedbackLosSignal,
}: PalacePageProps) {
  const [room, setRoom] = useState<PalaceRoom | null>(null)
  const [rooms, setRooms] = useState<PalaceRoomSummary[]>([])
  const [items, setItems] = useState<PalaceItem[]>([])
  const [rewards, setRewards] = useState<PalaceRewardItem[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [cabinetItemId, setCabinetItemId] = useState<number | null>(null)

  const [editingRoomName, setEditingRoomName] = useState(false)
  const [roomNameDraft, setRoomNameDraft] = useState('')

  const [immersiveRoom, setImmersiveRoom] = useState(false)
  const [immersiveEditMode, setImmersiveEditMode] = useState(false)
  const [cameraFocus, setCameraFocus] = useState<PalaceCameraFocusTarget | null>(null)

  const [movingMode, setMovingMode] = useState(false)
  const [newType, setNewType] = useState<PalaceItemType>('bookshelf')
  const [newName, setNewName] = useState('')
  const [skinPack, setSkinPack] = useState<PalaceSkinPackId>('classic')
  const [applyingRoomSkin, setApplyingRoomSkin] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')

  const [pendingReward, setPendingReward] = useState<PalaceRewardItem | null>(null)
  const [showRewards, setShowRewards] = useState(false)
  const [showInventory, setShowInventory] = useState(false)
  const [showCompanion, setShowCompanion] = useState(true)
  const [companionStandee, setCompanionStandee] = useState<PalaceCompanionStandee | null>(null)

  // 全宫殿漫步复习（Method of Loci，支持跨房自动推门巡游）
  const [tourActive, setTourActive] = useState(false)
  const [tourStops, setTourStops] = useState<PalaceItem[]>([])
  const [tourIndex, setTourIndex] = useState(0)

  const [files, setFiles] = useState<BrainFile[]>([])
  const [notes, setNotes] = useState<BrainNote[]>([])
  const [wrongs, setWrongs] = useState<WrongQuestion[]>([])
  const togglingLampIdsRef = useRef<Set<number>>(new Set())
  const losActionRef = useRef<(signal: LosSignal) => void>(() => {})

  const syncRoomsMeta = useCallback(
    (nextTheme: PalaceRoomTheme, nextItems: PalaceItem[], serverRooms?: PalaceRoomSummary[]) => {
      if (serverRooms && serverRooms.length > 0) {
        setRooms(serverRooms)
        return
      }
      setRooms((prev) => {
        const base = prev.length > 0 ? prev : buildFallbackRooms(nextTheme, nextItems)
        const nextBookCount = nextItems.reduce((sum, it) => sum + (it.books?.length || 0), 0)
        return base.map((r) =>
          r.theme === nextTheme
            ? {
                ...r,
                is_active: true,
                initialized: true,
                item_count: nextItems.length,
                book_count: nextBookCount,
              }
            : { ...r, is_active: false }
        )
      })
    },
    []
  )

  const refreshRoomsOverview = useCallback(async (theme?: PalaceRoomTheme) => {
    const res = await api.getPalaceRoom(theme).catch(() => null)
    if (!res) return
    setRoom(res.room)
    setItems(res.items || [])
    syncRoomsMeta(resolvePalaceTheme(res.room.theme).id, res.items || [], res.rooms)
  }, [syncRoomsMeta])

  const syncCompanionStandee = useCallback(async (avatarIdOverride?: TwinAvatarId) => {
    try {
      const [twinRes, mediaMap] = await Promise.all([
        avatarIdOverride ? Promise.resolve({ avatar_id: avatarIdOverride }) : api.getTwinProfile().catch(() => null),
        window.karoDesktop?.listCompanionMedia().catch(() => null) ?? Promise.resolve(null),
      ])
      const avatarId = twinRes?.avatar_id as TwinAvatarId | undefined
      if (!avatarId) return
      const comp = resolveCompanion(avatarId, loadCustomOcs())
      const posterSlot = mediaMap?.[avatarId]?.poster
      const customPosterUrl = posterSlot?.source === 'custom' ? posterSlot.url : ''
      const portrait = isCustomAvatarId(avatarId)
        ? customPosterUrl || comp.img
        : customPosterUrl || getCompanionCardPortrait(avatarId, comp.img)
      setCompanionStandee({
        name: comp.name,
        portrait,
        greeting: '今天也来翻几页书吧',
      })
    } catch {
      // ignore non-critical companion sync errors
    }
  }, [])

  const loadAll = useCallback(async () => {
    try {
      const [roomRes, rewardRes, fileRes, noteRes, wrongRes] = await Promise.all([
        api.getPalaceRoom(),
        api.getPalaceRewards().catch(() => ({ items: [] as PalaceRewardItem[] })),
        api.listBrainFiles({ page: 1, page_size: 50 }).catch(() => ({ items: [] as BrainFile[] })),
        api.listBrainNotes({ page: 1, page_size: 50 }).catch(() => ({ items: [] as BrainNote[] })),
        api.listWrongs().catch(() => ({ items: [] as WrongQuestion[] })),
      ])
      const loadedItems = roomRes.items || []
      const resolvedTheme = resolvePalaceTheme(roomRes.room.theme).id
      setRoom(roomRes.room)
      setItems(loadedItems)
      setSkinPack(defaultSkinPackForRoom(resolvedTheme))
      syncRoomsMeta(resolvedTheme, loadedItems, roomRes.rooms)
      setRewards(rewardRes.items || [])
      setFiles((fileRes.items || []).filter((f) => f.parse_status === 'ok'))
      setNotes(noteRes.items || [])
      setWrongs(wrongRes.items || [])

      void syncCompanionStandee()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载记忆宫殿失败', 'error')
    }
  }, [onToast, syncCompanionStandee, syncRoomsMeta])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  useEffect(() => {
    if (isActive) {
      void syncCompanionStandee()
    }
  }, [isActive, syncCompanionStandee])

  useEffect(() => {
    const onCompanionChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ avatarId?: TwinAvatarId }>).detail
      void syncCompanionStandee(detail?.avatarId)
    }
    window.addEventListener(COMPANION_CHANGED_EVENT, onCompanionChanged)
    return () => window.removeEventListener(COMPANION_CHANGED_EVENT, onCompanionChanged)
  }, [syncCompanionStandee])

  useEffect(() => {
    const onLosDispatch = (e: Event) => {
      const detail = (e as CustomEvent<LosDispatchDetail>).detail
      if (!detail || detail.targetModule !== 'palace') return
      losActionRef.current(detail.signal)
    }
    window.addEventListener(LOS_DISPATCH_EVENT, onLosDispatch)
    return () => window.removeEventListener(LOS_DISPATCH_EVENT, onLosDispatch)
  }, [])

  const activeTheme = resolvePalaceTheme(room?.theme)
  const currentRoomName = (room?.name || '').trim() || activeTheme.label
  const gridW = room?.grid_w || 10
  const gridH = room?.grid_h || 10

  const roomSummaries = useMemo(
    () => (rooms.length > 0 ? rooms : buildFallbackRooms(activeTheme.id, items)),
    [rooms, activeTheme.id, items]
  )

  const palaceTotals = useMemo(() => {
    const totalItems = roomSummaries.reduce((sum, r) => sum + r.item_count, 0)
    const totalBooks = roomSummaries.reduce((sum, r) => sum + r.book_count, 0)
    return { totalItems, totalBooks }
  }, [roomSummaries])

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) || null,
    [items, selectedId]
  )

  const cabinetItem = useMemo(
    () => items.find((i) => i.id === cabinetItemId) || null,
    [items, cabinetItemId]
  )

  const currentRoomBooksCount = useMemo(
    () => items.reduce((sum, it) => sum + (it.books?.length || 0), 0),
    [items]
  )

  const currentTourItem =
    tourActive && tourStops.length > 0 ? tourStops[tourIndex % tourStops.length] : null

  useEffect(() => {
    setRenameDraft(selectedItem?.name || '')
    setMovingMode(false)
  }, [selectedItem?.id, selectedItem?.name])

  // 同步全屏沉浸入室的明暗背景给窗口右上角原生风格控制按钮
  useEffect(() => {
    if (!immersiveRoom) {
      onImmersiveSurfaceChange?.('none')
    } else {
      onImmersiveSurfaceChange?.(activeTheme.isLightBackdrop ? 'light' : 'dark')
    }
    return () => {
      onImmersiveSurfaceChange?.('none')
    }
  }, [immersiveRoom, activeTheme.isLightBackdrop, onImmersiveSurfaceChange])

  // 新手引导切到记忆宫殿时自动退出沉浸全屏，确保聚光灯锚点正常定位
  useEffect(() => {
    const onTourStep = (e: Event) => {
      const detail = (e as CustomEvent<{ nav?: string }>).detail
      if (detail?.nav === 'palace') {
        setImmersiveRoom(false)
        setImmersiveEditMode(false)
        setCabinetItemId(null)
      }
    }
    window.addEventListener('xingye:tour-step', onTourStep)
    return () => window.removeEventListener('xingye:tour-step', onTourStep)
  }, [])

  // ESC 键退出沉浸书房（若正打开实木书柜阅读器，则先关闭书柜）
  useEffect(() => {
    if (!immersiveRoom) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (cabinetItemId !== null) {
        setCabinetItemId(null)
        return
      }
      setImmersiveRoom(false)
      setImmersiveEditMode(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [immersiveRoom, cabinetItemId])

  const focusCameraOnItem = useCallback((item: PalaceItem, zoom = 1.78) => {
    const pt = isoToScreen(item.grid_x, item.grid_y)
    setCameraFocus({ x: pt.x, y: pt.y - 34, zoom, seq: Date.now() + Math.random() })
  }, [])

  const enterRoom = useCallback(
    async (
      theme: PalaceRoomTheme,
      options?: { silent?: boolean; selectItemId?: number | null; focusZoom?: number }
    ) => {
      try {
        const res = await api.updatePalaceRoom({ theme })
        const nextItems = res.items || []
        setRoom(res.room)
        setItems(nextItems)
        setSkinPack(defaultSkinPackForRoom(theme))
        syncRoomsMeta(theme, nextItems, res.rooms)
        setEditingRoomName(false)
        setMovingMode(false)
        setCabinetItemId(null)

        if (options?.selectItemId) {
          const target = nextItems.find((it) => it.id === options.selectItemId) || null
          setSelectedId(target ? target.id : null)
          if (target) {
            focusCameraOnItem(target, options.focusZoom ?? 1.85)
          }
        } else {
          setSelectedId(null)
        }

        if (!options?.silent) {
          const roomLabel = res.room.name || PALACE_THEMES[theme].label
          if (nextItems.length === 0) {
            onToast(`已推门进入「${roomLabel}」（全新空房间，点地板即可自由布置）`, 'success')
          } else {
            onToast(`已进入「${roomLabel}」（${nextItems.length} 件家具）`, 'success')
          }
        }
        return nextItems
      } catch (err) {
        onToast(err instanceof Error ? err.message : '切换房间失败', 'error')
        return null
      }
    },
    [focusCameraOnItem, onToast, syncRoomsMeta]
  )

  async function handleSaveRoomName() {
    if (!room) return
    const theme = activeTheme.id
    try {
      const res = await api.updatePalaceRoom({ theme, name: roomNameDraft.trim() })
      setRoom(res.room)
      syncRoomsMeta(theme, res.items || items, res.rooms)
      setEditingRoomName(false)
      onToast(
        roomNameDraft.trim()
          ? `已将当前房间命名为「${res.room.name}」`
          : `已恢复默认房名「${res.room.name}」`,
        'success'
      )
    } catch (err) {
      onToast(err instanceof Error ? err.message : '修改房名失败', 'error')
    }
  }

  async function handlePlaceAtTile(gx: number, gy: number) {
    if (movingMode && selectedItem) {
      await handleMoveItem(selectedItem, gx, gy)
      return
    }
    if (pendingReward) {
      try {
        const created = await api.createPalaceItem({
          item_type: pendingReward.item_type,
          grid_x: gx,
          grid_y: gy,
          name: pendingReward.name,
          skin_id: buildNewItemSkinId(pendingReward.item_type, skinPack, pendingReward.skin_id),
          room_theme: activeTheme.id,
        })
        const nextItems = [...items, created]
        setItems(nextItems)
        syncRoomsMeta(activeTheme.id, nextItems)
        setSelectedId(created.id)
        setPendingReward(null)
        const r = await api.getPalaceRewards().catch(() => null)
        if (r) setRewards(r.items)
        onToast(`已将「${pendingReward.name}」摆进「${currentRoomName}」`, 'success')
        triggerCelebration({ x: 0.44, y: 0.46, count: 48 })
      } catch (err) {
        onToast(err instanceof Error ? err.message : '摆放纪念摆件失败', 'error')
      }
      return
    }

    try {
      const created = await api.createPalaceItem({
        item_type: newType,
        grid_x: gx,
        grid_y: gy,
        name: newName.trim() || undefined,
        skin_id: buildNewItemSkinId(newType, skinPack),
        room_theme: activeTheme.id,
      })
      const nextItems = [...items, created]
      setItems(nextItems)
      syncRoomsMeta(activeTheme.id, nextItems)
      setSelectedId(created.id)
      setNewName('')
      onToast(`已在「${currentRoomName}」摆放${ITEM_META[created.item_type].label}`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '摆放失败', 'error')
    }
  }

  async function handleMoveItem(item: PalaceItem, gx: number, gy: number) {
    try {
      const updated = await api.updatePalaceItem(item.id, { grid_x: gx, grid_y: gy })
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
      setSelectedId(updated.id)
      setMovingMode(false)
      onToast(`已将「${updated.name || ITEM_META[updated.item_type].label}」挪到 (${gx}, ${gy})`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '挪动位置失败', 'error')
    }
  }

  async function handleTransferItemToRoom(item: PalaceItem, targetTheme: PalaceRoomTheme) {
    if (targetTheme === activeTheme.id) return
    const targetSummary = roomSummaries.find((r) => r.theme === targetTheme)
    const targetLabel = targetSummary?.name || PALACE_THEMES[targetTheme].label
    const itemLabel = item.name || ITEM_META[item.item_type]?.label || '家具'
    const bookCount = item.books?.length || 0
    try {
      await api.updatePalaceItem(item.id, { target_room_theme: targetTheme })
      if (selectedId === item.id) setSelectedId(null)
      if (cabinetItemId === item.id) setCabinetItemId(null)
      await Promise.all([
        refreshRoomsOverview(activeTheme.id),
        api.getPalaceRewards().then((r) => setRewards(r.items)).catch(() => null),
      ])
      onToast(
        bookCount > 0
          ? `已将「${itemLabel}」连同 ${bookCount} 本藏书一起搬入「${targetLabel}」`
          : `已将「${itemLabel}」搬入「${targetLabel}」`,
        'success'
      )
    } catch (err) {
      onToast(err instanceof Error ? err.message : '跨房搬运失败', 'error')
    }
  }

  async function handleBringRewardHere(rw: PalaceRewardItem) {
    if (!rw.placed_item_id) return
    try {
      const moved = await api.updatePalaceItem(rw.placed_item_id, {
        target_room_theme: activeTheme.id,
      })
      await Promise.all([
        refreshRoomsOverview(activeTheme.id),
        api.getPalaceRewards().then((r) => setRewards(r.items)).catch(() => null),
      ])
      setSelectedId(moved.id)
      focusCameraOnItem(moved, 1.85)
      onToast(`已将「${rw.name}」从「${rw.placed_room_name || '其他房间'}」搬到「${currentRoomName}」`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '搬运摆件失败', 'error')
    }
  }

  async function handleToggleLamp(item: PalaceItem) {
    if (togglingLampIdsRef.current.has(item.id)) return
    const latest = items.find((it) => it.id === item.id) || item
    const prevSkin = latest.skin_id || ''
    const nextSkin = toggleLampSkinId(prevSkin)
    const nextLit = nextSkin !== 'off' && nextSkin !== 'cuphead:off'
    togglingLampIdsRef.current.add(item.id)
    setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, skin_id: nextSkin } : it)))
    try {
      const updated = await api.updatePalaceItem(item.id, { skin_id: nextSkin })
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
      onToast(nextLit ? '落地灯已点亮，暖光照亮了地板' : '落地灯已轻按熄灭', 'info')
    } catch (err) {
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, skin_id: prevSkin } : it)))
      onToast(err instanceof Error ? err.message : '切换灯光失败', 'error')
    } finally {
      togglingLampIdsRef.current.delete(item.id)
    }
  }

  async function handleSwitchItemSkin(item: PalaceItem, targetPack: PalaceSkinPackId) {
    const latest = items.find((it) => it.id === item.id) || item
    if (getFurnitureSkinPack(latest.skin_id) === targetPack) return
    const prevSkin = latest.skin_id || ''
    const nextSkin = applySkinPackToItem(latest, targetPack)
    setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, skin_id: nextSkin } : it)))
    try {
      const updated = await api.updatePalaceItem(item.id, { skin_id: nextSkin })
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
      const packLabel = PALACE_SKIN_PACKS.find((p) => p.id === targetPack)?.label || targetPack
      onToast(`已将「${latest.name || ITEM_META[latest.item_type].label}」切换为${packLabel}皮肤`, 'success')
    } catch (err) {
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, skin_id: prevSkin } : it)))
      onToast(err instanceof Error ? err.message : '切换皮肤失败', 'error')
    }
  }

  async function handleApplySkinToWholeRoom(targetPack: PalaceSkinPackId) {
    if (applyingRoomSkin || items.length === 0) return
    const toChange = items.filter((it) => getFurnitureSkinPack(it.skin_id) !== targetPack)
    if (toChange.length === 0) return
    setApplyingRoomSkin(true)
    const prevMap = new Map(toChange.map((it) => [it.id, it.skin_id || '']))
    setItems((prev) =>
      prev.map((it) =>
        prevMap.has(it.id) ? { ...it, skin_id: applySkinPackToItem(it, targetPack) } : it
      )
    )
    try {
      const results = await Promise.all(
        toChange.map((it) => api.updatePalaceItem(it.id, { skin_id: applySkinPackToItem(it, targetPack) }))
      )
      const updatedMap = new Map(results.map((u) => [u.id, u]))
      setItems((prev) => prev.map((it) => updatedMap.get(it.id) || it))
      const packLabel = PALACE_SKIN_PACKS.find((p) => p.id === targetPack)?.label || targetPack
      onToast(`已将「${currentRoomName}」全部 ${toChange.length} 件摆件切换为${packLabel}皮肤`, 'success')
    } catch (err) {
      setItems((prev) =>
        prev.map((it) => (prevMap.has(it.id) ? { ...it, skin_id: prevMap.get(it.id)! } : it))
      )
      onToast(err instanceof Error ? err.message : '批量换肤失败', 'error')
    } finally {
      setApplyingRoomSkin(false)
    }
  }

  function handleDoubleClickItem(item: PalaceItem) {
    setSelectedId(item.id)
    if (isFloorLamp(item)) {
      void handleToggleLamp(item)
      return
    }
    setCabinetItemId(item.id)
  }

  async function handleRename() {
    if (!selectedItem || !renameDraft.trim()) return
    try {
      const updated = await api.updatePalaceItem(selectedItem.id, { name: renameDraft.trim() })
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
      onToast('家具名称已更新', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '重命名失败', 'error')
    }
  }

  async function handleDeleteItemById(target: PalaceItem) {
    try {
      await api.deletePalaceItem(target.id)
      const nextItems = items.filter((it) => it.id !== target.id)
      setItems(nextItems)
      syncRoomsMeta(activeTheme.id, nextItems)
      if (cabinetItemId === target.id) setCabinetItemId(null)
      if (selectedId === target.id) setSelectedId(null)
      const r = await api.getPalaceRewards().catch(() => null)
      if (r) setRewards(r.items)
      onToast('已移出当前房间（原笔记与资料不受影响）', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  async function handleDelete() {
    if (!selectedItem) return
    await handleDeleteItemById(selectedItem)
  }

  async function handleAddBookToCabinet(payload: {
    link_type: Exclude<PalaceLinkType, 'none'>
    link_id: number
    title?: string
    spine_color?: string
  }) {
    if (!cabinetItem) return
    try {
      const res = await api.addPalaceShelfBook(cabinetItem.id, payload)
      const nextItems = items.map((it) => (it.id === res.item.id ? res.item : it))
      setItems(nextItems)
      syncRoomsMeta(activeTheme.id, nextItems)
      onToast(`已将《${res.book.title || '藏书'}》放进书柜`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '放书失败', 'error')
    }
  }

  async function handleRemoveBookFromCabinet(bookId: number) {
    if (!cabinetItem) return
    try {
      const res = await api.removePalaceShelfBook(cabinetItem.id, bookId)
      const nextItems = items.map((it) => (it.id === res.item.id ? res.item : it))
      setItems(nextItems)
      syncRoomsMeta(activeTheme.id, nextItems)
      onToast('已从书架取出（原知识保留在智脑中）', 'info')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '取出失败', 'error')
    }
  }

  async function handleReviewBookInCabinet(book: PalaceShelfBook): Promise<PalaceReviewResult | null> {
    if (!cabinetItem) return null
    try {
      const res = await api.reviewPalaceShelfBook(cabinetItem.id, book.id)
      setItems((prev) =>
        prev.map((it) =>
          it.id === cabinetItem.id
            ? { ...it, review_count: res.review_count, last_review_at: res.last_review_at }
            : it
        )
      )
      requestLosRefresh({ useAi: false, silent: true })
      return res
    } catch (err) {
      onToast(err instanceof Error ? err.message : '翻开书本失败', 'error')
      return null
    }
  }

  async function focusTourStop(stop: PalaceItem) {
    const stopTheme = resolvePalaceTheme(stop.room_theme || activeTheme.id).id
    if (stopTheme !== activeTheme.id) {
      await enterRoom(stopTheme, { silent: true, selectItemId: stop.id, focusZoom: 1.78 })
      onToast(`漫步进入「${stop.room_name || PALACE_THEMES[stopTheme].label}」`, 'info')
    } else {
      setSelectedId(stop.id)
      focusCameraOnItem(stop, 1.78)
    }
  }

  async function handleStartTour() {
    try {
      const allRes = await api.listPalaceItems().catch(() => ({ items }))
      const allItems = allRes.items || items
      const linkable = allItems.filter(
        (it) => (it.books && it.books.length > 0) || it.link_type !== 'none'
      )
      if (linkable.length === 0) {
        onToast('先往任意房间的书架或记忆箱里放几本书，就能开启全宫殿漫步复习啦', 'info')
        return
      }
      // 优先从当前房间开始，再依次巡游其余房间，每间房内按空间深度排序
      const orderedThemes: PalaceRoomTheme[] = [
        activeTheme.id,
        ...THEME_LIST.filter((t) => t !== activeTheme.id),
      ]
      const stops: PalaceItem[] = []
      for (const th of orderedThemes) {
        const roomGroup = linkable.filter(
          (it) => resolvePalaceTheme(it.room_theme || activeTheme.id).id === th
        )
        stops.push(...sortPalaceItemsByDepth(roomGroup))
      }

      setTourStops(stops)
      setTourIndex(0)
      setTourActive(true)
      setShowRewards(false)
      await focusTourStop(stops[0])
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动漫步复习失败', 'error')
    }
  }

  async function handleStepTour(delta: number) {
    if (tourStops.length === 0) return
    const nextIdx = (tourIndex + delta + tourStops.length) % tourStops.length
    setTourIndex(nextIdx)
    await focusTourStop(tourStops[nextIdx])
  }

  const SelectedIcon = selectedItem ? ITEM_META[selectedItem.item_type]?.icon || Box : Box
  const selectedIsLamp = isFloorLamp(selectedItem)
  const selectedLampLit = isLampLit(selectedItem)
  const selectedSkinPack = selectedItem ? getFurnitureSkinPack(selectedItem.skin_id) : 'classic'
  const roomHasOtherSkinItems = useMemo(
    () => items.some((it) => getFurnitureSkinPack(it.skin_id) !== skinPack),
    [items, skinPack]
  )
  const placingLabel = pendingReward ? pendingReward.name : ITEM_META[newType].label

  losActionRef.current = (signal: LosSignal) => {
    const p = signal.action_payload || {}
    const targetThemeRaw = typeof p.room_theme === 'string' ? p.room_theme.trim() : ''
    const targetItemId = typeof p.item_id === 'number' ? p.item_id : null
    if (targetThemeRaw && resolvePalaceTheme(targetThemeRaw).id !== activeTheme.id) {
      void enterRoom(resolvePalaceTheme(targetThemeRaw).id, {
        selectItemId: targetItemId,
        focusZoom: 1.78,
      })
      return
    }
    if (targetItemId) {
      const found = items.find((it) => it.id === targetItemId)
      if (found) {
        setSelectedId(found.id)
        focusCameraOnItem(found, 1.78)
        onToast(`已定位到「${found.name || ITEM_META[found.item_type].label}」，双击即可翻书复习`, 'success')
        return
      }
    }
    void handleStartTour()
  }

  return (
    <div className="page-full">
      <div className="page-header" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <h1 className="page-title">记忆宫殿 · {currentRoomName}</h1>
            {!editingRoomName ? (
              <button
                className="btn btn-sm"
                style={{ padding: '3px 8px', fontSize: 11.5 }}
                title="自定义这间房的用途名字（如「高数与物理馆」）"
                onClick={() => {
                  setRoomNameDraft(room?.custom_name || '')
                  setEditingRoomName(true)
                }}
              >
                <Pencil size={11} /> 命名房间
              </button>
            ) : (
              <div className="row" style={{ gap: 5 }}>
                <input
                  className="input"
                  style={{ width: 170, padding: '4px 9px', fontSize: 12.5 }}
                  maxLength={64}
                  autoFocus
                  placeholder={activeTheme.label}
                  value={roomNameDraft}
                  onChange={(e) => setRoomNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveRoomName()
                    if (e.key === 'Escape') setEditingRoomName(false)
                  }}
                />
                <button
                  className="btn btn-gold btn-sm"
                  style={{ padding: '4px 8px' }}
                  onClick={() => void handleSaveRoomName()}
                >
                  <Check size={12} /> 保存
                </button>
                <button
                  className="btn btn-sm"
                  style={{ padding: '4px 7px' }}
                  onClick={() => setEditingRoomName(false)}
                >
                  <X size={12} />
                </button>
              </div>
            )}
          </div>
          <p className="page-desc">
            本房 {items.length} / 20 件家具 · {currentRoomBooksCount} 本藏书 · 全宫殿 4 间房共{' '}
            {palaceTotals.totalItems} 件家具 / {palaceTotals.totalBooks} 本藏书
          </p>
        </div>

        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button
            className="btn btn-gold btn-sm"
            onClick={() => {
              setImmersiveRoom(true)
              setImmersiveEditMode(false)
            }}
          >
            <Maximize2 size={13} /> 沉浸进入书房
          </button>
          <button
            className={`btn btn-sm ${tourActive ? 'btn-gold' : ''}`}
            onClick={() => {
              if (tourActive) {
                setTourActive(false)
              } else {
                void handleStartTour()
              }
            }}
          >
            <Compass size={13} /> {tourActive ? '退出漫步' : '全宫殿漫步'}
          </button>
          <button
            className={`btn btn-sm ${showInventory ? 'btn-gold' : ''}`}
            onClick={() => setShowInventory((v) => !v)}
          >
            <List size={13} /> 本房清单 ({items.length}/20)
          </button>
          <button
            className={`btn btn-sm ${showRewards ? 'btn-gold' : ''}`}
            onClick={() => setShowRewards((v) => !v)}
          >
            <Award size={13} /> 成就摆件 ({rewards.filter((r) => r.unlocked).length}/{rewards.length || 4})
          </button>
          <button
            className={`btn btn-sm ${showCompanion ? 'btn-gold' : ''}`}
            onClick={() => setShowCompanion((v) => !v)}
            title="让当前学伴的迷你立牌入驻你的 2.5D 书房"
          >
            <UserRound size={13} /> {showCompanion ? '学伴已入驻' : '请学伴入驻'}
          </button>
          <button className="btn btn-sm" onClick={() => void loadAll()}>
            <RotateCcw size={13} /> 刷新
          </button>
        </div>
      </div>

      {/* 多房间导览栏：每套风格即一间独立房间，带各自家具与藏书徽章 */}
      <div className="palace-theme-bar" data-tour="palace-rooms">
        <span className="muted row" style={{ fontSize: 12, gap: 5, flexShrink: 0 }}>
          <DoorOpen size={13} /> 宫殿房间
        </span>
        <div className="palace-theme-pills">
          {roomSummaries.map((rs) => {
            const meta = PALACE_THEMES[rs.theme]
            const active = activeTheme.id === rs.theme
            const statusText =
              rs.item_count === 0
                ? '空房'
                : rs.book_count > 0
                  ? `${rs.item_count}件 · ${rs.book_count}书`
                  : `${rs.item_count}件`
            return (
              <button
                key={rs.theme}
                className={`palace-theme-pill palace-theme-pill-motion ${active ? 'active' : ''}`}
                title={`${rs.name}（${meta.desc}）· ${rs.item_count}/20 件家具`}
                onClick={() => {
                  if (!active) void enterRoom(rs.theme)
                }}
              >
                {active && (
                  <motion.span
                    layoutId="palace-room-pill-bg"
                    className="palace-theme-pill-active-bg"
                    transition={SPRING_SNAPPY}
                    aria-hidden="true"
                  />
                )}
                <span className="palace-room-icon palace-pill-content" aria-hidden="true">
                  {renderPalaceRoomIcon(rs.theme, 13)}
                </span>
                <span className="palace-theme-pill-label palace-pill-content">{rs.name}</span>
                <span className="palace-room-meta palace-pill-content">{statusText}</span>
              </button>
            )
          })}
        </div>
      </div>

      {losCompanion && onExecuteLosSignal && onFeedbackLosSignal && (
        <LosModuleBanner
          signal={losSignal}
          companion={losCompanion}
          onExecute={onExecuteLosSignal}
          onFeedback={onFeedbackLosSignal}
        />
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(540px, 1.55fr) minmax(300px, 390px)',
          gap: 18,
          flex: 1,
          minHeight: 0,
        }}
      >
        {/* 左侧：2.5D 立体书房舞台 + 家具工具栏 */}
        <div
          className="card col"
          data-tour="palace-stage"
          style={{ gap: 12, padding: 14, minHeight: 0, overflow: 'hidden' }}
        >
          <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className="chips">
              {(Object.keys(ITEM_META) as PalaceItemType[]).map((t) => {
                const Icon = ITEM_META[t].icon
                const isSelected = !pendingReward && newType === t
                return (
                  <button
                    key={t}
                    className={`chip ${isSelected ? 'selected' : ''}`}
                    title={ITEM_META[t].hint}
                    onClick={() => {
                      setPendingReward(null)
                      setNewType(t)
                    }}
                  >
                    <Icon size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
                    {ITEM_META[t].label}
                  </button>
                )
              })}
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <div className="chips" style={{ gap: 4 }}>
                {PALACE_SKIN_PACKS.map((pk) => (
                  <button
                    key={pk.id}
                    type="button"
                    className={`chip ${skinPack === pk.id ? 'selected' : ''}`}
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    title={`${pk.label}：${pk.desc}`}
                    onClick={() => setSkinPack(pk.id)}
                  >
                    <Palette size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                    {pk.label}
                  </button>
                ))}
              </div>
              {roomHasOtherSkinItems && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={applyingRoomSkin}
                  style={{ padding: '4px 9px', fontSize: 11.5 }}
                  title={`把当前房间所有摆件一键切换为「${PALACE_SKIN_PACKS.find((p) => p.id === skinPack)?.label}」皮肤`}
                  onClick={() => void handleApplySkinToWholeRoom(skinPack)}
                >
                  {applyingRoomSkin ? '换肤中…' : '全房换肤'}
                </button>
              )}
              <input
                className="input"
                style={{ width: 156, padding: '5px 10px', fontSize: 12.5 }}
                maxLength={64}
                placeholder="摆放前命名（选填）"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>
          </div>

          {pendingReward && (
            <div className="badge badge-gold between" style={{ padding: '7px 12px', borderRadius: 10 }}>
              <span className="row" style={{ gap: 6 }}>
                <Award size={14} /> 正在摆放唯一珍藏「{pendingReward.name}」：点击地板空位放下
              </span>
              <button
                className="btn btn-sm"
                style={{ padding: '2px 8px', fontSize: 11.5 }}
                onClick={() => setPendingReward(null)}
              >
                取消
              </button>
            </div>
          )}

          {movingMode && selectedItem && (
            <div className="badge badge-gold between" style={{ padding: '7px 12px', borderRadius: 10 }}>
              <span className="row" style={{ gap: 6 }}>
                <Move size={13} /> 移动模式：点击任意空地挪过去，也可以直接按住家具拖动！
              </span>
              <button
                className="btn btn-sm"
                style={{ padding: '2px 8px', fontSize: 11.5 }}
                onClick={() => setMovingMode(false)}
              >
                取消
              </button>
            </div>
          )}

          <motion.div
            key={activeTheme.id}
            initial={{ opacity: 0.55 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.24, ease: EASE_SMOOTH }}
            style={{ flex: 1, minHeight: 0, display: 'flex' }}
          >
            <PalaceIsoStage
              theme={room?.theme}
              gridW={gridW}
              gridH={gridH}
              items={items}
              selectedId={selectedId}
              tourFocusId={currentTourItem?.id ?? null}
              movingMode={movingMode}
              focusTarget={cameraFocus}
              placingLabel={placingLabel}
              companion={companionStandee}
              showCompanion={showCompanion}
              onToggleImmersive={() => {
                setImmersiveRoom(true)
                setImmersiveEditMode(false)
              }}
              onSelectItem={(it) => {
                setSelectedId(it ? it.id : null)
                setMovingMode(false)
              }}
              onPlaceAtTile={(gx, gy) => void handlePlaceAtTile(gx, gy)}
              onMoveItem={(item, gx, gy) => void handleMoveItem(item, gx, gy)}
              onDragBlocked={(occupant, gx, gy) => {
                const label = occupant.name || ITEM_META[occupant.item_type]?.label || '家具'
                const extra = occupant.item_type === 'frame' ? '（墙上挂画占用了这个墙脚格）' : ''
                onToast(`(${gx}, ${gy}) 已被「${label}」占用${extra}`, 'info')
              }}
              onDoubleClickItem={handleDoubleClickItem}
            />
          </motion.div>
        </div>

        {/* 右侧：漫步导览 / 成就摆件 / 家具检视器 */}
        <div className="col" style={{ minHeight: 0, overflowY: 'auto', gap: 14 }}>
          {tourActive && currentTourItem && (
            <div className="card col" style={{ gap: 10, borderColor: 'var(--accent)' }}>
              <div className="between">
                <span className="row" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
                  <Compass size={15} color="var(--accent)" /> 全宫殿漫步复习
                </span>
                <span className="badge badge-gold">
                  第 {(tourIndex % tourStops.length) + 1} / {tourStops.length} 站
                </span>
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                当前位于【{currentRoomName}】·「
                {currentTourItem.name || ITEM_META[currentTourItem.item_type].label}」（共{' '}
                {currentTourItem.books?.length || (currentTourItem.link_type !== 'none' ? 1 : 0)} 本知识），先闭眼回忆里面存了什么，再开柜核对！
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn btn-sm" onClick={() => void handleStepTour(-1)}>
                  <ChevronLeft size={14} /> 上一站
                </button>
                <button
                  className="btn btn-gold btn-sm"
                  style={{ flex: 1 }}
                  onClick={() => setCabinetItemId(currentTourItem.id)}
                >
                  <BookOpen size={13} /> 开柜翻书核对
                </button>
                <button className="btn btn-sm" onClick={() => void handleStepTour(1)}>
                  下一站 <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}

          <AnimatePresence initial={false}>
            {showRewards && (
              <motion.div
                key="palace-rewards-card"
                className="card col"
                style={{ gap: 10 }}
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={TRANSITION_COLLAPSE}
              >
              <div className="between">
                <span className="row" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
                  <Award size={15} color="var(--accent)" /> 成就纪念摆件（全宫殿唯一）
                </span>
                <button className="btn btn-sm" onClick={() => setShowRewards(false)}>
                  收起
                </button>
              </div>
              <div className="col" style={{ gap: 8 }}>
                {rewards.map((rw) => {
                  const placedTheme = rw.placed_room_theme
                    ? resolvePalaceTheme(rw.placed_room_theme).id
                    : null
                  const inCurrentRoom = placedTheme === activeTheme.id
                  return (
                    <div key={rw.skin_id} className="palace-reward-card">
                      <div className="between" style={{ gap: 8 }}>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                          {rw.unlocked ? '✨ ' : '🔒 '}
                          {rw.name}
                        </div>
                        {rw.placed ? (
                          <span className="badge badge-gold">
                            已摆在 · {rw.placed_room_name || '本房'}
                          </span>
                        ) : rw.unlocked ? (
                          <button
                            className="btn btn-gold btn-sm"
                            style={{ padding: '4px 10px', fontSize: 11.5 }}
                            onClick={() => {
                              setPendingReward(rw)
                              onToast(`请点击「${currentRoomName}」地板空位摆放「${rw.name}」`, 'info')
                            }}
                          >
                            摆进此房
                          </button>
                        ) : (
                          <span className="muted row" style={{ fontSize: 11.5, gap: 3 }}>
                            <Lock size={11} /> 未解锁
                          </span>
                        )}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {rw.description}
                      </div>
                      <div className="between" style={{ gap: 6, alignItems: 'center' }}>
                        <div style={{ fontSize: 11.5, color: 'var(--accent)' }}>{rw.progress_text}</div>
                        {rw.placed && rw.placed_item_id && (
                          <div className="row" style={{ gap: 6 }}>
                            {!inCurrentRoom && placedTheme && (
                              <button
                                className="btn btn-sm"
                                style={{ padding: '3px 8px', fontSize: 11 }}
                                onClick={() =>
                                  void enterRoom(placedTheme, {
                                    selectItemId: rw.placed_item_id,
                                    focusZoom: 1.9,
                                  })
                                }
                              >
                                去看看
                              </button>
                            )}
                            {!inCurrentRoom ? (
                              <button
                                className="btn btn-gold btn-sm"
                                style={{ padding: '3px 8px', fontSize: 11 }}
                                onClick={() => void handleBringRewardHere(rw)}
                              >
                                搬到此房
                              </button>
                            ) : (
                              <button
                                className="btn btn-sm"
                                style={{ padding: '3px 8px', fontSize: 11 }}
                                onClick={() => {
                                  const found = items.find((i) => i.id === rw.placed_item_id)
                                  if (found) {
                                    setSelectedId(found.id)
                                    focusCameraOnItem(found, 1.9)
                                  }
                                }}
                              >
                                定位查看
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {showInventory && (
              <motion.div
                key="palace-inventory-card"
                className="card col"
                style={{ gap: 8 }}
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={TRANSITION_COLLAPSE}
              >
              <div className="between">
                <span className="row" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
                  <List size={15} color="var(--accent)" /> {currentRoomName}家具 ({items.length}/20)
                </span>
                <button className="btn btn-sm" onClick={() => setShowInventory(false)}>
                  收起
                </button>
              </div>
              {items.length === 0 ? (
                <div className="muted" style={{ fontSize: 12 }}>
                  这间房还是空的，点击地板任意位置开始布置，或从其他房间把家具搬过来。
                </div>
              ) : (
                <div className="col" style={{ gap: 6, maxHeight: 220, overflowY: 'auto' }}>
                  {items.map((it) => {
                    const Icon = ITEM_META[it.item_type]?.icon || Box
                    const active = it.id === selectedId
                    return (
                      <div
                        key={it.id}
                        className="row"
                        style={{
                          gap: 8,
                          padding: '6px 9px',
                          borderRadius: 10,
                          border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                          background: active ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                          cursor: 'pointer',
                        }}
                        onClick={() => setSelectedId(it.id)}
                      >
                        <Icon size={14} color="var(--accent)" />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 12.5,
                              fontWeight: 600,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {it.name || ITEM_META[it.item_type]?.label}
                          </div>
                          <div className="muted" style={{ fontSize: 11 }}>
                            ({it.grid_x}, {it.grid_y}) · {it.books?.length || 0} 本书
                          </div>
                        </div>
                        <button
                          className="btn btn-sm btn-danger"
                          style={{ padding: '3px 7px' }}
                          disabled={it.is_reward}
                          title={it.is_reward ? '纪念奖励不可删除' : '移出当前房间'}
                          onClick={(e) => {
                            e.stopPropagation()
                            void handleDeleteItemById(it)
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
              </motion.div>
            )}
          </AnimatePresence>

          {!selectedItem ? (
            <div className="card empty-state" style={{ flex: 1 }}>
              <Sparkles size={26} color="var(--accent)" />
              <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, color: 'var(--text-primary)' }}>
                {items.length === 0 ? `欢迎推开「${currentRoomName}」` : `打造你的「${currentRoomName}」`}
              </div>
              <div className="muted" style={{ maxWidth: 280, lineHeight: 1.65 }}>
                {items.length === 0
                  ? '这是一间全新的独立空房间，按学科或心情自由布置吧！点击地板空位就能放家具，也可以去其他房间把书架连书一起搬过来。'
                  : '点地板空位放置书架、落地灯或挂画；按住家具可直接拖拽挪位；双击书架把真实笔记与错题放进书格！'}
              </div>
            </div>
          ) : (
            <div className="card col" style={{ gap: 14 }}>
              <div className="between">
                <div className="row" style={{ gap: 12 }}>
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 12,
                      background: 'var(--accent-soft)',
                      border: '1px solid var(--border-strong)',
                      display: 'grid',
                      placeItems: 'center',
                      color: 'var(--accent)',
                    }}
                  >
                    <SelectedIcon size={20} />
                  </div>
                  <div>
                    <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, fontWeight: 700 }}>
                      {selectedItem.name || ITEM_META[selectedItem.item_type]?.label}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {WALL_LABEL[detectWallPlacement(selectedItem.grid_x, selectedItem.grid_y)]} · ({selectedItem.grid_x},{' '}
                      {selectedItem.grid_y}) · 复习 {selectedItem.review_count} 次
                    </div>
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    className="btn btn-sm"
                    onClick={() => focusCameraOnItem(selectedItem, 1.85)}
                    title="把镜头丝滑拉近到这件家具前"
                  >
                    <Crosshair size={13} /> 拉近看
                  </button>
                  <button
                    className={`btn btn-sm ${movingMode ? 'btn-gold' : ''}`}
                    onClick={() => setMovingMode((v) => !v)}
                    title="也可以直接在舞台上按住家具拖动"
                  >
                    <Move size={13} /> {movingMode ? '取消' : '挪位'}
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    disabled={selectedItem.is_reward}
                    title={selectedItem.is_reward ? '纪念奖励不可删除' : '移出当前房间'}
                    onClick={() => void handleDelete()}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {/* 单件家具 / 成就摆件外观皮肤切换 */}
              <div className="card-subtle between" style={{ padding: '8px 11px', gap: 8 }}>
                <span className="row" style={{ gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                  <Palette size={13} color="var(--accent)" /> 摆件皮肤
                </span>
                <div className="chips" style={{ gap: 5 }}>
                  {PALACE_SKIN_PACKS.map((pk) => (
                    <button
                      key={pk.id}
                      type="button"
                      className={`chip ${selectedSkinPack === pk.id ? 'selected' : ''}`}
                      style={{ padding: '3px 10px', fontSize: 12 }}
                      onClick={() => void handleSwitchItemSkin(selectedItem, pk.id)}
                    >
                      {pk.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 落地灯专属实体开关 */}
              {selectedIsLamp && (
                <button
                  className={`btn ${selectedLampLit ? 'btn-gold' : ''}`}
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={() => void handleToggleLamp(selectedItem)}
                >
                  {selectedLampLit ? <Lightbulb size={15} /> : <LightbulbOff size={15} />}
                  {selectedLampLit ? '落地灯已亮 · 点击关灯' : '落地灯已熄 · 点击开灯照亮地板'}
                </button>
              )}

              {/* 核心入口：打开实体书柜放书 / 翻书 */}
              <button
                className="btn btn-gold"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => setCabinetItemId(selectedItem.id)}
              >
                <BookOpen size={15} />
                {selectedItem.item_type === 'bookshelf'
                  ? `打开书架 · 放书 / 翻书 (${selectedItem.books?.length || 0}/12)`
                  : `打开知识收纳 · 放书 / 翻书 (${selectedItem.books?.length || 0}/12)`}
              </button>

              {/* 柜内真书预览条 */}
              <div className="card-subtle col" style={{ gap: 8 }}>
                <div className="between">
                  <span style={{ fontWeight: 600, fontSize: 13 }}>当前收纳的真书</span>
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    {selectedItem.books?.length || 0} 本
                  </span>
                </div>
                {selectedItem.books && selectedItem.books.length > 0 ? (
                  <div className="col" style={{ gap: 6 }}>
                    {selectedItem.books.map((bk) => (
                      <button
                        key={bk.id}
                        className="palace-mini-book-row"
                        onClick={() => setCabinetItemId(selectedItem.id)}
                      >
                        <span
                          className="palace-mini-book-dot"
                          style={{ background: bk.spine_color || '#2b6cb0' }}
                        />
                        <span className="palace-mini-book-title">{bk.title || '未命名藏书'}</span>
                        <span className="muted" style={{ fontSize: 11 }}>
                          {bk.link_type === 'note' ? '笔记' : bk.link_type === 'file' ? '资料' : '错题'}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                    还没有放入书籍。点击上方「打开书架」把你的笔记、讲义或错题放进这件家具，书架会自动切换满书外观！
                  </div>
                )}
              </div>

              {/* 跨房带书搬家 */}
              <div className="card-subtle col" style={{ gap: 7 }}>
                <div className="between">
                  <span className="row" style={{ fontWeight: 600, fontSize: 12.5, gap: 5 }}>
                    <ArrowRightLeft size={13} color="var(--accent)" /> 搬去其他房间
                  </span>
                  <span className="muted" style={{ fontSize: 11 }}>
                    连同柜内藏书一并搬移
                  </span>
                </div>
                <div className="palace-transfer-grid">
                  {roomSummaries
                    .filter((rs) => rs.theme !== activeTheme.id)
                    .map((rs) => {
                      const full = rs.item_count >= 20
                      return (
                        <button
                          key={rs.theme}
                          type="button"
                          className="palace-transfer-btn"
                          disabled={full}
                          title={full ? '目标房间已满 20 件' : `将此家具搬入「${rs.name}」`}
                          onClick={() => void handleTransferItemToRoom(selectedItem, rs.theme)}
                        >
                          <span
                            style={{
                              fontSize: 12,
                              fontWeight: 600,
                              width: '100%',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {rs.name}
                          </span>
                          <span className="muted" style={{ fontSize: 10.5 }}>
                            {full ? '已满 (20/20)' : `${rs.item_count}/20 件`}
                          </span>
                        </button>
                      )
                    })}
                </div>
              </div>

              {/* 重命名 */}
              <div className="row" style={{ gap: 8 }}>
                <input
                  className="input"
                  placeholder="给这件家具取个名字"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                />
                <button className="btn btn-sm" onClick={() => void handleRename()}>
                  重命名
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 全屏「沉浸入室」书房视图：支持在 4 间独立房间之间直接推门穿梭 */}
      {immersiveRoom && (
        <div
          className={`palace-immersive-shell ${activeTheme.isLightBackdrop ? 'is-light' : ''}`}
          style={{
            background: `radial-gradient(circle at 50% 24%, ${activeTheme.backdropTop} 0%, ${activeTheme.backdropBottom} 100%)`,
          }}
        >
          {/* 顶部沉浸浮动栏（右侧自动预留系统窗口控制按钮空间） */}
          <div className="palace-immersive-topbar">
            <div className="palace-immersive-pill" style={{ gap: 6, flexWrap: 'wrap' }}>
              {roomSummaries.map((rs) => {
                const meta = PALACE_THEMES[rs.theme]
                const active = activeTheme.id === rs.theme
                return (
                  <button
                    key={rs.theme}
                    type="button"
                    title={`${rs.name} · ${rs.item_count} 件家具`}
                    className={`palace-immersive-room-btn ${active ? 'active' : ''}`}
                    onClick={() => {
                      if (!active) void enterRoom(rs.theme)
                    }}
                  >
                    <span className="palace-immersive-room-icon" aria-hidden="true">
                      {renderPalaceRoomIcon(rs.theme, 13)}
                    </span>
                    <span>{rs.name}</span>
                  </button>
                )
              })}
            </div>

            <div className="palace-immersive-actions">
              <button
                type="button"
                className={`palace-immersive-btn ${!immersiveEditMode ? 'active' : ''}`}
                onClick={() => setImmersiveEditMode((v) => !v)}
                title={
                  immersiveEditMode
                    ? '当前：布置模式（点空地可放家具）'
                    : '当前：漫游模式（拖空白处环顾书房，防误放家具）'
                }
              >
                {immersiveEditMode ? <Wrench size={13} /> : <Eye size={13} />}
                {immersiveEditMode ? '布置模式' : '沉浸漫游'}
              </button>
              <button
                type="button"
                className={`palace-immersive-btn ${tourActive ? 'active' : ''}`}
                onClick={() => (tourActive ? setTourActive(false) : void handleStartTour())}
              >
                <Compass size={13} /> {tourActive ? '退出漫步' : '全宫殿漫步'}
              </button>
              <button
                type="button"
                className={`palace-immersive-btn ${showCompanion ? 'active' : ''}`}
                onClick={() => setShowCompanion((v) => !v)}
              >
                <UserRound size={13} /> 学伴
              </button>
              <button
                type="button"
                className="palace-immersive-btn"
                onClick={() => {
                  setImmersiveRoom(false)
                  setImmersiveEditMode(false)
                }}
              >
                <Minimize2 size={13} /> 退出沉浸
              </button>
            </div>
          </div>

          {/* 沉浸态开启「布置模式」时的轻量化家具选品条 */}
          {immersiveEditMode && (
            <div className="palace-immersive-dock">
              {(Object.keys(ITEM_META) as PalaceItemType[]).map((t) => {
                const Icon = ITEM_META[t].icon
                return (
                  <button
                    key={t}
                    type="button"
                    className={`palace-immersive-btn ${newType === t ? 'active' : ''}`}
                    onClick={() => setNewType(t)}
                  >
                    <Icon size={12} /> {ITEM_META[t].label}
                  </button>
                )
              })}
            </div>
          )}

          <PalaceIsoStage
            theme={room?.theme}
            gridW={gridW}
            gridH={gridH}
            items={items}
            selectedId={selectedId}
            tourFocusId={currentTourItem?.id ?? null}
            movingMode={movingMode}
            browseOnly={!immersiveEditMode}
            immersive
            focusTarget={cameraFocus}
            placingLabel={placingLabel}
            companion={companionStandee}
            showCompanion={showCompanion}
            onToggleImmersive={() => {
              setImmersiveRoom(false)
              setImmersiveEditMode(false)
            }}
            onSelectItem={(it) => {
              setSelectedId(it ? it.id : null)
              setMovingMode(false)
            }}
            onPlaceAtTile={(gx, gy) => void handlePlaceAtTile(gx, gy)}
            onMoveItem={(item, gx, gy) => void handleMoveItem(item, gx, gy)}
            onDragBlocked={(occupant, gx, gy) => {
              const label = occupant.name || ITEM_META[occupant.item_type]?.label || '家具'
              const extra = occupant.item_type === 'frame' ? '（墙上挂画占用了这个墙脚格）' : ''
              onToast(`(${gx}, ${gy}) 已被「${label}」占用${extra}`, 'info')
            }}
            onDoubleClickItem={handleDoubleClickItem}
          />

          {/* 沉浸态下选中家具的迷你浮卡 */}
          {selectedItem && !tourActive && (
            <div className="palace-immersive-selected-bar">
              <span style={{ fontWeight: 700, fontSize: 13 }}>
                {selectedItem.name || ITEM_META[selectedItem.item_type]?.label}
              </span>
              {selectedIsLamp && (
                <button
                  type="button"
                  className="palace-immersive-btn active"
                  onClick={() => void handleToggleLamp(selectedItem)}
                >
                  {selectedLampLit ? <Lightbulb size={13} /> : <LightbulbOff size={13} />}
                  {selectedLampLit ? '关灯' : '开灯'}
                </button>
              )}
              {(() => {
                const targetPack = nextSkinPack(selectedSkinPack)
                const targetMeta = PALACE_SKIN_PACKS.find((p) => p.id === targetPack)
                return (
                  <button
                    type="button"
                    className="palace-immersive-btn"
                    onClick={() => void handleSwitchItemSkin(selectedItem, targetPack)}
                    title="轮换典雅原木 / 茶杯绘本 / 手作黏土皮肤"
                  >
                    <Palette size={13} /> 切{targetMeta?.shortLabel || '皮肤'}皮肤
                  </button>
                )
              })()}
              <button
                type="button"
                className="palace-immersive-btn active"
                onClick={() => setCabinetItemId(selectedItem.id)}
              >
                <BookOpen size={13} /> 打开书柜 ({selectedItem.books?.length || 0})
              </button>
              <button
                type="button"
                className="palace-immersive-btn"
                onClick={() => focusCameraOnItem(selectedItem, 2.0)}
              >
                <Crosshair size={13} /> 拉近看
              </button>
            </div>
          )}

          {/* 沉浸态下的全宫殿漫步复习浮卡 */}
          {tourActive && currentTourItem && (
            <div className="palace-immersive-selected-bar">
              <span style={{ fontWeight: 700, fontSize: 13 }}>
                【{currentRoomName}】第 {(tourIndex % tourStops.length) + 1}/{tourStops.length} 站 ·{' '}
                {currentTourItem.name || ITEM_META[currentTourItem.item_type].label}
              </span>
              <button type="button" className="palace-immersive-btn" onClick={() => void handleStepTour(-1)}>
                <ChevronLeft size={13} /> 上一站
              </button>
              <button
                type="button"
                className="palace-immersive-btn active"
                onClick={() => setCabinetItemId(currentTourItem.id)}
              >
                <BookOpen size={13} /> 开柜翻书核对
              </button>
              <button type="button" className="palace-immersive-btn" onClick={() => void handleStepTour(1)}>
                下一站 <ChevronRight size={13} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* 拉近书架实体放书 / 翻书阅读器弹窗 */}
      <AnimatePresence>
        {cabinetItem && (
          <PalaceCabinetModal
            key={cabinetItem.id}
            item={cabinetItem}
            notes={notes}
            files={files}
            wrongs={wrongs}
            onClose={() => setCabinetItemId(null)}
            onAddBook={handleAddBookToCabinet}
            onRemoveBook={handleRemoveBookFromCabinet}
            onReviewBook={handleReviewBookInCabinet}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
