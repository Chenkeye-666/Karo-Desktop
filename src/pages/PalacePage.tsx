import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  Box,
  Flower2,
  Frame,
  Lamp,
  LampDesk,
  Link2,
  Move,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react'
import palaceLibraryImg from '../assets/palace-library.jpg'
import { api } from '../api/client'
import { MarkdownView } from '../components/MarkdownView'
import type {
  BrainFile,
  BrainNote,
  PalaceItem,
  PalaceItemType,
  PalaceReviewResult,
  PalaceRoom,
  WrongQuestion,
} from '../types/api'

interface PalacePageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
}

const ITEM_META: Record<PalaceItemType, { label: string; icon: typeof BookOpen }> = {
  bookshelf: { label: '书架', icon: BookOpen },
  desk: { label: '书桌', icon: LampDesk },
  box: { label: '记忆箱', icon: Box },
  frame: { label: '挂画', icon: Frame },
  plant: { label: '绿植', icon: Flower2 },
  lamp: { label: '台灯', icon: Lamp },
}

export function PalacePage({ onToast }: PalacePageProps) {
  const [room, setRoom] = useState<PalaceRoom | null>(null)
  const [items, setItems] = useState<PalaceItem[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [movingMode, setMovingMode] = useState(false)

  const [newType, setNewType] = useState<PalaceItemType>('bookshelf')
  const [newName, setNewName] = useState('')
  const [renameDraft, setRenameDraft] = useState('')

  const [files, setFiles] = useState<BrainFile[]>([])
  const [notes, setNotes] = useState<BrainNote[]>([])
  const [wrongs, setWrongs] = useState<WrongQuestion[]>([])
  const [linkType, setLinkType] = useState<'file' | 'note' | 'wrong'>('note')
  const [linkId, setLinkId] = useState<number | ''>('')

  const [reviewResult, setReviewResult] = useState<PalaceReviewResult | null>(null)

  const loadAll = useCallback(async () => {
    try {
      const [roomRes, fileRes, noteRes, wrongRes] = await Promise.all([
        api.getPalaceRoom(),
        api.listBrainFiles({ page: 1, page_size: 50 }),
        api.listBrainNotes({ page: 1, page_size: 50 }),
        api.listWrongs(),
      ])
      setRoom(roomRes.room)
      setItems(roomRes.items || [])
      setFiles((fileRes.items || []).filter((f) => f.parse_status === 'ok'))
      setNotes(noteRes.items || [])
      setWrongs(wrongRes.items || [])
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

  useEffect(() => {
    setRenameDraft(selectedItem?.name || '')
    setMovingMode(false)
  }, [selectedItem?.id, selectedItem?.name])

  const slotMap = useMemo(() => {
    const map = new Map<string, PalaceItem>()
    for (const item of items) {
      map.set(`${item.grid_x},${item.grid_y}`, item)
    }
    return map
  }, [items])

  async function handleCellClick(x: number, y: number) {
    const existing = slotMap.get(`${x},${y}`)
    if (existing) {
      setSelectedId(existing.id)
      setMovingMode(false)
      return
    }
    if (movingMode && selectedItem) {
      try {
        const updated = await api.updatePalaceItem(selectedItem.id, { grid_x: x, grid_y: y })
        setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
        setMovingMode(false)
        onToast('已移动位置', 'success')
      } catch (err) {
        onToast(err instanceof Error ? err.message : '移动失败', 'error')
      }
      return
    }
    try {
      const created = await api.createPalaceItem({
        item_type: newType,
        grid_x: x,
        grid_y: y,
        name: newName.trim() || undefined,
      })
      setItems((prev) => [...prev, created])
      setSelectedId(created.id)
      setNewName('')
      onToast(`已放置${ITEM_META[created.item_type].label}`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '摆放失败', 'error')
    }
  }

  async function handleRename() {
    if (!selectedItem || !renameDraft.trim()) return
    try {
      const updated = await api.updatePalaceItem(selectedItem.id, { name: renameDraft.trim() })
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
      onToast('锚点名称已更新', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '重命名失败', 'error')
    }
  }

  async function handleDelete() {
    if (!selectedItem) return
    try {
      await api.deletePalaceItem(selectedItem.id)
      setItems((prev) => prev.filter((it) => it.id !== selectedItem.id))
      setSelectedId(null)
      onToast('已移出宫殿', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  async function handleLink() {
    if (!selectedItem || !linkId) return
    try {
      const updated = await api.linkPalaceItem(selectedItem.id, linkType, Number(linkId))
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
      onToast('已关联学习内容', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '绑定失败', 'error')
    }
  }

  async function handleReview() {
    if (!selectedItem) return
    try {
      const res = await api.reviewPalaceItem(selectedItem.id)
      setReviewResult(res)
      setItems((prev) =>
        prev.map((it) =>
          it.id === selectedItem.id
            ? { ...it, review_count: res.review_count, last_review_at: res.last_review_at }
            : it
        )
      )
      onToast(`空间复习完成 · 累计第 ${res.review_count} 次`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '复习失败', 'error')
    }
  }

  const linkCandidates =
    linkType === 'note'
      ? notes.map((n) => ({ id: n.id, label: `[笔记] ${n.title}` }))
      : linkType === 'file'
        ? files.map((f) => ({ id: f.id, label: `[资料] ${f.title}` }))
        : wrongs.map((w) => ({ id: w.id, label: `[错题] ${w.question_text.slice(0, 36)}` }))

  const gridW = room?.grid_w || 10
  const gridH = room?.grid_h || 10
  const SelectedIcon = selectedItem ? ITEM_META[selectedItem.item_type]?.icon || Box : Box

  return (
    <div className="page-full">
      <div className="page-header">
        <div>
          <h1 className="page-title">记忆宫殿 · 星夜藏书室</h1>
          <p className="page-desc">
            已布置 {items.length} / 20 个记忆位置，把重要知识放进你的书房
          </p>
        </div>
        <button className="btn btn-sm" onClick={() => void loadAll()}>
          <RotateCcw size={13} /> 刷新
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(520px, 680px) 1fr', gap: 20, flex: 1, minHeight: 0 }}>
        {/* 左侧：实景插画空间舞台 */}
        <div className="card col" data-tour="palace-stage" style={{ alignItems: 'center', overflowY: 'auto', padding: 18 }}>
          <div className="col" style={{ width: '100%', gap: 8 }}>
            <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div className="chips">
                {(Object.keys(ITEM_META) as PalaceItemType[]).map((t) => {
                  const Icon = ITEM_META[t].icon
                  return (
                    <button
                      key={t}
                      className={`chip ${newType === t ? 'selected' : ''}`}
                      onClick={() => setNewType(t)}
                    >
                      <Icon size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
                      {ITEM_META[t].label}
                    </button>
                  )
                })}
              </div>
              <input
                className="input"
                style={{ width: 200, padding: '6px 10px', fontSize: 12.5 }}
                maxLength={64}
                placeholder="摆放前命名（选填）"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>

            {movingMode && selectedItem && (
              <div className="badge badge-gold" style={{ justifyContent: 'center', padding: '7px 12px', borderRadius: 10 }}>
                <Move size={13} /> 移动模式：点击房间中任意空位将「{selectedItem.name || ITEM_META[selectedItem.item_type].label}」移过去
              </div>
            )}
          </div>

          <div className="palace-stage">
            <img className="palace-bg" src={palaceLibraryImg} alt="星夜记忆宫殿" />
            <div className="palace-vignette" />
            <div className="palace-grid-overlay">
              {Array.from({ length: gridH }).map((_, y) =>
                Array.from({ length: gridW }).map((__, x) => {
                  const it = slotMap.get(`${x},${y}`)
                  const isSelected = it && it.id === selectedId
                  const Icon = it ? ITEM_META[it.item_type]?.icon || Box : Plus
                  return (
                    <button
                      key={`${x}-${y}`}
                      className={`palace-slot ${it ? 'occupied' : ''} ${isSelected ? 'selected' : ''}`}
                      title={
                        it
                          ? `${it.name || ITEM_META[it.item_type].label} (${x},${y}) · 复习 ${it.review_count} 次`
                          : `空位 (${x},${y}) 点击摆放${ITEM_META[newType].label}`
                      }
                      onClick={() => void handleCellClick(x, y)}
                    >
                      {it ? (
                        <>
                          <Icon size={15} color={it.link_type !== 'none' ? '#e6b873' : '#d8dfec'} />
                          <span className="palace-slot-label">{it.name || ITEM_META[it.item_type].label}</span>
                          {it.link_type !== 'none' && (
                            <span
                              style={{
                                position: 'absolute',
                                top: 3,
                                right: 3,
                                width: 6,
                                height: 6,
                                borderRadius: 99,
                                background: '#e6b873',
                                boxShadow: '0 0 6px #e6b873',
                              }}
                            />
                          )}
                        </>
                      ) : (
                        <Plus size={11} color="#fff" opacity={0.14} />
                      )}
                    </button>
                  )
                })
              )}
            </div>
          </div>

          <div className="between" style={{ width: '100%', fontSize: 12, color: 'var(--text-muted)' }}>
            <span>点击空位即刻放置物品 · 点击物品检视或复习</span>
            <span className="row" style={{ gap: 6 }}>
              <span style={{ width: 7, height: 7, borderRadius: 99, background: '#e6b873', display: 'inline-block' }} />
              亮金点表示已绑定知识资源
            </span>
          </div>
        </div>

        {/* 右侧：锚点检视器 + 空间复习卡 */}
        <div className="col" style={{ minHeight: 0, overflowY: 'auto', gap: 14 }}>
          {!selectedItem ? (
            <div className="card empty-state" style={{ flex: 1 }}>
              <Sparkles size={26} color="var(--accent)" />
              <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, color: 'var(--text-primary)' }}>
                选择书房中的任意记忆锚点
              </div>
              <div className="muted" style={{ maxWidth: 280 }}>
                点击已有物品可关联笔记/讲义/错题并发起空间复习；点击任意空位可布置新物品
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
                    <div className="muted">
                      累计复习 {selectedItem.review_count} 次
                    </div>
                  </div>
                </div>
                <div className="row">
                  <button
                    className={`btn btn-sm ${movingMode ? 'btn-gold' : ''}`}
                    onClick={() => setMovingMode((v) => !v)}
                  >
                    <Move size={13} /> {movingMode ? '取消移动' : '移动'}
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    disabled={selectedItem.is_reward}
                    title={selectedItem.is_reward ? '奖励物品不可删除' : '删除物品'}
                    onClick={() => void handleDelete()}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div className="row">
                <input
                  className="input"
                  placeholder="修改锚点名称"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                />
                <button className="btn btn-sm" onClick={() => void handleRename()}>
                  重命名
                </button>
              </div>

              <div className="card-subtle col" style={{ gap: 10 }}>
                <div className="between">
                  <span className="row" style={{ fontWeight: 600, fontSize: 13 }}>
                    <Link2 size={14} color="var(--accent)" /> 绑定知识锚点
                  </span>
                  <span className="badge badge-gold">
                    {selectedItem.link_type === 'none'
                      ? '未关联'
                      : selectedItem.link_type === 'note'
                        ? '已关联笔记'
                        : selectedItem.link_type === 'file'
                          ? '已关联资料'
                          : '已关联错题'}
                  </span>
                </div>
                <div className="row">
                  <select
                    className="select"
                    style={{ width: 96 }}
                    value={linkType}
                    onChange={(e) => {
                      setLinkType(e.target.value as 'file' | 'note' | 'wrong')
                      setLinkId('')
                    }}
                  >
                    <option value="note">笔记</option>
                    <option value="file">资料</option>
                    <option value="wrong">错题</option>
                  </select>
                  <select
                    className="select"
                    value={linkId}
                    onChange={(e) => setLinkId(e.target.value ? Number(e.target.value) : '')}
                  >
                    <option value="">选择学习内容…</option>
                    {linkCandidates.map((c) => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </select>
                  <button className="btn btn-primary btn-sm" disabled={!linkId} onClick={() => void handleLink()}>
                    绑定
                  </button>
                </div>
              </div>

              <button
                className="btn btn-gold"
                disabled={selectedItem.link_type === 'none'}
                onClick={() => void handleReview()}
                style={{ padding: '11px 16px' }}
              >
                <BookOpen size={15} /> 调取记忆并打卡复习
              </button>
            </div>
          )}

          {reviewResult && (
            <div className="card col" style={{ borderColor: 'var(--border-strong)' }}>
              <div className="between">
                <strong style={{ fontFamily: 'var(--font-serif)', fontSize: 16 }}>
                  {reviewResult.title}
                </strong>
                <span className="badge badge-success">第 {reviewResult.review_count} 次回忆</span>
              </div>
              <div
                className="card-subtle"
                style={{ maxHeight: 300, overflowY: 'auto' }}
              >
                <MarkdownView content={reviewResult.content} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
