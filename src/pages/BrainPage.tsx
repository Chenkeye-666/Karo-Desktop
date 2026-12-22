import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Brain,
  Calendar,
  FileText,
  Layers,
  MessageSquare,
  Plus,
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

type BrainTab = 'files' | 'notes' | 'rag' | 'flashcards' | 'diaries'

const ALLOWED_EXTS = ['pdf', 'png', 'jpg', 'jpeg', 'doc', 'docx', 'txt']
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

export function BrainPage({ onToast, isActive = true }: BrainPageProps) {
  const [tab, setTab] = useState<BrainTab>('notes')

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
  const [flippedCardId, setFlippedCardId] = useState<number | null>(null)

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
    setCards(res.items || [])
    setDueCount(res.due_count ?? 0)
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

  // 自动轮询 parsing 中的文件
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
        onToast(`已上传《${created.title}》，正在后台解析切片`, 'success')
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
    if (noteDirty && !window.confirm('当前笔记有未保存修改，确定切换并放弃未保存内容吗？')) {
      return
    }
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
    if (noteDirty && !window.confirm('当前笔记有未保存修改，确定新建并清空编辑区吗？')) {
      return
    }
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

  // Ctrl+S 快捷保存笔记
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
      if (activeNote?.id === id) handleNewNote()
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
      onToast('闪卡已创建', 'success')
      await loadFlashcards()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建闪卡失败', 'error')
    }
  }

  async function handleReviewCard(id: number, quality: number) {
    try {
      const updated = await api.reviewFlashcard(id, quality)
      setFlippedCardId(null)
      onToast(`已按 SM-2 调度下次复习（间隔 ${updated.interval_days} 天）`, 'success')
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

  return (
    <div className="page-full">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <Brain size={22} color="var(--accent)" />
            学习智脑（知识库 · 笔记 · RAG · 闪卡）
          </h1>
          <p className="page-desc">真 PDF / DOCX / 图片 OCR 切片 · 双栏 Markdown+KaTeX · 带引用流式问答 · SM-2 复习闪卡</p>
        </div>
        <div className="tabs">
          <button className={`tab ${tab === 'notes' ? 'active' : ''}`} onClick={() => setTab('notes')}>
            <BookOpen size={14} /> 笔记 ({notes.length})
          </button>
          <button className={`tab ${tab === 'files' ? 'active' : ''}`} onClick={() => setTab('files')}>
            <FileText size={14} /> 资料 ({files.length})
          </button>
          <button className={`tab ${tab === 'rag' ? 'active' : ''}`} onClick={() => setTab('rag')}>
            <MessageSquare size={14} /> 资料问答
          </button>
          <button className={`tab ${tab === 'flashcards' ? 'active' : ''}`} onClick={() => setTab('flashcards')}>
            <Layers size={14} /> 闪卡 {dueCount > 0 ? `(${dueCount})` : ''}
          </button>
          <button className={`tab ${tab === 'diaries' ? 'active' : ''}`} onClick={() => setTab('diaries')}>
            <Calendar size={14} /> 日记
          </button>
        </div>
      </div>

      {/* TAB 1: 双栏 Markdown 笔记 */}
      {tab === 'notes' && (
        <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr 1fr', gap: 14, flex: 1, minHeight: 0 }}>
          <div className="card col" style={{ minHeight: 0, overflow: 'hidden' }}>
            <div className="row">
              <input
                className="input"
                placeholder="搜索笔记标题/正文"
                value={noteKeyword}
                onChange={(e) => setNoteKeyword(e.target.value)}
              />
              <button className="btn btn-primary btn-sm" onClick={handleNewNote} title="新建笔记">
                <Plus size={14} />
              </button>
            </div>
            <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 8 }}>
              {notes.length === 0 ? (
                <div className="empty-state">还没有笔记，点右上角新建</div>
              ) : (
                notes.map((n) => (
                  <div
                    key={n.id}
                    onClick={() => void handleSelectNote(n.id)}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      background: activeNote?.id === n.id ? 'var(--accent-soft)' : 'var(--bg-input)',
                      border: `1px solid ${activeNote?.id === n.id ? 'var(--accent)' : 'var(--border)'}`,
                    }}
                  >
                    <div className="between">
                      <strong style={{ fontSize: 13.5 }}>{n.title}</strong>
                      <button
                        className="btn btn-sm btn-danger"
                        style={{ padding: '2px 6px' }}
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleDeleteNote(n.id)
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <div className="muted" style={{ marginTop: 4 }}>
                      v{n.version} · {new Date(n.updated_at).toLocaleDateString()}
                    </div>
                    {n.tags?.length > 0 && (
                      <div className="chips" style={{ marginTop: 6, gap: 4 }}>
                        {n.tags.map((t) => (
                          <span key={t} className="badge" style={{ fontSize: 10.5 }}>#{t}</span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="card col" style={{ minHeight: 0 }}>
            <div className="between">
              <input
                className="input"
                placeholder="笔记标题（必填）"
                value={noteTitle}
                onChange={(e) => {
                  setNoteTitle(e.target.value)
                  setNoteDirty(true)
                }}
                style={{ fontWeight: 600 }}
              />
              <button className="btn btn-primary" disabled={savingNote} onClick={() => void handleSaveNote()}>
                <Save size={14} /> {activeNote ? (noteDirty ? '保存* (Ctrl+S)' : '已保存') : '创建笔记'}
              </button>
            </div>
            <input
              className="input"
              placeholder="自由标签，用逗号或空格分隔（如：线代, 特征值, 易错）"
              value={noteTagsInput}
              onChange={(e) => {
                setNoteTagsInput(e.target.value)
                setNoteDirty(true)
              }}
            />
            <textarea
              className="textarea"
              style={{ flex: 1, minHeight: 0, fontFamily: 'Cascadia Code, Consolas, monospace' }}
              placeholder="支持 Markdown 与 LaTeX 数学公式（如 $E = mc^2$ 或 $$\int_0^1 x^2 dx$$）..."
              value={noteContent}
              onChange={(e) => {
                setNoteContent(e.target.value)
                setNoteDirty(true)
              }}
            />
          </div>

          <div className="card col" style={{ minHeight: 0, overflow: 'hidden' }}>
            <div className="card-title" style={{ marginBottom: 4 }}>
              <span>实时预览（Markdown + KaTeX）</span>
              {activeNote && <span className="badge">版本 v{activeNote.version}</span>}
            </div>
            <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4 }}>
              {noteContent.trim() ? (
                <MarkdownView content={noteContent} />
              ) : (
                <div className="empty-state">在左侧输入 Markdown / 公式后这里实时渲染</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 资料库拖拽上传与切片查看 */}
      {tab === 'files' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 420px', gap: 16, flex: 1, minHeight: 0 }}>
          <div className="card col" style={{ minHeight: 0 }}>
            <div className="between">
              <div className="row">
                <span className="muted">上传科目：</span>
                <select
                  className="select"
                  style={{ width: 120 }}
                  value={fileSubject}
                  onChange={(e) => setFileSubject(e.target.value)}
                >
                  {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <select
                className="select"
                style={{ width: 140 }}
                value={fileFilterSubject}
                onChange={(e) => setFileFilterSubject(e.target.value)}
              >
                <option value="">筛选：全部科目</option>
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
              <Upload size={24} color="var(--accent)" />
              <div style={{ fontWeight: 600, marginTop: 6 }}>
                {uploading ? '正在上传...' : '拖拽或点击上传学习资料（PDF / DOCX / TXT / 图片，≤20MB）'}
              </div>
              <div className="muted">中文 PDF 自动提取正文并按 450/80 滑动重叠切片，供 RAG 精准引用</div>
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
                <div className="empty-state">暂无资料，拖拽一份真题 PDF 或讲义试试</div>
              ) : (
                files.map((f) => (
                  <div
                    key={f.id}
                    onClick={() => void handleOpenFile(f.id)}
                    className="between"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      background: selectedFile?.id === f.id ? 'var(--accent-soft)' : 'var(--bg-input)',
                      border: `1px solid ${selectedFile?.id === f.id ? 'var(--accent)' : 'var(--border)'}`,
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
                          {f.parse_status === 'ok' ? '已切片' : f.parse_status === 'parsing' ? '解析中...' : '解析失败'}
                        </span>
                      </div>
                      <div className="muted" style={{ marginTop: 3 }}>
                        {f.file_type.toUpperCase()} · {new Date(f.created_at).toLocaleDateString()} · {f.summary || '等待生成摘要'}
                      </div>
                    </div>
                    <button
                      className="btn btn-sm btn-danger"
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
              <span>文件切片详情</span>
              {selectedFile && <span className="badge">{selectedFile.chunks?.length || 0} 切片</span>}
            </div>
            {!selectedFile ? (
              <div className="empty-state">点击左侧任意文件查看提取摘要与 RAG 切片内容</div>
            ) : (
              <div className="col" style={{ flex: 1, overflowY: 'auto' }}>
                <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-input)' }}>
                  <strong>{selectedFile.title}</strong>
                  <div className="muted" style={{ marginTop: 4 }}>{selectedFile.summary}</div>
                </div>
                {(selectedFile.chunks || []).map((c) => (
                  <div
                    key={c.seq}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border)',
                      fontSize: 13,
                    }}
                  >
                    <div className="muted" style={{ marginBottom: 4 }}>切片 #{c.seq}</div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{c.content}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: 带引用流式 RAG 问答 */}
      {tab === 'rag' && (
        <div className="card col" style={{ flex: 1, minHeight: 0 }}>
          <div className="row">
            <select
              className="select"
              style={{ width: 140 }}
              value={ragScope}
              onChange={(e) => setRagScope(e.target.value as 'all' | 'file' | 'note')}
            >
              <option value="all">范围：全部资料+笔记</option>
              <option value="file">仅上传资料</option>
              <option value="note">仅 Markdown 笔记</option>
            </select>
            <input
              className="input"
              placeholder="向你的个人知识库提问（零命中时不瞎编、不扣配额）..."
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
                <Send size={14} /> 提问
              </button>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: 16, flex: 1, minHeight: 0 }}>
            <div
              style={{
                overflowY: 'auto',
                padding: 16,
                borderRadius: 12,
                background: 'var(--bg-input)',
                border: '1px solid var(--border)',
              }}
            >
              {ragAnswer ? (
                <MarkdownView content={ragAnswer} />
              ) : (
                <div className="empty-state">
                  输入问题后，智脑将基于你的 PDF/DOCX/图片与 Markdown 笔记进行 BM25+ 召回并流式回答
                </div>
              )}
            </div>

            <div className="col" style={{ overflowY: 'auto' }}>
              <strong style={{ fontSize: 13.5 }}>引用来源（{ragCitations.length}）</strong>
              {ragCitations.length === 0 ? (
                <div className="muted">回答完成后将在此展示命中的资料片段来源</div>
              ) : (
                ragCitations.map((c, idx) => (
                  <div
                    key={`${c.source_type}-${c.source_id}-${c.seq}-${idx}`}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border)',
                      fontSize: 12.5,
                    }}
                  >
                    <div className="row" style={{ marginBottom: 4 }}>
                      <span className="badge">{c.source_type === 'file' ? '资料' : '笔记'}</span>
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

      {/* TAB 4: V0.3 SM-2 复习闪卡 */}
      {tab === 'flashcards' && (
        <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 16, flex: 1, minHeight: 0 }}>
          <div className="card col">
            <div className="card-title">新建复习闪卡</div>
            <select className="select" value={cardSubject} onChange={(e) => setCardSubject(e.target.value)}>
              {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <textarea
              className="textarea"
              placeholder="正面：问题 / 概念 / 公式提示"
              value={cardFront}
              onChange={(e) => setCardFront(e.target.value)}
            />
            <textarea
              className="textarea"
              placeholder="背面：标准答案 / 推导过程（支持 Markdown + LaTeX）"
              value={cardBack}
              onChange={(e) => setCardBack(e.target.value)}
            />
            <button className="btn btn-primary" onClick={() => void handleCreateCard()}>
              <Plus size={14} /> 加入 SM-2 闪卡队列
            </button>
          </div>

          <div className="card col" style={{ minHeight: 0 }}>
            <div className="between">
              <div className="row">
                <strong>闪卡列表</strong>
                <span className="badge badge-gold">待复习 {dueCount} 张</span>
              </div>
              <label className="row" style={{ cursor: 'pointer', fontSize: 13 }}>
                <input type="checkbox" checked={dueOnly} onChange={(e) => setDueOnly(e.target.checked)} />
                仅看到期复习
              </label>
            </div>
            <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 10 }}>
              {cards.length === 0 ? (
                <div className="empty-state">{dueOnly ? '太棒了，当前没有到期需要复习的闪卡！' : '暂无闪卡'}</div>
              ) : (
                cards.map((c) => {
                  const flipped = flippedCardId === c.id
                  return (
                    <div
                      key={c.id}
                      style={{
                        padding: 14,
                        borderRadius: 12,
                        background: 'var(--bg-input)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div className="between" style={{ marginBottom: 8 }}>
                        <div className="row">
                          <span className="badge">{c.subject_tag}</span>
                          <span className="muted">
                            间隔 {c.interval_days} 天 · EF {c.ease_factor.toFixed(2)} · 复习 {c.repetitions} 次
                          </span>
                        </div>
                        <button className="btn btn-sm btn-danger" onClick={() => void handleDeleteCard(c.id)}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 8 }}>
                        <MarkdownView content={c.front} />
                      </div>
                      {!flipped ? (
                        <button className="btn btn-sm" onClick={() => setFlippedCardId(c.id)}>
                          显示背面答案
                        </button>
                      ) : (
                        <div className="col" style={{ gap: 10 }}>
                          <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-card)' }}>
                            <MarkdownView content={c.back} />
                          </div>
                          <div className="row" style={{ flexWrap: 'wrap' }}>
                            <span className="muted">记忆评分：</span>
                            {[
                              { q: 1, label: '1 忘了', cls: 'btn-danger' },
                              { q: 3, label: '3 吃力', cls: '' },
                              { q: 4, label: '4 记得', cls: 'btn-primary' },
                              { q: 5, label: '5 秒答', cls: 'btn-gold' },
                            ].map((opt) => (
                              <button
                                key={opt.q}
                                className={`btn btn-sm ${opt.cls}`}
                                onClick={() => void handleReviewCard(c.id, opt.q)}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: 学习日记 */}
      {tab === 'diaries' && (
        <div style={{ display: 'grid', gridTemplateColumns: '360px 1fr', gap: 16, flex: 1, minHeight: 0 }}>
          <div className="card col">
            <div className="card-title">写一条学习日记</div>
            <div className="row">
              <input type="date" className="input" value={diaryDate} onChange={(e) => setDiaryDate(e.target.value)} />
              <input
                className="input"
                placeholder="心情（如：充实/有点累）"
                maxLength={16}
                value={diaryMood}
                onChange={(e) => setDiaryMood(e.target.value)}
              />
            </div>
            <textarea
              className="textarea"
              style={{ minHeight: 180 }}
              placeholder="记录今天攻克的难题、复盘心得..."
              value={diaryContent}
              onChange={(e) => setDiaryContent(e.target.value)}
            />
            <button className="btn btn-primary" disabled={!diaryContent.trim()} onClick={() => void handleCreateDiary()}>
              保存日记
            </button>
          </div>

          <div className="card col" style={{ minHeight: 0 }}>
            <div className="card-title">日记时间线（{diaries.length}）</div>
            <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 10 }}>
              {diaries.length === 0 ? (
                <div className="empty-state">还没有学习日记</div>
              ) : (
                diaries.map((d) => (
                  <div
                    key={d.id}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="between" style={{ marginBottom: 6 }}>
                      <strong>{d.entry_date}</strong>
                      {d.mood && <span className="badge badge-gold">{d.mood}</span>}
                    </div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{d.content}</div>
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
