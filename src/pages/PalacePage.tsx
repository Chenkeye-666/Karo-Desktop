import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  Box,
  Flower2,
  Frame,
  Lamp,
  Landmark,
  Link2,
  Move,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react'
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

const ITEM_META: Record<PalaceItemType, { label: string; emoji: string }> = {
  bookshelf: { label: '书架', emoji: '📚' },
  desk: { label: '书桌', emoji: '🪑' },
  box: { label: '记忆箱', emoji: '📦' },
  frame: { label: '画框', emoji: '🖼️' },
  plant: { label: '绿植', emoji: '🪴' },
  lamp: { label: '台灯', emoji: '💡' },
}

export function PalacePage({ onToast }: PalacePageProps) {
  const [room, setRoom] = useState<PalaceRoom | null>(null)
  const [items, setItems] = useState<PalaceItem[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [movingMode, setMovingMode] = useState(false)

  // 新增物品表单
  const [newType, setNewType] = useState<PalaceItemType>('bookshelf')
  const [newName, setNewName] = useState('')
  const [renameDraft, setRenameDraft] = useState('')

  // 关联资源候选
  const [files, setFiles] = useState<BrainFile[]>([])
  const [notes, setNotes] = useState<BrainNote[]>([])
  const [wrongs, setWrongs] = useState<WrongQuestion[]>([])
  const [linkType, setLinkType] = useState<'file' | 'note' | 'wrong'>('note')
  const [linkId, setLinkId] = useState<number | ''>('')

  // 复习抽屉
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
        onToast(`已移动到 (${x}, ${y})`, 'success')
      } catch (err) {
        onToast(err instanceof Error ? err.message : '移动失败', 'error')
      }
      return
    }
    // 点击空位快速摆放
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
      onToast(`已在 (${created.grid_x}, ${created.grid_y}) 摆放${ITEM_META[created.item_type].label}`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '摆放失败', 'error')
    }
  }

  async function handleRename() {
    if (!selectedItem || !renameDraft.trim()) return
    try {
      const updated = await api.updatePalaceItem(selectedItem.id, { name: renameDraft.trim() })
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
      onToast('重命名成功', 'success')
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
      onToast('物品已移除', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  async function handleLink() {
    if (!selectedItem || !linkId) return
    try {
      const updated = await api.linkPalaceItem(selectedItem.id, linkType, Number(linkId))
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
      onToast('已将学习资源绑定到该空间坐标', 'success')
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
      onToast(`复习完成！累计复习 ${res.review_count} 次`, 'success')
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

  return (
    <div className="page-full">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <Landmark size={22} color="var(--accent)" />
            记忆宫殿 · {room?.theme || 'library'}
          </h1>
          <p className="page-desc">
            10×10 空间定位法（已摆放 {items.length}/20 件）· 点击空位放置物品 · 绑定笔记/资料/错题进行空间记忆复习
          </p>
        </div>
        <button className="btn" onClick={() => void loadAll()}>
          <RotateCcw size={14} /> 刷新宫殿
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(480px, 600px) 1fr', gap: 18, flex: 1, minHeight: 0 }}>
        {/* 左侧 10x10 房间网格 */}
        <div className="card col" style={{ alignItems: 'center', overflowY: 'auto' }}>
          <div className="col" style={{ width: '100%', gap: 8 }}>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <span className="muted">待摆放：</span>
              {(Object.keys(ITEM_META) as PalaceItemType[]).map((t) => (
                <button
                  key={t}
                  className={`chip ${newType === t ? 'selected' : ''}`}
                  onClick={() => setNewType(t)}
                >
                  {ITEM_META[t].emoji} {ITEM_META[t].label}
                </button>
              ))}
            </div>
            <input
              className="input"
              maxLength={64}
              placeholder="可选：摆放前先给新物品命名（如：高数错题柜），再点击下方空位"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          </div>

          {movingMode && (
            <div className="badge badge-gold" style={{ width: '100%', justifyContent: 'center', padding: 8 }}>
              移动模式：点击任意空格将「{selectedItem?.name || ITEM_META[selectedItem!.item_type].label}」移动到该位置
            </div>
          )}

          <div className="palace-grid">
            {Array.from({ length: gridH }).map((_, y) =>
              Array.from({ length: gridW }).map((__, x) => {
                const it = slotMap.get(`${x},${y}`)
                const isSelected = it && it.id === selectedId
                return (
                  <button
                    key={`${x}-${y}`}
                    className={`palace-cell ${it ? 'occupied' : ''} ${isSelected ? 'selected' : ''}`}
                    title={it ? `${it.name || ITEM_META[it.item_type].label} (${x},${y})` : `空位 (${x},${y}) 点击摆放`}
                    onClick={() => void handleCellClick(x, y)}
                  >
                    {it ? (
                      <>
                        <span style={{ fontSize: 18, lineHeight: 1 }}>{ITEM_META[it.item_type]?.emoji || '📦'}</span>
                        <span
                          style={{
                            fontSize: 10,
                            color: 'var(--text-primary)',
                            maxWidth: '100%',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            marginTop: 2,
                          }}
                        >
                          {it.name || ITEM_META[it.item_type]?.label}
                        </span>
                        {it.link_type !== 'none' && (
                          <span
                            style={{
                              position: 'absolute',
                              top: 3,
                              right: 3,
                              width: 6,
                              height: 6,
                              borderRadius: 99,
                              background: 'var(--gold)',
                            }}
                          />
                        )}
                      </>
                    ) : (
                      <Plus size={12} opacity={0.18} />
                    )}
                  </button>
                )
              })
            )}
          </div>
        </div>

        {/* 右侧物品管理与复习面板 */}
        <div className="col" style={{ minHeight: 0, overflowY: 'auto' }}>
          {!selectedItem ? (
            <div className="card empty-state">
              点击左侧网格中的物品进行重命名、移动、绑定学习资源或复习；点击空位可直接摆放新物品
            </div>
          ) : (
            <div className="card col">
              <div className="between">
                <div className="row">
                  <span style={{ fontSize: 22 }}>{ITEM_META[selectedItem.item_type]?.emoji}</span>
                  <div>
                    <strong>{selectedItem.name || ITEM_META[selectedItem.item_type]?.label}</strong>
                    <div className="muted">
                      坐标 ({selectedItem.grid_x}, {selectedItem.grid_y}) · 累计复习 {selectedItem.review_count} 次
                    </div>
                  </div>
                </div>
                <div className="row">
                  <button
                    className={`btn btn-sm ${movingMode ? 'btn-gold' : ''}`}
                    onClick={() => setMovingMode((v) => !v)}
                  >
                    <Move size={13} /> {movingMode ? '取消移动' : '移动位置'}
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    disabled={selectedItem.is_reward}
                    title={selectedItem.is_reward ? '奖励物品不可删除' : '删除物品'}
                    onClick={() => void handleDelete()}
                  >
                    <Trash2 size={13} /> 删除
                  </button>
                </div>
              </div>

              <div className="row">
                <input
                  className="input"
                  placeholder="为这件物品起一个记忆锚点名称"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                />
                <button className="btn btn-sm" onClick={() => void handleRename()}>
                  重命名
                </button>
              </div>

              <div
                className="col"
                style={{
                  padding: 12,
                  borderRadius: 12,
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="between">
                  <strong style={{ fontSize: 13.5 }}>
                    <Link2 size={14} style={{ verticalAlign: -2, marginRight: 5 }} />
                    关联学习资料
                  </strong>
                  <span className="badge">
                    当前：{selectedItem.link_type === 'none' ? '未绑定' : `${selectedItem.link_type} #${selectedItem.link_id}`}
                  </span>
                </div>

                <div className="row">
                  <select
                    className="select"
                    style={{ width: 110 }}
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
                    <option value="">选择要绑定的内容...</option>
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
              >
                <BookOpen size={15} /> 开始空间记忆复习
              </button>
            </div>
          )}

          {reviewResult && (
            <div className="card col">
              <div className="between">
                <strong>复习内容：{reviewResult.title}</strong>
                <span className="badge badge-success">第 {reviewResult.review_count} 次复习</span>
              </div>
              <div
                style={{
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--bg-input)',
                  maxHeight: 280,
                  overflowY: 'auto',
                }}
              >
                <MarkdownView content={reviewResult.content} />
              </div>
            </div>
          )}

          {/* 图例卡片 */}
          <div className="card">
            <div className="card-title">宫殿图例</div>
            <div className="chips" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              <span className="row"><BookOpen size={14} /> 书架</span>
              <span className="row"><Box size={14} /> 记忆箱</span>
              <span className="row"><Frame size={14} /> 画框</span>
              <span className="row"><Flower2 size={14} /> 绿植</span>
              <span className="row"><Lamp size={14} /> 台灯</span>
              <span className="badge badge-gold">右上角金点 = 已绑定知识</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
