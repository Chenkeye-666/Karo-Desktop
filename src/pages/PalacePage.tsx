import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Award,
  BookOpen,
  Box,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crosshair,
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
  Move,
  Palette,
  RotateCcw,
  Sparkles,
  Trash2,
  UserRound,
  Wrench,
} from 'lucide-react'
import { api } from '../api/client'
import { PalaceCabinetModal } from '../components/PalaceCabinetModal'
import {
  type PalaceCameraFocusTarget,
  type PalaceCompanionStandee,
  PalaceIsoStage,
} from '../components/PalaceIsoStage'
import { loadCustomOcs, resolveCompanion } from '../constants/companions'
import type {
  BrainFile,
  BrainNote,
  PalaceItem,
  PalaceItemType,
  PalaceLinkType,
  PalaceReviewResult,
  PalaceRewardItem,
  PalaceRoom,
  PalaceRoomTheme,
  PalaceShelfBook,
  WrongQuestion,
} from '../types/api'
import {
  PALACE_THEMES,
  detectWallPlacement,
  isoToScreen,
  resolvePalaceTheme,
  sortPalaceItemsByDepth,
} from '../utils/palaceIso'

interface PalacePageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  onImmersiveSurfaceChange?: (surface: 'none' | 'dark' | 'light') => void
}

const ITEM_META: Record<PalaceItemType, { label: string; icon: typeof BookOpen; hint: string }> = {
  bookshelf: { label: '书架', icon: BookOpen, hint: '最多放入 12 本笔记/资料/错题，每本书会在 3D 柜格里长出真书脊' },
  lamp: { label: '落地灯', icon: Lamp, hint: '稳稳立在地板上，可随时开关灯照亮周围地板' },
  desk: { label: '书桌', icon: LampDesk, hint: '放一本常用讲义或手账，靠墙自动对齐朝向' },
  box: { label: '记忆箱', icon: Box, hint: '放入错题或资料后箱盖会微启并透出书卷' },
  frame: { label: '挂画', icon: Frame, hint: '靠后墙自动 30° 挂在墙上，放中庭则自动变成画架' },
  plant: { label: '绿植', icon: Flower2, hint: '给书房添一点柔和生机，也可挂载学习锚点' },
}

const THEME_LIST: PalaceRoomTheme[] = ['library', 'warm_study', 'snow_cabin', 'cuphead_parlor']

const WALL_LABEL: Record<'left-wall' | 'right-wall' | 'floor', string> = {
  'left-wall': '贴左墙摆放',
  'right-wall': '贴右墙摆放',
  floor: '书房中庭',
}

export function PalacePage({ onToast, onImmersiveSurfaceChange }: PalacePageProps) {
  const [room, setRoom] = useState<PalaceRoom | null>(null)
  const [items, setItems] = useState<PalaceItem[]>([])
  const [rewards, setRewards] = useState<PalaceRewardItem[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [cabinetItemId, setCabinetItemId] = useState<number | null>(null)

  const [immersiveRoom, setImmersiveRoom] = useState(false)
  const [immersiveEditMode, setImmersiveEditMode] = useState(false)
  const [cameraFocus, setCameraFocus] = useState<PalaceCameraFocusTarget | null>(null)

  const [movingMode, setMovingMode] = useState(false)
  const [newType, setNewType] = useState<PalaceItemType>('bookshelf')
  const [newName, setNewName] = useState('')
  const [renameDraft, setRenameDraft] = useState('')

  const [pendingReward, setPendingReward] = useState<PalaceRewardItem | null>(null)
  const [showRewards, setShowRewards] = useState(false)
  const [showInventory, setShowInventory] = useState(false)
  const [showCompanion, setShowCompanion] = useState(true)
  const [companionStandee, setCompanionStandee] = useState<PalaceCompanionStandee | null>(null)

  // 宫殿漫步复习（Method of Loci）
  const [tourActive, setTourActive] = useState(false)
  const [tourIndex, setTourIndex] = useState(0)

  const [files, setFiles] = useState<BrainFile[]>([])
  const [notes, setNotes] = useState<BrainNote[]>([])
  const [wrongs, setWrongs] = useState<WrongQuestion[]>([])

  const loadAll = useCallback(async () => {
    try {
      const [roomRes, rewardRes, fileRes, noteRes, wrongRes, twinRes] = await Promise.all([
        api.getPalaceRoom(),
        api.getPalaceRewards().catch(() => ({ items: [] as PalaceRewardItem[] })),
        api.listBrainFiles({ page: 1, page_size: 50 }).catch(() => ({ items: [] as BrainFile[] })),
        api.listBrainNotes({ page: 1, page_size: 50 }).catch(() => ({ items: [] as BrainNote[] })),
        api.listWrongs().catch(() => ({ items: [] as WrongQuestion[] })),
        api.getTwinProfile().catch(() => null),
      ])
      setRoom(roomRes.room)
      setItems(roomRes.items || [])
      setRewards(rewardRes.items || [])
      setFiles((fileRes.items || []).filter((f) => f.parse_status === 'ok'))
      setNotes(noteRes.items || [])
      setWrongs(wrongRes.items || [])

      if (twinRes?.avatar_id) {
        const comp = resolveCompanion(twinRes.avatar_id, loadCustomOcs())
        setCompanionStandee({
          name: comp.name,
          portrait: comp.img,
          greeting: '今天也来翻几页书吧',
        })
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载记忆宫殿失败', 'error')
    }
  }, [onToast])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) || null,
    [items, selectedId]
  )

  const cabinetItem = useMemo(
    () => items.find((i) => i.id === cabinetItemId) || null,
    [items, cabinetItemId]
  )

  const totalBooksCount = useMemo(
    () => items.reduce((sum, it) => sum + (it.books?.length || 0), 0),
    [items]
  )

  // 宫殿漫步路线：按空间深度遍历所有存有真书或关联知识的家具
  const tourStops = useMemo(
    () =>
      sortPalaceItemsByDepth(items).filter(
        (it) => (it.books && it.books.length > 0) || it.link_type !== 'none'
      ),
    [items]
  )

  const currentTourItem = tourActive && tourStops.length > 0 ? tourStops[tourIndex % tourStops.length] : null

  useEffect(() => {
    setRenameDraft(selectedItem?.name || '')
    setMovingMode(false)
  }, [selectedItem?.id, selectedItem?.name])

  const activeTheme = resolvePalaceTheme(room?.theme)
  const gridW = room?.grid_w || 10
  const gridH = room?.grid_h || 10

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

  async function handleSwitchTheme(theme: PalaceRoomTheme) {
    if (room?.theme === theme) return
    try {
      const updated = await api.updatePalaceTheme(theme)
      setRoom(updated)
      onToast(`已切换书房场景：${PALACE_THEMES[theme].label}`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '切换场景失败', 'error')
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
          skin_id: pendingReward.skin_id,
        })
        setItems((prev) => [...prev, created])
        setSelectedId(created.id)
        setPendingReward(null)
        const r = await api.getPalaceRewards().catch(() => null)
        if (r) setRewards(r.items)
        onToast(`已把「${pendingReward.name}」摆进书房`, 'success')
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
        skin_id: newType === 'lamp' ? 'lit' : undefined,
      })
      setItems((prev) => [...prev, created])
      setSelectedId(created.id)
      setNewName('')
      onToast(`已摆放${ITEM_META[created.item_type].label}`, 'success')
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

  async function handleToggleLamp(item: PalaceItem) {
    const nextSkin = item.skin_id === 'off' ? 'lit' : 'off'
    try {
      const updated = await api.updatePalaceItem(item.id, { skin_id: nextSkin })
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
      onToast(nextSkin === 'lit' ? '落地灯已点亮，暖光照亮了地板' : '落地灯已轻按熄灭', 'info')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '切换灯光失败', 'error')
    }
  }

  function handleDoubleClickItem(item: PalaceItem) {
    setSelectedId(item.id)
    if (item.item_type === 'lamp' && !item.skin_id?.startsWith('reward_')) {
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
      setItems((prev) => prev.filter((it) => it.id !== target.id))
      if (cabinetItemId === target.id) setCabinetItemId(null)
      if (selectedId === target.id) setSelectedId(null)
      const r = await api.getPalaceRewards().catch(() => null)
      if (r) setRewards(r.items)
      onToast('已移出书房（原笔记与资料不受影响）', 'success')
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
      setItems((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)))
      onToast(`已将《${res.book.title || '藏书'}》放进书柜`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '放书失败', 'error')
    }
  }

  async function handleRemoveBookFromCabinet(bookId: number) {
    if (!cabinetItem) return
    try {
      const res = await api.removePalaceShelfBook(cabinetItem.id, bookId)
      setItems((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)))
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
      return res
    } catch (err) {
      onToast(err instanceof Error ? err.message : '翻开书本失败', 'error')
      return null
    }
  }

  function handleStartTour() {
    if (tourStops.length === 0) {
      onToast('先往任意书架或记忆箱里放几本书，就能开启宫殿漫步复习啦', 'info')
      return
    }
    setTourActive(true)
    setTourIndex(0)
    setSelectedId(tourStops[0].id)
    setShowRewards(false)
    focusCameraOnItem(tourStops[0], 1.78)
  }

  function handleStepTour(delta: number) {
    if (tourStops.length === 0) return
    const nextIdx = (tourIndex + delta + tourStops.length) % tourStops.length
    setTourIndex(nextIdx)
    setSelectedId(tourStops[nextIdx].id)
    focusCameraOnItem(tourStops[nextIdx], 1.78)
  }

  const SelectedIcon = selectedItem ? ITEM_META[selectedItem.item_type]?.icon || Box : Box
  const selectedIsLamp = Boolean(
    selectedItem && selectedItem.item_type === 'lamp' && !selectedItem.skin_id?.startsWith('reward_')
  )
  const selectedLampLit = selectedIsLamp && selectedItem?.skin_id !== 'off'
  const placingLabel = pendingReward ? pendingReward.name : ITEM_META[newType].label

  return (
    <div className="page-full">
      <div className="page-header" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 className="page-title">记忆宫殿 · {activeTheme.label}</h1>
          <p className="page-desc">
            已布置 {items.length} / 20 件立体家具 · 柜内藏书 {totalBooksCount} 本 · {activeTheme.desc}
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
                handleStartTour()
              }
            }}
          >
            <Compass size={13} /> {tourActive ? '退出漫步' : '宫殿漫步复习'}
          </button>
          <button
            className={`btn btn-sm ${showInventory ? 'btn-gold' : ''}`}
            onClick={() => setShowInventory((v) => !v)}
          >
            <List size={13} /> 物品清单 ({items.length}/20)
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

      {/* 场景主题切换条（带专属配色缩略色卡） */}
      <div className="palace-theme-bar">
        <span className="muted row" style={{ fontSize: 12, gap: 5, flexShrink: 0 }}>
          <Palette size={13} /> 书房主题
        </span>
        <div className="palace-theme-pills">
          {THEME_LIST.map((t) => {
            const meta = PALACE_THEMES[t]
            const active = activeTheme.id === t
            return (
              <button
                key={t}
                className={`palace-theme-pill ${active ? 'active' : ''}`}
                title={meta.desc}
                onClick={() => void handleSwitchTheme(t)}
              >
                <span
                  className="palace-theme-swatch"
                  style={{
                    background: `linear-gradient(135deg, ${meta.swatch[0]} 0%, ${meta.swatch[1]} 62%, ${meta.swatch[2]} 100%)`,
                  }}
                />
                <span className="palace-theme-pill-label">{meta.label}</span>
              </button>
            )
          })}
        </div>
      </div>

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
            <input
              className="input"
              style={{ width: 178, padding: '6px 10px', fontSize: 12.5 }}
              maxLength={64}
              placeholder="摆放前命名（选填）"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          </div>

          {pendingReward && (
            <div className="badge badge-gold between" style={{ padding: '7px 12px', borderRadius: 10 }}>
              <span className="row" style={{ gap: 6 }}>
                <Award size={14} /> 正在摆放成就摆件「{pendingReward.name}」：点击地板上任意空位即可放下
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
        </div>

        {/* 右侧：漫步导览 / 成就摆件 / 家具检视器 */}
        <div className="col" style={{ minHeight: 0, overflowY: 'auto', gap: 14 }}>
          {tourActive && currentTourItem && (
            <div className="card col" style={{ gap: 10, borderColor: 'var(--accent)' }}>
              <div className="between">
                <span className="row" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
                  <Compass size={15} color="var(--accent)" /> 宫殿漫步复习
                </span>
                <span className="badge badge-gold">
                  第 {(tourIndex % tourStops.length) + 1} / {tourStops.length} 站
                </span>
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                当前停靠在「{currentTourItem.name || ITEM_META[currentTourItem.item_type].label}」（共{' '}
                {currentTourItem.books?.length || (currentTourItem.link_type !== 'none' ? 1 : 0)} 本知识），先闭眼回忆里面存了什么，再开柜核对！
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn btn-sm" onClick={() => handleStepTour(-1)}>
                  <ChevronLeft size={14} /> 上一站
                </button>
                <button
                  className="btn btn-gold btn-sm"
                  style={{ flex: 1 }}
                  onClick={() => setCabinetItemId(currentTourItem.id)}
                >
                  <BookOpen size={13} /> 开柜翻书核对
                </button>
                <button className="btn btn-sm" onClick={() => handleStepTour(1)}>
                  下一站 <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}

          {showRewards && (
            <div className="card col" style={{ gap: 10 }}>
              <div className="between">
                <span className="row" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
                  <Award size={15} color="var(--accent)" /> 学习成就纪念摆件
                </span>
                <button className="btn btn-sm" onClick={() => setShowRewards(false)}>
                  收起
                </button>
              </div>
              <div className="col" style={{ gap: 8 }}>
                {rewards.map((rw) => (
                  <div key={rw.skin_id} className="palace-reward-card">
                    <div className="between" style={{ gap: 8 }}>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                        {rw.unlocked ? '✨ ' : '🔒 '}
                        {rw.name}
                      </div>
                      {rw.placed ? (
                        <span className="badge badge-gold">已摆入书房</span>
                      ) : rw.unlocked ? (
                        <button
                          className="btn btn-gold btn-sm"
                          style={{ padding: '4px 10px', fontSize: 11.5 }}
                          onClick={() => {
                            setPendingReward(rw)
                            onToast(`请点击地板空位摆放「${rw.name}」`, 'info')
                          }}
                        >
                          摆进书房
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
                    <div style={{ fontSize: 11.5, color: 'var(--accent)' }}>{rw.progress_text}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {showInventory && (
            <div className="card col" style={{ gap: 8 }}>
              <div className="between">
                <span className="row" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
                  <List size={15} color="var(--accent)" /> 房间全部家具 ({items.length}/20)
                </span>
                <button className="btn btn-sm" onClick={() => setShowInventory(false)}>
                  收起
                </button>
              </div>
              {items.length === 0 ? (
                <div className="muted" style={{ fontSize: 12 }}>
                  房间里还没有家具，点击地板任意位置即可摆放。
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
                          <div style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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
                          title={it.is_reward ? '纪念奖励不可删除' : '移出书房'}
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
            </div>
          )}

          {!selectedItem ? (
            <div className="card empty-state" style={{ flex: 1 }}>
              <Sparkles size={26} color="var(--accent)" />
              <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, color: 'var(--text-primary)' }}>
                打造你的 2.5D 立体书房
              </div>
              <div className="muted" style={{ maxWidth: 270, lineHeight: 1.65 }}>
                点地板空位放置书架、落地灯或挂画；按住家具可直接拖拽挪位；双击书架把真实笔记与错题放进书格！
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
                    title={selectedItem.is_reward ? '纪念奖励不可删除' : '移出书房'}
                    onClick={() => void handleDelete()}
                  >
                    <Trash2 size={13} />
                  </button>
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
                    还没有放入书籍。点击上方「打开书架」把你的笔记、讲义或错题放进这件家具，书架格子里会实时长出彩色书脊！
                  </div>
                )}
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

      {/* 全屏「沉浸入室」书房视图：铺满窗口、滚轮拉近、自由漫游、双击开书柜/开关灯 */}
      {immersiveRoom && (
        <div
          className={`palace-immersive-shell ${activeTheme.isLightBackdrop ? 'is-light' : ''}`}
          style={{
            background: `radial-gradient(circle at 50% 24%, ${activeTheme.backdropTop} 0%, ${activeTheme.backdropBottom} 100%)`,
          }}
        >
          {/* 顶部沉浸浮动栏（右侧自动预留系统窗口控制按钮空间） */}
          <div className="palace-immersive-topbar">
            <div className="palace-immersive-pill">
              <span className="palace-immersive-title">{activeTheme.label}</span>
              <div className="palace-immersive-swatches">
                {THEME_LIST.map((t) => {
                  const meta = PALACE_THEMES[t]
                  return (
                    <button
                      key={t}
                      type="button"
                      title={meta.label}
                      className={`palace-immersive-swatch-btn ${activeTheme.id === t ? 'active' : ''}`}
                      style={{
                        background: `linear-gradient(135deg, ${meta.swatch[0]} 0%, ${meta.swatch[1]} 62%, ${meta.swatch[2]} 100%)`,
                      }}
                      onClick={() => void handleSwitchTheme(t)}
                    />
                  )
                })}
              </div>
            </div>

            <div className="palace-immersive-actions">
              <button
                type="button"
                className={`palace-immersive-btn ${!immersiveEditMode ? 'active' : ''}`}
                onClick={() => setImmersiveEditMode((v) => !v)}
                title={immersiveEditMode ? '当前：布置模式（点空地可放家具）' : '当前：漫游模式（拖空白处环顾书房，防误放家具）'}
              >
                {immersiveEditMode ? <Wrench size={13} /> : <Eye size={13} />}
                {immersiveEditMode ? '布置模式' : '沉浸漫游'}
              </button>
              <button
                type="button"
                className={`palace-immersive-btn ${tourActive ? 'active' : ''}`}
                onClick={() => (tourActive ? setTourActive(false) : handleStartTour())}
              >
                <Compass size={13} /> {tourActive ? '退出漫步' : '漫步复习'}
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

          {/* 沉浸态下选中家具的迷你浮卡（开关台灯 / 开柜翻书 / 拉近看它） */}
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

          {/* 沉浸态下的漫步复习浮卡 */}
          {tourActive && currentTourItem && (
            <div className="palace-immersive-selected-bar">
              <span style={{ fontWeight: 700, fontSize: 13 }}>
                漫步第 {(tourIndex % tourStops.length) + 1}/{tourStops.length} 站 ·{' '}
                {currentTourItem.name || ITEM_META[currentTourItem.item_type].label}
              </span>
              <button type="button" className="palace-immersive-btn" onClick={() => handleStepTour(-1)}>
                <ChevronLeft size={13} /> 上一站
              </button>
              <button
                type="button"
                className="palace-immersive-btn active"
                onClick={() => setCabinetItemId(currentTourItem.id)}
              >
                <BookOpen size={13} /> 开柜翻书核对
              </button>
              <button type="button" className="palace-immersive-btn" onClick={() => handleStepTour(1)}>
                下一站 <ChevronRight size={13} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* 拉近书架实体放书 / 翻书阅读器弹窗 */}
      {cabinetItem && (
        <PalaceCabinetModal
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
    </div>
  )
}
