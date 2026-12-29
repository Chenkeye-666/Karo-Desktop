import { useEffect, useMemo, useState } from 'react'
import { BookOpen, CheckCircle2, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { motion } from 'motion/react'
import { SPRING_DRAWER, SPRING_POP, TRANSITION_FADE } from '../constants/motion'
import type {
  BrainFile,
  BrainNote,
  PalaceItem,
  PalaceLinkType,
  PalaceReviewResult,
  PalaceShelfBook,
  WrongQuestion,
} from '../types/api'
import { MarkdownView } from './MarkdownView'

const SPINE_COLORS = [
  { hex: '#2b6cb0', label: '靛蓝精装' },
  { hex: '#9b2c2c', label: '绯红绒面' },
  { hex: '#2f855a', label: '松绿布面' },
  { hex: '#b7791f', label: '琥珀金箔' },
  { hex: '#6b46c1', label: '星紫典藏' },
  { hex: '#2c7a7b', label: '青瓷皮面' },
]

interface PalaceCabinetModalProps {
  item: PalaceItem
  notes: BrainNote[]
  files: BrainFile[]
  wrongs: WrongQuestion[]
  onClose: () => void
  onAddBook: (payload: {
    link_type: Exclude<PalaceLinkType, 'none'>
    link_id: number
    title?: string
    spine_color?: string
  }) => Promise<void>
  onRemoveBook: (bookId: number) => Promise<void>
  onReviewBook: (book: PalaceShelfBook) => Promise<PalaceReviewResult | null>
}

export function PalaceCabinetModal({
  item,
  notes,
  files,
  wrongs,
  onClose,
  onAddBook,
  onRemoveBook,
  onReviewBook,
}: PalaceCabinetModalProps) {
  const [linkType, setLinkType] = useState<Exclude<PalaceLinkType, 'none'>>('note')
  const [selectedResourceId, setSelectedResourceId] = useState<number | ''>('')
  const [spineColor, setSpineColor] = useState<string>(SPINE_COLORS[0].hex)
  const [adding, setAdding] = useState(false)
  const [activeBookId, setActiveBookId] = useState<number | null>(null)
  const [openReview, setOpenReview] = useState<PalaceReviewResult | null>(null)
  const [readingLoading, setReadingLoading] = useState(false)

  const books = item.books || []

  const existingKeys = useMemo(
    () => new Set(books.map((b) => `${b.link_type}:${b.link_id}`)),
    [books]
  )

  const candidates = useMemo(() => {
    if (linkType === 'note') {
      return notes.map((n) => ({
        id: n.id,
        title: n.title,
        subtitle: n.tags?.[0] || '学习笔记',
        alreadyAdded: existingKeys.has(`note:${n.id}`),
      }))
    }
    if (linkType === 'file') {
      return files.map((f) => ({
        id: f.id,
        title: f.title,
        subtitle: f.subject_tag || '讲义资料',
        alreadyAdded: existingKeys.has(`file:${f.id}`),
      }))
    }
    return wrongs.map((w) => ({
      id: w.id,
      title: w.question_text.replace(/\s+/g, ' ').slice(0, 34),
      subtitle: w.subject_tag || '错题归档',
      alreadyAdded: existingKeys.has(`wrong:${w.id}`),
    }))
  }, [existingKeys, files, linkType, notes, wrongs])

  // 将最多 12 本书分排在 2 层实木书格里，每层最多 6 本，还原实体书架视觉
  const shelfRows = useMemo(() => {
    const row1 = books.slice(0, 6)
    const row2 = books.slice(6, 12)
    return [row1, row2]
  }, [books])

  async function handleAddSubmit() {
    if (!selectedResourceId) return
    const picked = candidates.find((c) => c.id === Number(selectedResourceId))
    setAdding(true)
    try {
      await onAddBook({
        link_type: linkType,
        link_id: Number(selectedResourceId),
        title: picked?.title,
        spine_color: spineColor,
      })
      setSelectedResourceId('')
    } finally {
      setAdding(false)
    }
  }

  async function handleOpenBook(book: PalaceShelfBook) {
    setActiveBookId(book.id)
    setReadingLoading(true)
    try {
      const res = await onReviewBook(book)
      if (res) {
        setOpenReview(res)
      }
    } finally {
      setReadingLoading(false)
    }
  }

  const activeBook = books.find((b) => b.id === activeBookId) || null

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <motion.div
      className="modal-backdrop"
      style={{ zIndex: 920 }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={TRANSITION_FADE}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <motion.div
        className="palace-cabinet-modal"
        initial={{ opacity: 0, scale: 0.94, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 14 }}
        transition={SPRING_DRAWER}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="palace-cabinet-header">
          <div className="row" style={{ gap: 10 }}>
            <div className="palace-cabinet-badge">
              <BookOpen size={17} />
            </div>
            <div>
              <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, fontWeight: 700 }}>
                {item.name || (item.item_type === 'bookshelf' ? '木质藏书架' : '知识收纳柜')}
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                已放入 {books.length} / 12 本真书 · 悬停抽出书脊，点击翻开阅读并计入空间复习
              </div>
            </div>
          </div>
          <button className="btn btn-sm" onClick={onClose}>
            <X size={14} /> 退出书柜
          </button>
        </div>

        <div className="palace-cabinet-body">
          {/* 左侧：实体双层胡桃木书架 + 放入新书控件 */}
          <div className="col" style={{ gap: 14, minHeight: 0 }}>
            <div className="palace-wooden-case">
              {shelfRows.map((rowBooks, rowIdx) => (
                <div key={rowIdx} className="palace-shelf-tier">
                  <div className="palace-shelf-books">
                    {rowBooks.length === 0 ? (
                      <div className="palace-shelf-empty">
                        {rowIdx === 0 ? '这一格还是空的，从下方挑一本笔记、资料或错题放进书架吧' : '第 2 层预留书格（最多共放 12 本）'}
                      </div>
                    ) : (
                      rowBooks.map((book, idx) => {
                        const isOpen = book.id === activeBookId
                        const typeTag =
                          book.link_type === 'note' ? '笔记' : book.link_type === 'file' ? '资料' : '错题'
                        const heightPx = 124 + ((book.id + idx) % 3) * 10
                        return (
                          <motion.div
                            key={book.id}
                            layout
                            initial={{ opacity: 0, y: 12 }}
                            animate={{ opacity: 1, y: 0 }}
                            whileHover={{ y: -8, scale: 1.03 }}
                            whileTap={{ scale: 0.98 }}
                            transition={SPRING_POP}
                            className={`palace-book-spine ${isOpen ? 'is-open' : ''}`}
                            style={{
                              background: `linear-gradient(90deg, rgba(0,0,0,0.22) 0%, ${book.spine_color} 18%, ${book.spine_color} 84%, rgba(255,255,255,0.16) 100%)`,
                              height: heightPx,
                            }}
                            onClick={() => void handleOpenBook(book)}
                            title={`点击翻开《${book.title}》`}
                          >
                            <span className="palace-book-goldband top" />
                            <span className="palace-book-type">{typeTag}</span>
                            <span className="palace-book-title">{book.title || '未命名'}</span>
                            <span className="palace-book-goldband bottom" />
                            <button
                              className="palace-book-remove"
                              title="从书架取出（不删除原笔记/资料）"
                              onClick={(e) => {
                                e.stopPropagation()
                                if (activeBookId === book.id) {
                                  setActiveBookId(null)
                                  setOpenReview(null)
                                }
                                void onRemoveBook(book.id)
                              }}
                            >
                              <Trash2 size={11} />
                            </button>
                          </motion.div>
                        )
                      })
                    )}
                  </div>
                  <div className="palace-shelf-plank" />
                </div>
              ))}
            </div>

            {/* 放书进书架表单 */}
            <div className="card-subtle col" style={{ gap: 10 }}>
              <div className="between">
                <span style={{ fontWeight: 600, fontSize: 13 }}>
                  <Plus size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                  把学习内容装订成真书放入柜中
                </span>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  还可放 {Math.max(0, 12 - books.length)} 本
                </span>
              </div>

              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <div className="chips">
                  {(
                    [
                      ['note', `笔记 (${notes.length})`],
                      ['file', `资料 (${files.length})`],
                      ['wrong', `错题 (${wrongs.length})`],
                    ] as const
                  ).map(([t, label]) => (
                    <button
                      key={t}
                      className={`chip ${linkType === t ? 'selected' : ''}`}
                      onClick={() => {
                        setLinkType(t)
                        setSelectedResourceId('')
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="row" style={{ gap: 8 }}>
                <select
                  className="select"
                  style={{ flex: 1 }}
                  value={selectedResourceId}
                  onChange={(e) => setSelectedResourceId(e.target.value ? Number(e.target.value) : '')}
                  disabled={books.length >= 12}
                >
                  <option value="">请选择要放进书架的{linkType === 'note' ? '笔记' : linkType === 'file' ? '讲义资料' : '错题'}</option>
                  {candidates.map((c) => (
                    <option key={c.id} value={c.id} disabled={c.alreadyAdded}>
                      {c.title} · {c.subtitle}
                      {c.alreadyAdded ? '（已在柜中）' : ''}
                    </option>
                  ))}
                </select>
                <button
                  className="btn btn-gold btn-sm"
                  disabled={!selectedResourceId || adding || books.length >= 12}
                  onClick={() => void handleAddSubmit()}
                >
                  <Plus size={13} /> {adding ? '装订中...' : '放进书架'}
                </button>
              </div>

              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  封面装帧色：
                </span>
                {SPINE_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    title={c.label}
                    onClick={() => setSpineColor(c.hex)}
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 99,
                      background: c.hex,
                      border: spineColor === c.hex ? '2.5px solid #e6b873' : '1.5px solid rgba(255,255,255,0.22)',
                      cursor: 'pointer',
                      transform: spineColor === c.hex ? 'scale(1.14)' : 'scale(1)',
                      transition: 'transform 0.14s ease',
                    }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* 右侧：摊开的复古双页纸质阅读器 */}
          <div className="palace-open-book">
            {readingLoading ? (
              <div className="empty-state" style={{ flex: 1 }}>
                <Sparkles size={22} color="var(--accent)" />
                <div className="muted">正在从书架取下并翻开书页...</div>
              </div>
            ) : openReview ? (
              <div className="col" style={{ gap: 10, height: '100%', minHeight: 0 }}>
                <div className="between" style={{ borderBottom: '1px dashed var(--border-strong)', paddingBottom: 10 }}>
                  <div>
                    <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, fontWeight: 700 }}>
                      {openReview.title || activeBook?.title || '已翻开藏书'}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {(openReview.link_type || activeBook?.link_type) === 'note'
                        ? '精装笔记'
                        : (openReview.link_type || activeBook?.link_type) === 'file'
                          ? '讲义资料'
                          : '错题手账'}{' '}
                      · 本柜累计空间复习 {openReview.review_count} 次
                    </div>
                  </div>
                  <span className="badge badge-gold">
                    <CheckCircle2 size={12} /> 已记录复习
                  </span>
                </div>
                <div className="palace-open-book-pages">
                  <MarkdownView content={openReview.content || '暂无正文内容'} />
                </div>
              </div>
            ) : (
              <div className="empty-state" style={{ flex: 1, padding: 24 }}>
                <BookOpen size={30} color="var(--accent)" />
                <div style={{ fontFamily: 'var(--font-serif)', fontSize: 16, fontWeight: 700 }}>
                  点击左侧书架上的任意书脊
                </div>
                <div className="muted" style={{ maxWidth: 260, textAlign: 'center', lineHeight: 1.6 }}>
                  像真实伸手抽书一样翻开这本笔记、资料或错题，系统会自动计入一次记忆宫殿复习
                </div>
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  )
}
