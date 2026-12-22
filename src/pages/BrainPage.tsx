import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Calendar,
  Columns2,
  Eye,
  FileText,
  Layers,
  MessageSquare,
  PenLine,
  Plus,
  RotateCw,
  Save,
  Send,
  Square,
  Trash2,
  Upload,
} from 'lucide-react'
import { api, KaroApiError } from '../api/client'
import { MarkdownView } from '../components/MarkdownView'
import { SUBJECTS } from '../constants/subjects'
import type {
  BrainCitation,
  BrainDiary,
  BrainFile,
  BrainFlashcard,
  BrainNote,
} from '../types/api'

interface BrainPageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  isActive?: boolean
}

type BrainTab = 'notes' | 'files' | 'rag' | 'flashcards' | 'diaries'
type EditorView = 'split' | 'edit' | 'preview'

const ALLOWED_EXTS = ['pdf', 'png', 'jpg', 'jpeg', 'doc', 'docx', 'txt']
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

export function BrainPage({ onToast, isActive = true }: BrainPageProps) {
  const [tab, setTab] = useState<BrainTab>('notes')
  const [editorView, setEditorView] = useState<EditorView>('split')

  // Files state
  const [files, setFiles] = useState<BrainFile[]>([])
  const [fileSubject, setFileSubject] = useState('数学')
  const [fileFilterSubject, setFileFilterSubject] = useState('')
  const [selectedFile, setSelectedFile] = useState<BrainFile | null>(null)
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Notes state
  const [notes, setNotes] = useState<BrainNote[]>([])
  const [noteKeyword, setNoteKeyword] = useState('')
  const [debouncedNoteKeyword, setDebouncedNoteKeyword] = useState('')
  const [activeNote, setActiveNote] = useState<BrainNote | null>(null)
  const [noteTitle, setNoteTitle] = useState('')
  const [noteContent, setNoteContent] = useState('')
  const [noteTagsInput, setNoteTagsInput] = useState('')
  const [noteDirty, setNoteDirty] = useState(false)
  const [savingNote, setSavingNote] = useState(false)

  // RAG state
  const [ragQuestion, setRagQuestion] = useState('')
  const [ragScope, setRagScope] = useState<'all' | 'file' | 'note'>('all')
  const [ragStreaming, setRagStreaming] = useState(false)
  const [ragAnswer, setRagAnswer] = useState('')
  const [ragCitations, setRagCitations] = useState<BrainCitation[]>([])
  const ragAbortRef = useRef<AbortController | null>(null)

  // Flashcards state (V0.3)
  const [cards, setCards] = useState<BrainFlashcard[]>([])
  const [dueCount, setDueCount] = useState(0)
  const [dueOnly, setDueOnly] = useState(true)
  const [cardFront, setCardFront] = useState('')
  const [cardBack, setCardBack] = useState('')
  const [cardSubject, setCardSubject] = useState('数学')
  const [showCardForm, setShowCardForm] = useState(false)
  const [cardIndex, setCardIndex] = useState(0)
  const [cardFlipped, setCardFlipped] = useState(false)

  // Diaries state
  const [diaries, setDiaries] = useState<BrainDiary[]>([])
  const [diaryDate, setDiaryDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [diaryMood, setDiaryMood] = useState('充实')
  const [diaryContent, setDiaryContent] = useState('')

  useEffect(() => {
    const t = setTimeout(() => setDebouncedNoteKeyword(noteKeyword.trim()), 300)
    return () => clearTimeout(t)
  }, [noteKeyword])

  const loadFiles = useCallback(async () => {
    const res = await api.listBrainFiles({
      subject_tag: fileFilterSubject || undefined,
      page: 1,
      page_size: 50,
    })
    setFiles(res.items || [])
  }, [fileFilterSubject])

  const loadNotes = useCallback(async () => {
    const res = await api.listBrainNotes({
      keyword: debouncedNoteKeyword || undefined,
      page: 1,
      page_size: 50,
    })
    setNotes(res.items || [])
  }, [debouncedNoteKeyword])

  const loadFlashcards = useCallback(async () => {
    const res = await api.listFlashcards({ due_only: dueOnly, page: 1, page_size: 50 })
    const items = res.items || []
    setCards(items)
    setDueCount(res.due_count ?? 0)
    setCardIndex((i) => (items.length === 0 ? 0 : Math.min(i, items.length - 1)))
    setCardFlipped(false)
  }, [dueOnly])

  const loadDiaries = useCallback(async () => {
    const res = await api.listBrainDiaries({ page: 1, page_size: 50 })
    setDiaries(res.items || [])
  }, [])

  useEffect(() => {
    void loadFiles().catch((err) => onToast(err instanceof Error ? err.message : '加载资料失败', 'error'))
  }, [loadFiles, onToast])

  useEffect(() => {
    void loadNotes().catch((err) => onToast(err instanceof Error ? err.message : '加载笔记失败', 'error'))
  }, [loadNotes, onToast])

  useEffect(() => {
    void loadFlashcards().catch((err) => onToast(err instanceof Error ? err.message : '加载闪卡失败', 'error'))
  }, [loadFlashcards, onToast])

  useEffect(() => {
    void loadDiaries().catch((err) => onToast(err instanceof Error ? err.message : '加载日记失败', 'error'))
  }, [loadDiaries, onToast])

  useEffect(() => {
    const hasParsing = files.some((f) => f.parse_status === 'parsing')
    if (!hasParsing) return
    const t = setInterval(() => {
      void loadFiles()
      if (selectedFile?.parse_status === 'parsing') {
        void api.getBrainFile(selectedFile.id).then(setSelectedFile).catch(() => undefined)
      }
    }, 2500)
    return () => clearInterval(t)
  }, [files, loadFiles, selectedFile])

  async function handleUploadFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return
    setUploading(true)
    try {
      for (const file of Array.from(fileList)) {
        const ext = file.name.split('.').pop()?.toLowerCase() || ''
        if (!ALLOWED_EXTS.includes(ext)) {
          onToast(`不支持的文件格式：${file.name}`, 'error')
          continue
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          onToast(`文件《${file.name}》超过 20MB 上限，已跳过`, 'error')
          continue
        }
        const created = await api.uploadBrainFile(file, fileSubject)
        onToast(`已上传《${created.title}》，后台正在切片`, 'success')
      }
      await loadFiles()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '上传失败', 'error')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleOpenFile(id: number) {
    try {
      const detail = await api.getBrainFile(id)
      setSelectedFile(detail)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '读取文件详情失败', 'error')
    }
  }

  async function handleDeleteFile(id: number) {
    try {
      await api.deleteBrainFile(id)
      if (selectedFile?.id === id) setSelectedFile(null)
      await loadFiles()
      onToast('文件已删除', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  async function handleSelectNote(id: number) {
    if (noteDirty && !window.confirm('当前笔记有未保存修改，确定切换并放弃未保存内容吗？')) return
    try {
      const detail = await api.getBrainNote(id)
      setActiveNote(detail)
      setNoteTitle(detail.title)
      setNoteContent(detail.content_md || '')
      setNoteTagsInput((detail.tags || []).join(', '))
      setNoteDirty(false)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '读取笔记失败', 'error')
    }
  }

  function handleNewNote() {
    if (noteDirty && !window.confirm('当前笔记有未保存修改，确定新建并清空编辑区吗？')) return
    setActiveNote(null)
    setNoteTitle('')
    setNoteContent('')
    setNoteTagsInput('')
    setNoteDirty(false)
  }

  async function handleSaveNote() {
    const title = noteTitle.trim()
    const content_md = noteContent.trim()
    if (!title || !content_md) {
      onToast('请填写笔记标题和正文', 'error')
      return
    }
    const tags = noteTagsInput
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)

    setSavingNote(true)
    try {
      if (activeNote) {
        const updated = await api.updateBrainNote(activeNote.id, {
          title,
          content_md,
          tags,
          version: activeNote.version,
        })
        setActiveNote(updated)
        setNoteDirty(false)
        onToast(`笔记已保存（v${updated.version}）`, 'success')
      } else {
        const created = await api.createBrainNote({ title, content_md, tags })
        setActiveNote(created)
        setNoteDirty(false)
        onToast('新笔记已创建并切片入库', 'success')
      }
      await loadNotes()
    } catch (err) {
      if (err instanceof KaroApiError && err.code === 'NOTE_VERSION_CONFLICT') {
        onToast('检测到笔记版本冲突，请刷新后重试', 'error')
      } else {
        onToast(err instanceof Error ? err.message : '保存笔记失败', 'error')
      }
    } finally {
      setSavingNote(false)
    }
  }

  useEffect(() => {
    if (!isActive || tab !== 'notes') return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (!savingNote) void handleSaveNote()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, tab, savingNote, activeNote, noteTitle, noteContent, noteTagsInput])

  async function handleDeleteNote(id: number) {
    try {
      await api.deleteBrainNote(id)
      if (activeNote?.id === id) {
        setActiveNote(null)
        setNoteTitle('')
        setNoteContent('')
        setNoteTagsInput('')
        setNoteDirty(false)
      }
      await loadNotes()
      onToast('笔记已删除', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除笔记失败', 'error')
    }
  }

  async function handleRagAsk() {
    const q = ragQuestion.trim()
    if (!q || ragStreaming) return
    const ctrl = new AbortController()
    ragAbortRef.current = ctrl
    setRagStreaming(true)
    setRagAnswer('')
    setRagCitations([])
    try {
      let acc = ''
      const done = await api.brainChatStream(q, ragScope, {
        signal: ctrl.signal,
        onDelta: (t) => {
          acc += t
          setRagAnswer(acc)
        },
      })
      setRagAnswer(done.answer || acc)
      setRagCitations(done.citations || [])
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        onToast(err instanceof Error ? err.message : '问答失败', 'error')
      }
    } finally {
      ragAbortRef.current = null
      setRagStreaming(false)
    }
  }

  async function handleCreateCard() {
    if (!cardFront.trim() || !cardBack.trim()) {
      onToast('请填写闪卡正面问题与背面答案', 'error')
      return
    }
    try {
      await api.createFlashcard({
        front: cardFront.trim(),
        back: cardBack.trim(),
        subject_tag: cardSubject,
        source_type: 'manual',
      })
      setCardFront('')
      setCardBack('')
      setShowCardForm(false)
      onToast('已加入 SM-2 复习队列', 'success')
      await loadFlashcards()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建闪卡失败', 'error')
    }
  }

  async function handleReviewCard(id: number, quality: number) {
    try {
      const updated = await api.reviewFlashcard(id, quality)
      setCardFlipped(false)
      onToast(`记忆已调度 · 下次间隔 ${updated.interval_days} 天`, 'success')
      await loadFlashcards()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '评分失败', 'error')
    }
  }

  async function handleDeleteCard(id: number) {
    try {
      await api.deleteFlashcard(id)
      await loadFlashcards()
      onToast('闪卡已删除', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  async function handleCreateDiary() {
    if (!diaryContent.trim()) return
    try {
      await api.createBrainDiary({
        entry_date: diaryDate,
        mood: diaryMood.trim(),
        content: diaryContent.trim(),
      })
      setDiaryContent('')
      onToast('学习日记已记录', 'success')
      await loadDiaries()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存日记失败', 'error')
    }
  }

  const currentCard = cards[cardIndex] || null

  return (
    <div className="page-full">
      <div className="page-header">
        <div>
          <h1 className="page-title">学习智脑</h1>
          <p className="page-desc">Markdown + KaTeX 知识工坊 · 真 PDF 切片 · 带引用流式 RAG · SM-2 闪卡</p>
        </div>
        <div className="tabs">
          <button className={`tab ${tab === 'notes' ? 'active' : ''}`} onClick={() => setTab('notes')}>
            <BookOpen size={13} /> 笔记 ({notes.length})
          </button>
          <button className={`tab ${tab === 'files' ? 'active' : ''}`} onClick={() => setTab('files')}>
            <FileText size={13} /> 资料库 ({files.length})
          </button>
          <button className={`tab ${tab === 'rag' ? 'active' : ''}`} onClick={() => setTab('rag')}>
            <MessageSquare size={13} /> 资料问答
          </button>
          <button className={`tab ${tab === 'flashcards' ? 'active' : ''}`} onClick={() => setTab('flashcards')}>
            <Layers size={13} /> 闪卡 {dueCount > 0 ? `(${dueCount})` : ''}
          </button>
          <button className={`tab ${tab === 'diaries' ? 'active' : ''}`} onClick={() => setTab('diaries')}>
            <Calendar size={13} /> 日记
          </button>
        </div>
      </div>

      {/* TAB 1: Notion / Obsidian 风格笔记工坊 */}
      {tab === 'notes' && (
        <div style={{ display: 'grid', gridTemplateColumns: '256px 1fr', gap: 16, flex: 1, minHeight: 0 }}>
          {/* 左侧笔记目录 */}
          <div className="card col" style={{ minHeight: 0, padding: 14, gap: 10 }}>
            <div className="row" style={{ gap: 6 }}>
              <input
                className="input"
                style={{ padding: '7px 10px', fontSize: 12.5 }}
                placeholder="搜索笔记…"
                value={noteKeyword}
                onChange={(e) => setNoteKeyword(e.target.value)}
              />
              <button className="btn btn-primary btn-sm" style={{ padding: '7px 10px' }} onClick={handleNewNote} title="新建笔记">
                <Plus size={14} />
              </button>
            </div>
            <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 6 }}>
              {notes.length === 0 ? (
                <div className="empty-state" style={{ padding: '24px 8px' }}>还没有笔记，点右上角新建</div>
              ) : (
                notes.map((n) => (
                  <div
                    key={n.id}
                    onClick={() => void handleSelectNote(n.id)}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 11,
                      cursor: 'pointer',
                      background: activeNote?.id === n.id ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                      border: `1px solid ${activeNote?.id === n.id ? 'var(--border-strong)' : 'var(--border-subtle)'}`,
                      transition: 'all 0.14s ease',
                    }}
                  >
                    <div className="between">
                      <strong style={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {n.title}
                      </strong>
                      <button
                        className="btn btn-ghost btn-sm"
                        style={{ padding: 3, color: 'var(--text-muted)' }}
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleDeleteNote(n.id)
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <div className="muted" style={{ marginTop: 3, fontSize: 11.5 }}>
                      v{n.version} · {new Date(n.updated_at).toLocaleDateString()}
                    </div>
                    {n.tags?.length > 0 && (
                      <div className="chips" style={{ marginTop: 6, gap: 4 }}>
                        {n.tags.slice(0, 4).map((t) => (
                          <span key={t} className="badge" style={{ fontSize: 10 }}>#{t}</span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 右侧沉浸工作台（支持编辑 / 分栏 / 预览三模式） */}
          <div className="card col" style={{ minHeight: 0, padding: '16px 22px 14px', gap: 10 }}>
            <div className="between" style={{ borderBottom: '1px solid var(--border-subtle)', paddingBottom: 10 }}>
              <input
                className="editor-title-input"
                placeholder="无标题笔记…"
                value={noteTitle}
                onChange={(e) => {
                  setNoteTitle(e.target.value)
                  setNoteDirty(true)
                }}
              />
              <div className="row" style={{ flexShrink: 0 }}>
                <div className="tabs">
                  <button className={`tab ${editorView === 'edit' ? 'active' : ''}`} style={{ padding: '5px 8px' }} title="纯编辑" onClick={() => setEditorView('edit')}>
                    <PenLine size={13} />
                  </button>
                  <button className={`tab ${editorView === 'split' ? 'active' : ''}`} style={{ padding: '5px 8px' }} title="双栏对照" onClick={() => setEditorView('split')}>
                    <Columns2 size={13} />
                  </button>
                  <button className={`tab ${editorView === 'preview' ? 'active' : ''}`} style={{ padding: '5px 8px' }} title="纯净阅读" onClick={() => setEditorView('preview')}>
                    <Eye size={13} />
                  </button>
                </div>
                <button className="btn btn-primary btn-sm" style={{ padding: '7px 14px' }} disabled={savingNote} onClick={() => void handleSaveNote()}>
                  <Save size={13} /> {activeNote ? (noteDirty ? '保存*' : '已保存') : '保存笔记'}
                </button>
              </div>
            </div>

            <input
              className="input"
              style={{ padding: '6px 10px', fontSize: 12.5, background: 'transparent', borderColor: 'var(--border-subtle)' }}
              placeholder="自由标签（逗号或空格分隔，例如：高数 泰勒公式 易错点）"
              value={noteTagsInput}
              onChange={(e) => {
                setNoteTagsInput(e.target.value)
                setNoteDirty(true)
              }}
            />

            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: 'grid',
                gridTemplateColumns: editorView === 'split' ? '1fr 1fr' : '1fr',
                gap: 18,
              }}
            >
              {editorView !== 'preview' && (
                <textarea
                  className="textarea"
                  style={{
                    height: '100%',
                    minHeight: 0,
                    resize: 'none',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 13.5,
                    background: 'var(--bg-card-subtle)',
                    borderColor: 'var(--border-subtle)',
                    padding: 16,
                  }}
                  placeholder="支持 Markdown 语法与 LaTeX 数学公式，例如 $\int_0^\pi \sin x\,dx = 2$…"
                  value={noteContent}
                  onChange={(e) => {
                    setNoteContent(e.target.value)
                    setNoteDirty(true)
                  }}
                />
              )}

              {editorView !== 'edit' && (
                <div
                  style={{
                    height: '100%',
                    overflowY: 'auto',
                    padding: '12px 16px',
                    borderRadius: 12,
                    background: 'var(--bg-card-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  {noteContent.trim() ? (
                    <MarkdownView content={noteContent} />
                  ) : (
                    <div className="empty-state">左侧输入 Markdown / 公式后在此实时排版预览</div>
                  )}
                </div>
              )}
            </div>

            <div className="between" style={{ fontSize: 11.5, color: 'var(--text-muted)', paddingTop: 4 }}>
              <span>{noteContent.length} 字 · Ctrl+S 快捷保存</span>
              <span>{activeNote ? `乐观锁版本 v${activeNote.version}` : '新建草稿'}</span>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 资料库 */}
      {tab === 'files' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 420px', gap: 18, flex: 1, minHeight: 0 }}>
          <div className="card col" style={{ minHeight: 0 }}>
            <div className="between">
              <div className="row">
                <span className="muted">上传归类：</span>
                <select className="select" style={{ width: 116 }} value={fileSubject} onChange={(e) => setFileSubject(e.target.value)}>
                  {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <select className="select" style={{ width: 140 }} value={fileFilterSubject} onChange={(e) => setFileFilterSubject(e.target.value)}>
                <option value="">全部科目</option>
                {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            <div
              className={`dropzone ${dragging ? 'dragging' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                void handleUploadFiles(e.dataTransfer.files)
              }}
            >
              <Upload size={22} color="var(--accent)" />
              <div style={{ fontWeight: 600, marginTop: 6 }}>
                {uploading ? '正在上传解析…' : '拖入或点击上传 PDF / DOCX / TXT / 图片（≤20MB）'}
              </div>
              <div className="muted">中文 PDF 自动提取正文并做 450/80 滑动重叠切片，供资料问答精准溯源</div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg"
                style={{ display: 'none' }}
                onChange={(e) => void handleUploadFiles(e.target.files)}
              />
            </div>

            <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 8 }}>
              {files.length === 0 ? (
                <div className="empty-state">暂无资料，把考研讲义或真题 PDF 拖进来吧</div>
              ) : (
                files.map((f) => (
                  <div
                    key={f.id}
                    onClick={() => void handleOpenFile(f.id)}
                    className="between"
                    style={{
                      padding: '11px 14px',
                      borderRadius: 12,
                      cursor: 'pointer',
                      background: selectedFile?.id === f.id ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                      border: `1px solid ${selectedFile?.id === f.id ? 'var(--border-strong)' : 'var(--border-subtle)'}`,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ gap: 8 }}>
                        <strong>{f.title}</strong>
                        <span className="badge">{f.subject_tag || '未分类'}</span>
                        <span
                          className={`badge ${
                            f.parse_status === 'ok'
                              ? 'badge-success'
                              : f.parse_status === 'parsing'
                                ? 'badge-warning'
                                : 'badge-danger'
                          }`}
                        >
                          {f.parse_status === 'ok' ? '已切片' : f.parse_status === 'parsing' ? '解析中' : '失败'}
                        </span>
                      </div>
                      <div className="muted" style={{ marginTop: 3 }}>
                        {f.file_type.toUpperCase()} · {new Date(f.created_at).toLocaleDateString()} · {f.summary || '解析中'}
                      </div>
                    </div>
                    <button
                      className="btn btn-ghost btn-sm"
                      style={{ color: 'var(--danger)' }}
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleDeleteFile(f.id)
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="card col" style={{ minHeight: 0 }}>
            <div className="card-title">
              <span>知识切片预览</span>
              {selectedFile && <span className="badge badge-gold">{selectedFile.chunks?.length || 0} 切片</span>}
            </div>
            {!selectedFile ? (
              <div className="empty-state">选择左侧资料查看摘要与分段切片</div>
            ) : (
              <div className="col" style={{ flex: 1, overflowY: 'auto' }}>
                <div className="card-subtle">
                  <strong>{selectedFile.title}</strong>
                  <div className="muted" style={{ marginTop: 4 }}>{selectedFile.summary}</div>
                </div>
                {(selectedFile.chunks || []).map((c) => (
                  <div key={c.seq} className="card-subtle" style={{ fontSize: 13 }}>
                    <div className="muted" style={{ marginBottom: 4, fontFamily: 'var(--font-mono)' }}>CHUNK #{c.seq}</div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{c.content}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: 引用流式 RAG 问答 */}
      {tab === 'rag' && (
        <div className="card col" style={{ flex: 1, minHeight: 0 }}>
          <div className="row">
            <select
              className="select"
              style={{ width: 155 }}
              value={ragScope}
              onChange={(e) => setRagScope(e.target.value as 'all' | 'file' | 'note')}
            >
              <option value="all">全部资料与笔记</option>
              <option value="file">仅上传资料</option>
              <option value="note">仅 Markdown 笔记</option>
            </select>
            <input
              className="input"
              placeholder="基于你的个人知识库提问（零命中不编造、不扣配额）…"
              value={ragQuestion}
              onChange={(e) => setRagQuestion(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleRagAsk()}
            />
            {ragStreaming ? (
              <button className="btn btn-danger" onClick={() => ragAbortRef.current?.abort()}>
                <Square size={14} /> 停止
              </button>
            ) : (
              <button className="btn btn-primary" disabled={!ragQuestion.trim()} onClick={() => void handleRagAsk()}>
                <Send size={14} /> 检索问答
              </button>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 330px', gap: 18, flex: 1, minHeight: 0 }}>
            <div className="card-subtle" style={{ overflowY: 'auto', padding: 20 }}>
              {ragAnswer ? (
                <MarkdownView content={ragAnswer} />
              ) : (
                <div className="empty-state">
                  <MessageSquare size={26} color="var(--accent)" />
                  <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, color: 'var(--text-primary)' }}>
                    向你的私人知识库发问
                  </div>
                  <div className="muted">系统使用 BM25+ 召回你的 PDF / DOCX / 笔记片段并给出带引用的精准解答</div>
                </div>
              )}
            </div>

            <div className="col" style={{ overflowY: 'auto' }}>
              <strong style={{ fontSize: 13.5 }}>引用溯源（{ragCitations.length}）</strong>
              {ragCitations.length === 0 ? (
                <div className="muted">回答生成后将在此展示命中的原文出处</div>
              ) : (
                ragCitations.map((c, idx) => (
                  <div key={`${c.source_type}-${c.source_id}-${c.seq}-${idx}`} className="card-subtle" style={{ fontSize: 12.5 }}>
                    <div className="row" style={{ marginBottom: 5 }}>
                      <span className="badge badge-gold">{c.source_type === 'file' ? '资料' : '笔记'}</span>
                      <strong>{c.title}</strong>
                      <span className="muted">#{c.seq}</span>
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>{c.snippet}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SM-2 实体闪卡舞台 */}
      {tab === 'flashcards' && (
        <div className="card col" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <div className="between">
            <div className="row">
              <span className="badge badge-gold">到期复习 {dueCount} 张</span>
              <label className="row" style={{ cursor: 'pointer', fontSize: 13, color: 'var(--text-secondary)' }}>
                <input type="checkbox" checked={dueOnly} onChange={(e) => setDueOnly(e.target.checked)} />
                仅看到期卡片
              </label>
            </div>
            <button className="btn btn-primary btn-sm" onClick={() => setShowCardForm((v) => !v)}>
              <Plus size={14} /> {showCardForm ? '收起新建' : '新建闪卡'}
            </button>
          </div>

          {showCardForm && (
            <div className="card-subtle col" style={{ maxWidth: 680, width: '100%', margin: '0 auto' }}>
              <div className="between">
                <strong>新增复习闪卡</strong>
                <select className="select" style={{ width: 120 }} value={cardSubject} onChange={(e) => setCardSubject(e.target.value)}>
                  {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <textarea
                className="textarea"
                style={{ minHeight: 72 }}
                placeholder="正面：问题 / 概念 / 公式提示…"
                value={cardFront}
                onChange={(e) => setCardFront(e.target.value)}
              />
              <textarea
                className="textarea"
                style={{ minHeight: 88 }}
                placeholder="背面：标准答案 / 推导（支持 Markdown 与 LaTeX）…"
                value={cardBack}
                onChange={(e) => setCardBack(e.target.value)}
              />
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button className="btn btn-sm" onClick={() => setShowCardForm(false)}>取消</button>
                <button className="btn btn-primary btn-sm" onClick={() => void handleCreateCard()}>保存并入队</button>
              </div>
            </div>
          )}

          {!currentCard ? (
            <div className="empty-state" style={{ flex: 1 }}>
              <Layers size={28} color="var(--teal)" />
              <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, color: 'var(--text-primary)' }}>
                {dueOnly ? '今天到期的闪卡已经全部复习完毕' : '还没有创建复习闪卡'}
              </div>
              <div className="muted">点击右上角「新建闪卡」或取消勾选「仅看到期卡片」浏览全部</div>
            </div>
          ) : (
            <div className="col" style={{ alignItems: 'center', justifyContent: 'center', flex: 1, gap: 18, padding: '10px 0' }}>
              <div className="muted">
                卡片 {cardIndex + 1} / {cards.length} · 间隔 {currentCard.interval_days} 天 · EF {currentCard.ease_factor.toFixed(2)}
              </div>

              <div className="flashcard-stage">
                <div className="flashcard-surface" onClick={() => setCardFlipped((v) => !v)}>
                  <div className="between">
                    <span className="badge badge-gold">{currentCard.subject_tag}</span>
                    <span className="row muted" style={{ fontSize: 12 }}>
                      <RotateCw size={12} /> {cardFlipped ? '答案面（点击翻回）' : '问题面（点击翻转看答案）'}
                    </span>
                  </div>

                  <div style={{ margin: '22px 0', fontSize: 16 }}>
                    <MarkdownView content={cardFlipped ? currentCard.back : currentCard.front} />
                  </div>

                  <div className="between">
                    <span className="muted">已复习 {currentCard.repetitions} 次</span>
                    <button
                      className="btn btn-ghost btn-sm"
                      style={{ color: 'var(--danger)' }}
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleDeleteCard(currentCard.id)
                      }}
                    >
                      <Trash2 size={13} /> 删除
                    </button>
                  </div>
                </div>
              </div>

              {cardFlipped ? (
                <div className="row" style={{ gap: 10 }}>
                  {[
                    { q: 1, label: '1 · 忘了', cls: 'btn-danger' },
                    { q: 3, label: '3 · 吃力', cls: '' },
                    { q: 4, label: '4 · 记得', cls: 'btn-teal' },
                    { q: 5, label: '5 · 秒答', cls: 'btn-primary' },
                  ].map((opt) => (
                    <button
                      key={opt.q}
                      className={`btn ${opt.cls}`}
                      onClick={() => void handleReviewCard(currentCard.id, opt.q)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="row">
                  <button className="btn btn-sm" disabled={cardIndex <= 0} onClick={() => { setCardIndex((i) => i - 1); setCardFlipped(false) }}>
                    上一张
                  </button>
                  <button className="btn btn-primary" onClick={() => setCardFlipped(true)}>
                    翻转查看答案
                  </button>
                  <button className="btn btn-sm" disabled={cardIndex >= cards.length - 1} onClick={() => { setCardIndex((i) => i + 1); setCardFlipped(false) }}>
                    下一张
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: 学习日记 */}
      {tab === 'diaries' && (
        <div style={{ display: 'grid', gridTemplateColumns: '360px 1fr', gap: 18, flex: 1, minHeight: 0 }}>
          <div className="card col">
            <div className="card-title">写一篇今日复盘</div>
            <div className="row">
              <input type="date" className="input" value={diaryDate} onChange={(e) => setDiaryDate(e.target.value)} />
              <input
                className="input"
                placeholder="心情（如：充实）"
                maxLength={16}
                value={diaryMood}
                onChange={(e) => setDiaryMood(e.target.value)}
              />
            </div>
            <textarea
              className="textarea"
              style={{ flex: 1, minHeight: 180 }}
              placeholder="记下今天攻克的知识点、心得或明天最重要的 3 件事…"
              value={diaryContent}
              onChange={(e) => setDiaryContent(e.target.value)}
            />
            <button className="btn btn-primary" disabled={!diaryContent.trim()} onClick={() => void handleCreateDiary()}>
              保存日记
            </button>
          </div>

          <div className="card col" style={{ minHeight: 0 }}>
            <div className="card-title">复盘时间线（{diaries.length}）</div>
            <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 10 }}>
              {diaries.length === 0 ? (
                <div className="empty-state">还没有写过学习日记</div>
              ) : (
                diaries.map((d) => (
                  <div key={d.id} className="card-subtle">
                    <div className="between" style={{ marginBottom: 6 }}>
                      <strong style={{ fontFamily: 'var(--font-serif)', fontSize: 15 }}>{d.entry_date}</strong>
                      {d.mood && <span className="badge badge-gold">{d.mood}</span>}
                    </div>
                    <div style={{ whiteSpace: 'pre-wrap', color: 'var(--text-primary)' }}>{d.content}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
