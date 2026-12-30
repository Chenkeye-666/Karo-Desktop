import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { autoUpdate, flip, FloatingPortal, offset, shift, useFloating } from '@floating-ui/react'
import {
  BookOpen,
  Calendar,
  Columns2,
  Eye,
  FileText,
  Keyboard,
  Layers,
  List,
  MessageSquare,
  PenLine,
  Plus,
  RotateCw,
  Save,
  Send,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { api, KaroApiError } from '../api/client'
import { type CompanionBrief, LosModuleBanner } from '../components/LosDispatchUI'
import { BorderBeam, triggerCelebration } from '../components/MagicEffects'
import { MarkdownView } from '../components/MarkdownView'
import { SubjectSelect } from '../components/SubjectSelect'
import { COMPANION_CHANGED_EVENT, loadCustomOcs, resolveCompanion } from '../constants/companions'
import { LOS_DISPATCH_EVENT, type LosDispatchDetail, requestLosRefresh } from '../constants/losDispatch'
import { SPRING_FLIP, SPRING_POP, SPRING_SNAPPY, TRANSITION_COLLAPSE } from '../constants/motion'
import {
  buildSelectableSubjects,
  pickDefaultSubject,
  sanitizeSubjectName,
  UNCATEGORIZED_SUBJECT,
} from '../constants/subjects'
import { GALAXY_BG_URL, resolveStarMapPlanet } from '../constants/starmapAssets'
import type {
  BrainCitation,
  BrainDiary,
  BrainFile,
  BrainFlashcard,
  BrainNote,
  LosFeedbackAction,
  LosSignal,
  TwinAvatarId,
  WrongQuestion,
} from '../types/api'
import {
  buildFlashcardDraftFromSelection,
  buildKnowledgeStarMap,
  estimateStarPillWidth,
  evaluateFeynmanRecall,
  formatStarLabel,
  type StarMapNode,
} from '../utils/brainHelpers'

interface BrainPageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  isActive?: boolean
  userSubjects: string[]
  onAddSubject: (rawName: string) => string | null
  losSignal?: LosSignal | null
  losCompanion?: CompanionBrief
  onExecuteLosSignal?: (signal: LosSignal) => void
  onFeedbackLosSignal?: (signal: LosSignal, action: Exclude<LosFeedbackAction, 'accepted'>) => void
}

type BrainTab = 'notes' | 'files' | 'rag' | 'flashcards' | 'starmap' | 'diaries'
type EditorView = 'split' | 'edit' | 'preview'

const ALLOWED_EXTS = ['pdf', 'png', 'jpg', 'jpeg', 'doc', 'docx', 'txt', 'md', 'markdown']
const ALLOWED_FILE_ACCEPT = ALLOWED_EXTS.map((ext) => `.${ext}`).join(',')
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

interface SelectionPopover {
  text: string
  rect: { top: number; left: number; width: number; height: number; right: number; bottom: number }
  sourceType: 'note' | 'file' | 'manual'
  sourceId: number | null
  sourceTitle: string
  subjectTag: string
}

export function BrainPage({
  onToast,
  isActive = true,
  userSubjects,
  onAddSubject,
  losSignal = null,
  losCompanion,
  onExecuteLosSignal,
  onFeedbackLosSignal,
}: BrainPageProps) {
  const [tab, setTab] = useState<BrainTab>('notes')
  const [editorView, setEditorView] = useState<EditorView>('split')

  // Active companion for persona-aware RAG / Feynman / Diary
  const [activeAvatarId, setActiveAvatarId] = useState<TwinAvatarId>('a1')
  const [companionRev, setCompanionRev] = useState(0)
  const [companionVoice, setCompanionVoice] = useState(true)
  const activeCompanion = useMemo(
    () => resolveCompanion(activeAvatarId, loadCustomOcs()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeAvatarId, companionRev]
  )

  useEffect(() => {
    const onChanged = (e: Event) => {
      const id = (e as CustomEvent<{ avatarId?: TwinAvatarId }>).detail?.avatarId
      if (id) setActiveAvatarId(id)
      setCompanionRev((v) => v + 1)
    }
    window.addEventListener(COMPANION_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(COMPANION_CHANGED_EVENT, onChanged)
  }, [])

  const defaultSubject = useMemo(() => pickDefaultSubject(userSubjects), [userSubjects])
  const selectableSubjects = useMemo(() => buildSelectableSubjects(userSubjects), [userSubjects])

  // Files state
  const [files, setFiles] = useState<BrainFile[]>([])
  const [fileSubject, setFileSubject] = useState(() => pickDefaultSubject(userSubjects))
  const [fileFilterSubject, setFileFilterSubject] = useState('')
  const [selectedFile, setSelectedFile] = useState<BrainFile | null>(null)
  const [highlightChunkSeq, setHighlightChunkSeq] = useState<number | null>(null)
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

  // Selection-to-card / Selection-to-ask floating popover (Floating UI auto flip/shift)
  const [selPop, setSelPop] = useState<SelectionPopover | null>(null)
  const { refs: selRefs, floatingStyles: selFloatingStyles } = useFloating({
    open: Boolean(selPop),
    placement: 'top',
    whileElementsMounted: autoUpdate,
    middleware: [offset(10), flip({ padding: 12 }), shift({ padding: 12 })],
  })

  useEffect(() => {
    if (!selPop) {
      selRefs.setPositionReference(null)
      return
    }
    const r = selPop.rect
    selRefs.setPositionReference({
      getBoundingClientRect: () => ({
        x: r.left,
        y: r.top,
        top: r.top,
        left: r.left,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        toJSON: () => r,
      }),
    })
  }, [selPop, selRefs])

  // RAG state
  const [ragQuestion, setRagQuestion] = useState('')
  const [ragScope, setRagScope] = useState<'all' | 'file' | 'note'>('all')
  const [ragStreaming, setRagStreaming] = useState(false)
  const [ragAnswer, setRagAnswer] = useState('')
  const [ragCitations, setRagCitations] = useState<BrainCitation[]>([])
  const ragAbortRef = useRef<AbortController | null>(null)

  // Flashcards state (SM-2 + Keyboard + Feynman recall)
  const [cards, setCards] = useState<BrainFlashcard[]>([])
  const [allCardsForMap, setAllCardsForMap] = useState<BrainFlashcard[]>([])
  const [dueCount, setDueCount] = useState(0)
  const [dueOnly, setDueOnly] = useState(true)
  const [cardFront, setCardFront] = useState('')
  const [cardBack, setCardBack] = useState('')
  const [cardSubject, setCardSubject] = useState(() => pickDefaultSubject(userSubjects))

  useEffect(() => {
    if (!selectableSubjects.includes(fileSubject)) setFileSubject(defaultSubject)
  }, [defaultSubject, fileSubject, selectableSubjects])

  useEffect(() => {
    if (!selectableSubjects.includes(cardSubject)) setCardSubject(defaultSubject)
  }, [cardSubject, defaultSubject, selectableSubjects])
  const [cardSourceType, setCardSourceType] = useState<'manual' | 'file' | 'note'>('manual')
  const [cardSourceId, setCardSourceId] = useState<number | null>(null)
  const [showCardForm, setShowCardForm] = useState(false)
  const [cardViewMode, setCardViewMode] = useState<'stage' | 'list'>('stage')
  const [deletingCardId, setDeletingCardId] = useState<number | null>(null)
  const pendingSelectCardIdRef = useRef<number | null>(null)
  const [cardIndex, setCardIndex] = useState(0)
  const [cardFlipped, setCardFlipped] = useState(false)
  const [feynmanDraft, setFeynmanDraft] = useState('')
  const [showFeynmanBox, setShowFeynmanBox] = useState(false)
  const [draftingCardAi, setDraftingCardAi] = useState(false)
  const [feynmanAiBusy, setFeynmanAiBusy] = useState(false)
  const [feynmanAiResult, setFeynmanAiResult] = useState<{
    score: number
    suggested_quality: 1 | 3 | 4 | 5
    missed_points: string[]
    feedback: string
    ai_powered: boolean
  } | null>(null)

  // StarMap wrongs linkage
  const [wrongs, setWrongs] = useState<WrongQuestion[]>([])
  const [selectedStarId, setSelectedStarId] = useState<string | null>(null)
  const [hoveredStarId, setHoveredStarId] = useState<string | null>(null)

  // Diaries state
  const [diaries, setDiaries] = useState<BrainDiary[]>([])
  const [diaryDate, setDiaryDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [diaryMood, setDiaryMood] = useState('充实')
  const [diaryContent, setDiaryContent] = useState('')
  const [summarizingDiary, setSummarizingDiary] = useState(false)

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
    const [res, allRes] = await Promise.all([
      api.listFlashcards({ due_only: dueOnly, page: 1, page_size: 50 }),
      api.listFlashcards({ due_only: false, page: 1, page_size: 50 }),
    ])
    const items = res.items || []
    setCards(items)
    setAllCardsForMap(allRes.items || [])
    setDueCount(res.due_count ?? 0)
    const pendingId = pendingSelectCardIdRef.current
    if (pendingId !== null) {
      const foundIdx = items.findIndex((c) => c.id === pendingId)
      pendingSelectCardIdRef.current = null
      if (foundIdx >= 0) {
        setCardIndex(foundIdx)
      } else {
        setCardIndex((i) => (items.length === 0 ? 0 : Math.min(i, items.length - 1)))
      }
    } else {
      setCardIndex((i) => (items.length === 0 ? 0 : Math.min(i, items.length - 1)))
    }
    setCardFlipped(false)
    setFeynmanDraft('')
    setFeynmanAiResult(null)
  }, [dueOnly])

  const loadDiaries = useCallback(async () => {
    const res = await api.listBrainDiaries({ page: 1, page_size: 50 })
    setDiaries(res.items || [])
  }, [])

  const loadWrongsAndCompanion = useCallback(async () => {
    const [wRes, twinProf] = await Promise.all([
      api.listWrongs().catch(() => null),
      api.getTwinProfile().catch(() => null),
    ])
    if (wRes) setWrongs(wRes.items || [])
    if (twinProf?.avatar_id) setActiveAvatarId(twinProf.avatar_id)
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
    if (isActive) {
      void loadWrongsAndCompanion()
    }
  }, [isActive, loadWrongsAndCompanion])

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

  // Close selection popover on scroll or tab change
  useEffect(() => {
    setSelPop(null)
  }, [tab])

  const captureTextSelection = (
    e: React.MouseEvent,
    meta: { sourceType: 'note' | 'file'; sourceId: number | null; sourceTitle: string; subjectTag: string }
  ) => {
    const sel = window.getSelection()
    const raw = sel ? sel.toString().trim() : ''
    if (raw.length < 4 || raw.length > 800) {
      setSelPop(null)
      return
    }
    let rect = {
      top: e.clientY,
      left: e.clientX,
      right: e.clientX,
      bottom: e.clientY,
      width: 0,
      height: 0,
    }
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0).getBoundingClientRect()
      if (r.width > 0 || r.height > 0) {
        rect = {
          top: r.top,
          left: r.left,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        }
      }
    }
    setSelPop({
      text: raw,
      rect,
      sourceType: meta.sourceId ? meta.sourceType : 'manual',
      sourceId: meta.sourceId,
      sourceTitle: meta.sourceTitle,
      subjectTag: meta.subjectTag,
    })
  }

  async function handleSelectionToCard() {
    if (!selPop) return
    const snapshot = selPop
    const localDraft = buildFlashcardDraftFromSelection(snapshot.text, snapshot.sourceTitle)
    const subj = sanitizeSubjectName(snapshot.subjectTag) || defaultSubject
    setCardFront(localDraft.front)
    setCardBack(localDraft.back)
    setCardSubject(subj)
    setCardSourceType(snapshot.sourceType)
    setCardSourceId(snapshot.sourceId)
    setShowCardForm(true)
    setSelPop(null)
    setTab('flashcards')
    setDraftingCardAi(true)
    try {
      const res = await api.brainAiAssist({
        mode: 'flashcard_draft',
        text: snapshot.text,
        source_title: snapshot.sourceTitle,
        subject_tag: subj,
      })
      if (res.front) setCardFront(res.front)
      if (res.back) setCardBack(res.back)
      onToast(
        res.ai_powered
          ? 'AI 已将选中段落提炼为精准问答闪卡，核对后保存即可入队'
          : '已生成闪卡草稿（在设置配置 API 密钥后将由 AI 自动提炼精准问答）',
        'success'
      )
    } catch {
      onToast('已使用本地提取填充闪卡草稿', 'info')
    } finally {
      setDraftingCardAi(false)
    }
  }

  function handleSelectionAskCompanion() {
    if (!selPop) return
    const snippet = selPop.text.slice(0, 260)
    const question = `请帮我结合资料把这段内容讲透，并点出最容易考或最容易踩坑的地方：「${snippet}」`
    setRagQuestion(question)
    setSelPop(null)
    setTab('rag')
    void handleRagAsk(question)
  }

  async function handleUploadFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return
    setUploading(true)
    try {
      for (const file of Array.from(fileList)) {
        const dotIdx = file.name.lastIndexOf('.')
        const ext = dotIdx > 0 ? file.name.slice(dotIdx + 1).toLowerCase() : ''
        if (!ALLOWED_EXTS.includes(ext)) {
          onToast(`不支持的文件格式：${file.name}`, 'error')
          continue
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          onToast(`文件《${file.name}》超过 20MB 上限，已跳过`, 'error')
          continue
        }
        const created = await api.uploadBrainFile(file, fileSubject)
        onToast(`已上传《${created.title}》，正在整理内容`, 'success')
      }
      await loadFiles()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '上传失败', 'error')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleOpenFile(id: number, targetSeq?: number | null) {
    try {
      const detail = await api.getBrainFile(id)
      setSelectedFile(detail)
      setHighlightChunkSeq(typeof targetSeq === 'number' ? targetSeq : null)
      if (typeof targetSeq === 'number') {
        requestAnimationFrame(() => {
          document.getElementById(`brain-chunk-${id}-${targetSeq}`)?.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
          })
        })
      }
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
        onToast('笔记已保存', 'success')
      } else {
        const created = await api.createBrainNote({ title, content_md, tags })
        setActiveNote(created)
        setNoteDirty(false)
        onToast('新笔记已创建', 'success')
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

  async function handleRagAsk(questionOverride?: string) {
    const q = (questionOverride ?? ragQuestion).trim()
    if (!q || ragStreaming) return
    const ctrl = new AbortController()
    ragAbortRef.current = ctrl
    setRagStreaming(true)
    setRagAnswer('')
    setRagCitations([])
    try {
      let acc = ''
      const done = await api.brainChatStream(
        q,
        ragScope,
        {
          signal: ctrl.signal,
          onDelta: (t) => {
            acc += t
            setRagAnswer(acc)
          },
        },
        companionVoice
          ? {
              companion_name: activeCompanion.name,
              companion_style: `${activeCompanion.roleTitle}；${activeCompanion.archetype}`,
            }
          : undefined
      )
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

  async function handleJumpToCitation(c: BrainCitation) {
    if (c.source_type === 'note') {
      setTab('notes')
      await handleSelectNote(c.source_id)
      onToast(`已定位到笔记《${c.title}》`, 'info')
    } else {
      setTab('files')
      await handleOpenFile(c.source_id, c.seq)
      onToast(`已定位到资料《${c.title}》第 ${c.seq + 1} 段`, 'info')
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
        source_type: cardSourceType,
        ...(cardSourceType !== 'manual' && cardSourceId ? { source_id: cardSourceId } : {}),
      })
      setCardFront('')
      setCardBack('')
      setCardSourceType('manual')
      setCardSourceId(null)
      setShowCardForm(false)
      onToast('闪卡已创建并进入 SM-2 复习队列', 'success')
      await loadFlashcards()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建闪卡失败', 'error')
    }
  }

  async function handleReviewCard(id: number, quality: number) {
    try {
      const wasLastDue = dueOnly && cards.length === 1 && quality >= 3
      const updated = await api.reviewFlashcard(id, quality)
      setCardFlipped(false)
      setFeynmanDraft('')
      setFeynmanAiResult(null)
      onToast(
        wasLastDue
          ? `今日到期闪卡已全部通关！下次间隔 ${updated.interval_days} 天`
          : `已记录，${updated.interval_days} 天后再次复习`,
        'success'
      )
      if (wasLastDue) {
        triggerCelebration({ x: 0.54, y: 0.44, count: 44 })
        requestLosRefresh({ useAi: false, silent: true })
      }
      await loadFlashcards()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '评分失败', 'error')
    }
  }

  async function handleDeleteCard(id: number) {
    if (deletingCardId === id) return
    setDeletingCardId(id)
    try {
      await api.deleteFlashcard(id)
      await loadFlashcards()
      onToast('闪卡已删除', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败', 'error')
    } finally {
      setDeletingCardId(null)
    }
  }

  function handleJumpToCard(cardId: number) {
    const idxInQueue = cards.findIndex((c) => c.id === cardId)
    if (idxInQueue >= 0) {
      setCardIndex(idxInQueue)
      setCardFlipped(false)
      setFeynmanDraft('')
      setFeynmanAiResult(null)
      setCardViewMode('stage')
      return
    }
    pendingSelectCardIdRef.current = cardId
    setDueOnly(false)
    setCardViewMode('stage')
  }

  const currentCard = cards[cardIndex] || null

  // Keyboard-driven rapid flashcard review (Space to flip, 1/2/3/4 to rate)
  useEffect(() => {
    if (!isActive || tab !== 'flashcards' || cardViewMode !== 'stage' || showCardForm || !currentCard) return
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return
      if (e.code === 'Space') {
        e.preventDefault()
        setCardFlipped((v) => !v)
        return
      }
      if (!cardFlipped) return
      const keyMap: Record<string, number> = { '1': 1, '2': 3, '3': 4, '4': 5 }
      if (keyMap[e.key] !== undefined) {
        e.preventDefault()
        void handleReviewCard(currentCard.id, keyMap[e.key])
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, tab, cardViewMode, showCardForm, currentCard, cardFlipped])

  const feynmanEval = useMemo(() => {
    if (!cardFlipped || !currentCard || !feynmanDraft.trim()) return null
    return evaluateFeynmanRecall(feynmanDraft, currentCard.back)
  }, [cardFlipped, currentCard, feynmanDraft])

  // Knowledge StarMap data
  const starMap = useMemo(
    () => buildKnowledgeStarMap(notes, files, allCardsForMap, wrongs, Date.now(), userSubjects),
    [notes, files, allCardsForMap, wrongs, userSubjects]
  )
  const selectedStar: StarMapNode | null = useMemo(() => {
    if (starMap.nodes.length === 0) return null
    return starMap.nodes.find((n) => n.id === selectedStarId) || starMap.nodes[0]
  }, [starMap.nodes, selectedStarId])

  async function handleFeynmanAiReview() {
    if (!currentCard || !feynmanDraft.trim() || feynmanAiBusy) return
    setFeynmanAiBusy(true)
    try {
      const res = await api.brainAiAssist({
        mode: 'feynman_eval',
        front: currentCard.front,
        back: currentCard.back,
        attempt: feynmanDraft.trim(),
        companion_name: activeCompanion.name,
        companion_style: `${activeCompanion.roleTitle}；${activeCompanion.archetype}`,
      })
      setFeynmanAiResult({
        score: res.score ?? 75,
        suggested_quality: res.suggested_quality ?? 4,
        missed_points: res.missed_points || [],
        feedback: res.feedback || '',
        ai_powered: Boolean(res.ai_powered),
      })
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'AI 点评失败', 'error')
    } finally {
      setFeynmanAiBusy(false)
    }
  }

  async function handleGenerateDiaryDraft() {
    setSummarizingDiary(true)
    try {
      const res = await api.brainAiAssist({
        mode: 'diary_summary',
        companion_name: activeCompanion.name,
        companion_style: `${activeCompanion.roleTitle}；${activeCompanion.archetype}`,
      })
      if (res.suggested_mood) setDiaryMood(res.suggested_mood)
      if (res.content) {
        setDiaryContent((prev) => (prev.trim() ? `${prev.trim()}\n\n${res.content}` : res.content!))
      }
      onToast(
        res.ai_powered
          ? `${activeCompanion.name} 已结合你今天的真实记录完成 AI 复盘总结`
          : `已汇总今日战果（在设置填入 API 密钥后将由 AI 深度撰写复盘）`,
        'success'
      )
    } catch (err) {
      onToast(err instanceof Error ? err.message : '生成复盘失败', 'error')
    } finally {
      setSummarizingDiary(false)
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

  useEffect(() => {
    const onTourStep = (e: Event) => {
      const detail = (e as CustomEvent<{ nav?: string; stepId?: string }>).detail
      if (detail?.nav === 'brain' && detail?.stepId === 'brain-editor') {
        setTab('notes')
      }
    }
    window.addEventListener('xingye:tour-step', onTourStep)
    return () => window.removeEventListener('xingye:tour-step', onTourStep)
  }, [])

  useEffect(() => {
    const onLosDispatch = (e: Event) => {
      const detail = (e as CustomEvent<LosDispatchDetail>).detail
      if (!detail || detail.targetModule !== 'brain') return
      const p = detail.signal.action_payload || {}
      const targetTab = (typeof p.tab === 'string' ? p.tab : 'flashcards') as BrainTab
      setTab(targetTab)
      if (targetTab === 'flashcards') {
        setDueOnly(p.due_only !== false)
        void loadFlashcards()
        onToast(p.due_only === false ? '已为你打开闪卡复习库' : '已为你打开到期闪卡复习队列', 'success')
      } else if (targetTab === 'notes') {
        void loadNotes()
        const noteId = Number(p.note_id)
        if (Number.isFinite(noteId) && noteId > 0) {
          void handleSelectNote(noteId)
        }
        onToast('已为你打开学习笔记', 'success')
      } else if (targetTab === 'files') {
        void loadFiles()
        const fileId = Number(p.file_id)
        if (Number.isFinite(fileId) && fileId > 0) {
          void handleOpenFile(fileId)
        }
        onToast('已为你打开学习资料库', 'success')
      } else if (targetTab === 'diaries') {
        void loadDiaries()
        onToast('已为你打开学习日记', 'success')
      }
    }
    window.addEventListener(LOS_DISPATCH_EVENT, onLosDispatch)
    return () => window.removeEventListener(LOS_DISPATCH_EVENT, onLosDispatch)
  }, [loadDiaries, loadFiles, loadFlashcards, loadNotes, onToast])

  return (
    <div className="page-full" onMouseDown={() => setSelPop(null)}>
      {/* 划词悬浮工具条（Floating UI 自动避边防溢出 + Motion 弹簧弹出） */}
      <FloatingPortal>
        <AnimatePresence>
          {selPop && (
            <div
              ref={selRefs.setFloating}
              style={{ ...selFloatingStyles, zIndex: 980 }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <motion.div
                className="brain-selection-pop brain-selection-pop-floating"
                initial={{ opacity: 0, scale: 0.92, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94, y: 4 }}
                transition={SPRING_POP}
              >
                <button className="btn btn-primary btn-sm" style={{ padding: '5px 10px' }} onClick={handleSelectionToCard}>
                  <Layers size={12} /> 选中生成闪卡
                </button>
                <button className="btn btn-sm" style={{ padding: '5px 10px' }} onClick={handleSelectionAskCompanion}>
                  <Sparkles size={12} color={activeCompanion.accent} /> 让 {activeCompanion.name} 讲透
                </button>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </FloatingPortal>

      <div className="page-header">
        <div>
          <h1 className="page-title">学习智脑</h1>
          <p className="page-desc">划词即出闪卡 · 学伴陪读资料 · 知识星图全景复盘</p>
        </div>
        <div className="tabs" data-tour="brain-tabs">
          {(
            [
              ['notes', `笔记 (${notes.length})`, BookOpen],
              ['files', `资料库 (${files.length})`, FileText],
              ['rag', '学伴陪读', MessageSquare],
              ['flashcards', `闪卡${dueCount > 0 ? ` (${dueCount})` : ''}`, Layers],
              ['starmap', '知识星图', Sparkles],
              ['diaries', '日记', Calendar],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              className={`tab tab-motion ${tab === key ? 'active' : ''}`}
              onClick={() => setTab(key)}
            >
              {tab === key && (
                <motion.span
                  layoutId="brain-main-tab"
                  className="tab-active-bg"
                  transition={SPRING_SNAPPY}
                  aria-hidden="true"
                />
              )}
              <Icon size={13} className="tab-content" />
              <span className="tab-content">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* 智脑关联的 LOS 轻提示横幅 */}
      {losCompanion && onExecuteLosSignal && onFeedbackLosSignal && (
        <LosModuleBanner
          signal={losSignal}
          companion={losCompanion}
          onExecute={onExecuteLosSignal}
          onFeedback={onFeedbackLosSignal}
        />
      )}

      {/* TAB 1: Notion / Obsidian 风格笔记工坊（支持划词出卡/问学伴） */}
      {tab === 'notes' && (
        <div style={{ display: 'grid', gridTemplateColumns: '256px 1fr', gap: 16, flex: 1, minHeight: 0 }}>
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
                      {new Date(n.updated_at).toLocaleDateString()}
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

          <div className="card col" data-tour="brain-editor" style={{ minHeight: 0, padding: '16px 22px 14px', gap: 10 }}>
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
              placeholder="自由标签（逗号或空格分隔，例如：编程 二分查找 易错点）"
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
                  placeholder="开始记录想法、知识点、代码片段或数学公式…（在右侧预览区划词可一键生成闪卡或问学伴）"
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
                  onMouseUp={(e) =>
                    captureTextSelection(e, {
                      sourceType: 'note',
                      sourceId: activeNote?.id ?? null,
                      sourceTitle: noteTitle || '当前笔记',
                      subjectTag: activeNote?.tags?.[0] || defaultSubject,
                    })
                  }
                >
                  {noteContent.trim() ? (
                    <MarkdownView content={noteContent} />
                  ) : (
                    <div className="empty-state">在这里实时预览排版；鼠标划词即可生成闪卡或问学伴</div>
                  )}
                </div>
              )}
            </div>

            <div className="between" style={{ fontSize: 11.5, color: 'var(--text-muted)', paddingTop: 4 }}>
              <span>{noteContent.length} 字 · Ctrl+S 保存 · 预览区划词可一键生成闪卡</span>
              <span>{activeNote ? (noteDirty ? '有未保存修改' : '已保存') : '新笔记'}</span>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 资料库（支持切片划词出卡 + 引用高亮定位） */}
      {tab === 'files' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 440px', gap: 18, flex: 1, minHeight: 0 }}>
          <div className="card col" style={{ minHeight: 0 }}>
            <div className="between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <div className="row" style={{ gap: 8 }}>
                <span className="muted">上传归类：</span>
                <SubjectSelect
                  subjects={userSubjects}
                  value={fileSubject}
                  onChange={setFileSubject}
                  onAddSubject={onAddSubject}
                  width={142}
                />
              </div>
              <span className="muted" style={{ fontSize: 12 }}>
                新拖入或选择的资料将自动归入此科目
              </span>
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
                {uploading ? '正在上传整理…' : '拖入或点击上传学习资料'}
              </div>
              <div className="muted">支持 PDF、Word、Markdown (.md)、TXT 和图片，上传后可直接划词出卡或让学伴陪读</div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ALLOWED_FILE_ACCEPT}
                style={{ display: 'none' }}
                onChange={(e) => void handleUploadFiles(e.target.files)}
              />
            </div>

            <div
              className="between"
              style={{
                gap: 10,
                paddingTop: 6,
                borderTop: '1px solid var(--border-subtle)',
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                已上传资料 ({files.length})
              </span>
              <div className="row" style={{ gap: 8 }}>
                <span className="muted" style={{ fontSize: 12 }}>按科目筛选：</span>
                <SubjectSelect
                  subjects={userSubjects}
                  value={fileFilterSubject}
                  onChange={setFileFilterSubject}
                  includeAllOption
                  extraSubjects={files.map((f) => f.subject_tag)}
                  width={142}
                />
              </div>
            </div>

            <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 8 }}>
              {files.length === 0 ? (
                <div className="empty-state">
                  {fileFilterSubject
                    ? `「${fileFilterSubject}」下暂无资料，可切换右侧筛选或拖入新资料`
                    : '暂无资料，把技术讲义、Markdown 笔记、教材或真题 PDF 拖进来吧'}
                </div>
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
                          {f.parse_status === 'ok' ? '已就绪' : f.parse_status === 'parsing' ? '整理中' : '无法读取'}
                        </span>
                      </div>
                      <div className="muted" style={{ marginTop: 3 }}>
                        {/\.(?:md|markdown)$/i.test(f.title) ? 'MD' : f.file_type.toUpperCase()} · {new Date(f.created_at).toLocaleDateString()} · {f.summary || '解析中'}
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
              <span>内容预览（划词可一键出卡 / 问学伴）</span>
              {selectedFile && <span className="badge badge-gold">{selectedFile.chunks?.length || 0} 段</span>}
            </div>
            {!selectedFile ? (
              <div className="empty-state">选择左侧资料查看摘要与正文段落</div>
            ) : (
              <div
                className="col"
                style={{ flex: 1, overflowY: 'auto' }}
                onMouseUp={(e) =>
                  captureTextSelection(e, {
                    sourceType: 'file',
                    sourceId: selectedFile.id,
                    sourceTitle: selectedFile.title,
                    subjectTag: selectedFile.subject_tag || UNCATEGORIZED_SUBJECT,
                  })
                }
              >
                <div className="card-subtle">
                  <strong>{selectedFile.title}</strong>
                  <div className="muted" style={{ marginTop: 4 }}>{selectedFile.summary}</div>
                </div>
                {(selectedFile.chunks || []).map((c) => {
                  const isHl = highlightChunkSeq === c.seq
                  return (
                    <div
                      key={c.seq}
                      id={`brain-chunk-${selectedFile.id}-${c.seq}`}
                      className="card-subtle"
                      style={{
                        fontSize: 13,
                        borderColor: isHl ? 'var(--accent)' : undefined,
                        background: isHl ? 'var(--accent-soft)' : undefined,
                      }}
                    >
                      <div className="between" style={{ marginBottom: 4 }}>
                        <span className="muted">第 {c.seq + 1} 段</span>
                        {isHl && <span className="badge badge-gold">引用命中</span>}
                      </div>
                      {/\.(?:md|markdown)$/i.test(selectedFile.title) ? (
                        <MarkdownView content={c.content} />
                      ) : (
                        <div style={{ whiteSpace: 'pre-wrap' }}>{c.content}</div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: 学伴陪读资料问答（带引用一键定位原文） */}
      {tab === 'rag' && (
        <div className="card col" style={{ flex: 1, minHeight: 0 }}>
          <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div className="row" style={{ gap: 10 }}>
              <img
                src={activeCompanion.img}
                alt={activeCompanion.name}
                style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', objectPosition: 'center 15%', border: `1.5px solid ${activeCompanion.accent}` }}
              />
              <div>
                <strong style={{ fontSize: 13.5 }}>{activeCompanion.name} 陪读模式</strong>
                <div className="muted" style={{ fontSize: 11.5 }}>严格基于你的资料与笔记回答，点右侧出处可直达原文段落</div>
              </div>
            </div>
            <label className="row" style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={companionVoice}
                onChange={(e) => setCompanionVoice(e.target.checked)}
              />
              使用 {activeCompanion.name} 人设口吻讲解
            </label>
          </div>

          <div className="row">
            <select
              className="select"
              style={{ width: 155 }}
              value={ragScope}
              onChange={(e) => setRagScope(e.target.value as 'all' | 'file' | 'note')}
            >
              <option value="all">全部资料与笔记</option>
              <option value="file">仅上传资料</option>
              <option value="note">仅笔记</option>
            </select>
            <input
              className="input"
              placeholder={`向 ${activeCompanion.name} 提问你的资料与笔记…`}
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

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: 18, flex: 1, minHeight: 0 }}>
            <div className="card-subtle" style={{ position: 'relative', overflowY: 'auto', padding: 20 }}>
              <BorderBeam active={ragStreaming} borderRadius={12} durationSec={5.5} />
              {ragAnswer ? (
                <MarkdownView content={ragAnswer} />
              ) : (
                <div className="empty-state">
                  <MessageSquare size={26} color="var(--accent)" />
                  <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, color: 'var(--text-primary)' }}>
                    让 {activeCompanion.name} 陪你翻资料
                  </div>
                  <div className="muted">结合你上传的资料与笔记精准解答，并支持点击右侧引用直达原文</div>
                </div>
              )}
            </div>

            <div className="col" style={{ overflowY: 'auto' }}>
              <strong style={{ fontSize: 13.5 }}>参考出处（{ragCitations.length} · 点击定位原文）</strong>
              {ragCitations.length === 0 ? (
                <div className="muted">回答生成后将在此展示命中的原文片段</div>
              ) : (
                ragCitations.map((c, idx) => (
                  <button
                    key={`${c.source_type}-${c.source_id}-${c.seq}-${idx}`}
                    type="button"
                    className="card-subtle"
                    style={{
                      fontSize: 12.5,
                      textAlign: 'left',
                      cursor: 'pointer',
                      width: '100%',
                    }}
                    onClick={() => void handleJumpToCitation(c)}
                  >
                    <div className="between" style={{ marginBottom: 5 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <span className="badge badge-gold">[{idx + 1}] {c.source_type === 'file' ? '资料' : '笔记'}</span>
                        <strong>{c.title}</strong>
                      </div>
                      <span className="muted" style={{ fontSize: 11 }}>直达 →</span>
                    </div>
                    <div style={{ color: 'var(--text-secondary)', lineHeight: 1.5 }}>{c.snippet}</div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SM-2 闪卡舞台（键盘极速刷卡 + 费曼主动复述） */}
      {tab === 'flashcards' && (
        <div className="card col" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div className="row" style={{ gap: 12 }}>
              <span className="badge badge-gold">到期复习 {dueCount} 张</span>
              <label className="row" style={{ cursor: 'pointer', fontSize: 13, color: 'var(--text-secondary)' }}>
                <input type="checkbox" checked={dueOnly} onChange={(e) => setDueOnly(e.target.checked)} />
                仅看到期卡片
              </label>
              <label className="row" style={{ cursor: 'pointer', fontSize: 13, color: 'var(--text-secondary)' }}>
                <input type="checkbox" checked={showFeynmanBox} onChange={(e) => setShowFeynmanBox(e.target.checked)} />
                费曼复述模式
              </label>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {cardViewMode === 'stage' && (
                <span className="muted row" style={{ fontSize: 11.5, gap: 4 }}>
                  <Keyboard size={13} /> Space 翻面 · 1/2/3/4 极速评分
                </span>
              )}
              <button
                className={`btn btn-sm ${cardViewMode === 'list' ? 'btn-teal' : ''}`}
                onClick={() => setCardViewMode((m) => (m === 'stage' ? 'list' : 'stage'))}
                title="查看并管理全部闪卡，支持快速删除"
              >
                <List size={14} /> {cardViewMode === 'list' ? '返回刷卡' : `管理卡片 (${allCardsForMap.length})`}
              </button>
              <button className="btn btn-primary btn-sm" onClick={() => setShowCardForm((v) => !v)}>
                <Plus size={14} /> {showCardForm ? '收起新建' : '新建闪卡'}
              </button>
            </div>
          </div>

          <AnimatePresence initial={false}>
            {showCardForm && (
              <motion.div
                key="brain-card-form"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={TRANSITION_COLLAPSE}
                style={{ overflow: 'hidden', width: '100%' }}
              >
                <div className="card-subtle col" style={{ maxWidth: 680, width: '100%', margin: '0 auto 6px' }}>
                  <div className="between">
                    <strong>{draftingCardAi ? 'AI 正在提炼高质量问答闪卡…' : '新增复习闪卡'}</strong>
                    <SubjectSelect
                      subjects={userSubjects}
                      value={cardSubject}
                      onChange={setCardSubject}
                      onAddSubject={onAddSubject}
                      width={136}
                    />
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
                    placeholder="背面：写下答案或要点…"
                    value={cardBack}
                    onChange={(e) => setCardBack(e.target.value)}
                  />
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <button className="btn btn-sm" onClick={() => setShowCardForm(false)}>取消</button>
                    <button className="btn btn-primary btn-sm" onClick={() => void handleCreateCard()}>保存并入队</button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {cardViewMode === 'list' ? (
            allCardsForMap.length === 0 ? (
              <div className="empty-state" style={{ flex: 1 }}>
                <Layers size={28} color="var(--teal)" />
                <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, color: 'var(--text-primary)' }}>
                  还没有创建复习闪卡
                </div>
                <div className="muted">可在笔记/资料里划词一键生成，或点右上角「新建闪卡」</div>
              </div>
            ) : (
              <div className="flashcard-manage-list">
                {allCardsForMap.map((c) => {
                  const isDue = new Date(c.due_at).getTime() <= Date.now()
                  return (
                    <div key={c.id} className="flashcard-manage-item">
                      <div className="between" style={{ gap: 8 }}>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <span className="badge badge-gold">{c.subject_tag}</span>
                          {isDue ? (
                            <span className="badge badge-warning">待复习</span>
                          ) : (
                            <span className="muted" style={{ fontSize: 11 }}>
                              间隔 {c.interval_days} 天 · 已刷 {c.repetitions} 次
                            </span>
                          )}
                        </div>
                        <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                          <button
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '4px 8px' }}
                            onClick={() => handleJumpToCard(c.id)}
                          >
                            刷这张
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            style={{ color: 'var(--danger)', padding: '4px 8px' }}
                            disabled={deletingCardId === c.id}
                            onClick={() => void handleDeleteCard(c.id)}
                          >
                            <Trash2 size={13} /> {deletingCardId === c.id ? '删除中…' : '删除'}
                          </button>
                        </div>
                      </div>
                      <div className="flashcard-manage-front">{c.front}</div>
                      <div className="flashcard-manage-back">{c.back}</div>
                    </div>
                  )
                })}
              </div>
            )
          ) : !currentCard ? (
            <div className="empty-state" style={{ flex: 1 }}>
              <Layers size={28} color="var(--teal)" />
              <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, color: 'var(--text-primary)' }}>
                {dueOnly ? '今天到期的闪卡已经全部复习完毕' : '还没有创建复习闪卡'}
              </div>
              <div className="muted">可在笔记/资料里划词一键生成，或点右上角「新建闪卡」</div>
              {dueOnly && allCardsForMap.length > 0 && (
                <div className="row" style={{ gap: 8, marginTop: 10 }}>
                  <button className="btn btn-sm" onClick={() => setDueOnly(false)}>
                    刷全部 {allCardsForMap.length} 张闪卡
                  </button>
                  <button className="btn btn-teal btn-sm" onClick={() => setCardViewMode('list')}>
                    <List size={13} /> 管理 / 删除闪卡
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="col" style={{ alignItems: 'center', justifyContent: 'center', flex: 1, gap: 14, padding: '6px 0' }}>
              <div className="muted">
                第 {cardIndex + 1} / {cards.length} 张 · 下次间隔 {currentCard.interval_days} 天
              </div>

              <div className="flashcard-stage">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={currentCard.id}
                    initial={{ opacity: 0, x: 26, scale: 0.98 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: -26, scale: 0.98 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    style={{ perspective: 1200 }}
                  >
                    <motion.div
                      className="flashcard-3d-inner"
                      animate={{ rotateY: cardFlipped ? 180 : 0 }}
                      transition={SPRING_FLIP}
                      onClick={() => setCardFlipped((v) => !v)}
                    >
                      {/* 正面：问题面 */}
                      <div
                        className="flashcard-surface flashcard-face flashcard-face-front"
                        style={{ pointerEvents: cardFlipped ? 'none' : 'auto' }}
                      >
                        <div className="between">
                          <span className="badge badge-gold">{currentCard.subject_tag}</span>
                          <span className="row muted" style={{ fontSize: 12 }}>
                            <RotateCw size={12} /> 问题面（Space 翻转看答案）
                          </span>
                        </div>

                        <div style={{ margin: '20px 0', fontSize: 16 }}>
                          <MarkdownView content={currentCard.front} />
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

                      {/* 背面：答案面 */}
                      <div
                        className="flashcard-surface flashcard-face flashcard-face-back"
                        style={{ pointerEvents: cardFlipped ? 'auto' : 'none' }}
                      >
                        <div className="between">
                          <span className="badge badge-success">{currentCard.subject_tag} · 答案</span>
                          <span className="row muted" style={{ fontSize: 12 }}>
                            <RotateCw size={12} /> 答案面（Space 翻回）
                          </span>
                        </div>

                        <div style={{ margin: '20px 0', fontSize: 16 }}>
                          <MarkdownView content={currentCard.back} />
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
                    </motion.div>
                  </motion.div>
                </AnimatePresence>
              </div>

              {showFeynmanBox && !cardFlipped && (
                <div className="card-subtle col" style={{ maxWidth: 640, width: '100%', gap: 8 }}>
                  <div className="muted" style={{ fontSize: 12 }}>
                    费曼复述：不看背面，先用自己的话敲出核心要点（翻面后自动核对遗漏关键词）
                  </div>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 68 }}
                    placeholder="用自己的话讲给学伴听…"
                    value={feynmanDraft}
                    onChange={(e) => setFeynmanDraft(e.target.value)}
                  />
                </div>
              )}

              {(feynmanAiResult || feynmanEval) && (
                <div
                  className="card-subtle col"
                  style={{
                    maxWidth: 640,
                    width: '100%',
                    gap: 8,
                    borderColor: activeCompanion.accent,
                    background: 'var(--accent-soft)',
                  }}
                >
                  <div className="between" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <strong style={{ fontSize: 13 }}>
                      {feynmanAiResult
                        ? `${activeCompanion.name} · AI 语义理解度 ${feynmanAiResult.score}%`
                        : `${activeCompanion.name} · 关键词速览 ${feynmanEval?.coveragePct ?? 0}%`}
                    </strong>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="badge badge-gold">
                        建议评分：{feynmanAiResult ? feynmanAiResult.suggested_quality : feynmanEval?.suggestedQuality}
                      </span>
                      {!feynmanAiResult && (
                        <button
                          className="btn btn-primary btn-sm"
                          disabled={feynmanAiBusy}
                          onClick={() => void handleFeynmanAiReview()}
                        >
                          <Sparkles size={12} /> {feynmanAiBusy ? 'AI 点评中…' : 'AI 语义深度点评'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                    {feynmanAiResult ? feynmanAiResult.feedback : feynmanEval?.verdict}
                  </div>
                  {(feynmanAiResult ? feynmanAiResult.missed_points : feynmanEval?.missedKeywords || []).length > 0 && (
                    <div className="chips" style={{ gap: 5 }}>
                      <span className="muted" style={{ fontSize: 11.5 }}>建议补强：</span>
                      {(feynmanAiResult ? feynmanAiResult.missed_points : feynmanEval?.missedKeywords || []).map((kw) => (
                        <span key={kw} className="badge badge-warning" style={{ fontSize: 11 }}>{kw}</span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {cardFlipped ? (
                <div className="row" style={{ gap: 10 }}>
                  {[
                    { keyHint: '1', q: 1, label: '忘了', cls: 'btn-danger' },
                    { keyHint: '2', q: 3, label: '吃力', cls: '' },
                    { keyHint: '3', q: 4, label: '记得', cls: 'btn-teal' },
                    { keyHint: '4', q: 5, label: '秒答', cls: 'btn-primary' },
                  ].map((opt) => (
                    <button
                      key={opt.q}
                      className={`btn ${opt.cls}`}
                      onClick={() => void handleReviewCard(currentCard.id, opt.q)}
                    >
                      [{opt.keyHint}] {opt.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="row">
                  <button className="btn btn-sm" disabled={cardIndex <= 0} onClick={() => { setCardIndex((i) => i - 1); setCardFlipped(false); setFeynmanDraft(''); setFeynmanAiResult(null) }}>
                    上一张
                  </button>
                  <button className="btn btn-primary" onClick={() => setCardFlipped(true)}>
                    翻转查看答案（Space）
                  </button>
                  <button className="btn btn-sm" disabled={cardIndex >= cards.length - 1} onClick={() => { setCardIndex((i) => i + 1); setCardFlipped(false); setFeynmanDraft(''); setFeynmanAiResult(null) }}>
                    下一张
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: 星页知识星图（手绘银河 × 星体贴纸 × 跨模块全景联动） */}
      {tab === 'starmap' && (() => {
        const activeFocusId = hoveredStarId || selectedStar?.id || null
        const selectedPlanet = selectedStar ? resolveStarMapPlanet(selectedStar.planetId) : null
        return (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: 18, flex: 1, minHeight: 0 }}>
          <div className="card col" style={{ minHeight: 0, padding: 14, gap: 10 }}>
            <div className="between">
              <div>
                <strong style={{ fontFamily: 'var(--font-serif)', fontSize: 16 }}>星页 · 知识星图</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  鎏金星盘=核心主科 · 星体大小=沉淀体量 · 琥珀呼吸环=有待复习闪卡或错题 · 点击星体查看详情
                </div>
              </div>
              <span className="badge badge-gold">{starMap.nodes.length} 个知识星域</span>
            </div>

            {starMap.nodes.length === 0 ? (
              <div className="starmap-canvas starmap-empty-canvas">
                <img src={GALAXY_BG_URL} alt="" className="starmap-empty-bg" />
                <div className="starmap-empty-overlay">
                  <img
                    src={resolveStarMapPlanet('sun-core').image}
                    alt="鎏金星盘"
                    style={{ width: 92, height: 92, objectFit: 'contain', filter: 'drop-shadow(0 0 18px rgba(245,203,117,0.4))' }}
                  />
                  <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, fontWeight: 600, color: '#faf3e4' }}>
                    星图等待点亮
                  </div>
                  <div style={{ fontSize: 12.5, color: 'rgba(243, 237, 226, 0.78)', maxWidth: 340, textAlign: 'center', lineHeight: 1.6 }}>
                    写第一篇笔记、上传一份资料或收入一道错题，你的专属知识星系就会缓缓亮起
                  </div>
                </div>
              </div>
            ) : (
              <div className="starmap-canvas">
                <svg viewBox="0 0 800 440" style={{ width: '100%', height: '100%', display: 'block' }}>
                  <defs>
                    <clipPath id="starmap-frame-clip">
                      <rect width="800" height="440" rx="14" />
                    </clipPath>
                    <radialGradient id="starmap-vignette" cx="50%" cy="50%" r="68%">
                      <stop offset="0%" stopColor="#090e1d" stopOpacity="0.04" />
                      <stop offset="72%" stopColor="#080c19" stopOpacity="0.18" />
                      <stop offset="100%" stopColor="#050812" stopOpacity="0.56" />
                    </radialGradient>
                    <radialGradient id="starmap-core-aura" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#f5cb75" stopOpacity="0.24" />
                      <stop offset="55%" stopColor="#f5cb75" stopOpacity="0.06" />
                      <stop offset="100%" stopColor="#f5cb75" stopOpacity="0" />
                    </radialGradient>
                    <filter id="starmap-line-glow" x="-20%" y="-20%" width="140%" height="140%">
                      <feGaussianBlur stdDeviation="2.2" result="blur" />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                  </defs>

                  <g clipPath="url(#starmap-frame-clip)">
                    {/* 手绘水彩银河星云底图 */}
                    <image
                      href={GALAXY_BG_URL}
                      x="0"
                      y="0"
                      width="800"
                      height="440"
                      preserveAspectRatio="xMidYMid slice"
                    />
                    {/* 柔和暗角晕影，增强星体与铭牌对比度 */}
                    <rect width="800" height="440" fill="url(#starmap-vignette)" />

                    {/* 中心星盘微光基底 */}
                    <circle cx="400" cy="220" r="96" fill="url(#starmap-core-aura)" />

                    {/* 典雅鎏金星轨与方位刻度 */}
                    <ellipse
                      cx="400"
                      cy="220"
                      rx="232"
                      ry="132"
                      fill="none"
                      stroke="rgba(245, 209, 140, 0.22)"
                      strokeWidth="1"
                      strokeDasharray="4 7"
                    />
                    {starMap.nodes.length > 8 && (
                      <ellipse
                        cx="400"
                        cy="220"
                        rx="330"
                        ry="152"
                        fill="none"
                        stroke="rgba(166, 198, 240, 0.16)"
                        strokeWidth="1"
                        strokeDasharray="3 8"
                      />
                    )}
                    {/* 四个罗盘星点装饰 */}
                    {[
                      [400, 88],
                      [400, 352],
                      [168, 220],
                      [632, 220],
                    ].map(([tx, ty], i) => (
                      <path
                        key={i}
                        d={`M ${tx} ${ty - 3.5} L ${tx + 2.2} ${ty} L ${tx} ${ty + 3.5} L ${tx - 2.2} ${ty} Z`}
                        fill="rgba(248, 223, 168, 0.38)"
                      />
                    ))}

                    {/* 关联星轨连线 */}
                    {starMap.edges.map((e, i) => {
                      const a = starMap.nodes.find((n) => n.id === e.from)
                      const b = starMap.nodes.find((n) => n.id === e.to)
                      if (!a || !b) return null
                      const isLit = activeFocusId !== null && (e.from === activeFocusId || e.to === activeFocusId)
                      return (
                        <line
                          key={`${e.from}-${e.to}-${i}`}
                          x1={a.x}
                          y1={a.y}
                          x2={b.x}
                          y2={b.y}
                          stroke={isLit ? 'rgba(255, 227, 165, 0.72)' : 'rgba(238, 206, 148, 0.24)'}
                          strokeWidth={isLit ? 1.5 + e.strength * 0.45 : 0.9 + e.strength * 0.35}
                          strokeDasharray={isLit ? undefined : '2 4'}
                          filter={isLit ? 'url(#starmap-line-glow)' : undefined}
                          className="starmap-edge"
                        />
                      )
                    })}

                    {/* 手绘星体贴纸节点（无 CSS transform 动画，保持高分贴图锐利不发糊） */}
                    {starMap.nodes.map((node) => {
                      const planet = resolveStarMapPlanet(node.planetId)
                      const isSelected = selectedStar?.id === node.id
                      const isHovered = hoveredStarId === node.id
                      const spriteSize = node.isCenter
                        ? Math.round(98 + (node.radius - 16) * 1.1)
                        : Math.round(68 + (node.radius - 16) * 1.1)
                      const half = spriteSize / 2
                      const ringR = Math.round(spriteSize * planet.ringScale)
                      const circum = 2 * Math.PI * ringR
                      const masteryArc = Math.max(0.08, Math.min(1, node.mastery)) * circum
                      const pillW = estimateStarPillWidth(node.label, node.needsAttention)
                      const pillH = 31
                      const labelTop = Math.round(spriteSize * planet.labelOffsetRatio) + 4
                      const shownLabel = formatStarLabel(node.label)
                      const pct = Math.round(node.mastery * 100)
                      const reticleR = ringR + 6

                      return (
                        <g
                          key={node.id}
                          transform={`translate(${node.x}, ${node.y})`}
                          className="starmap-node"
                          role="button"
                          tabIndex={0}
                          aria-label={`${node.label}星域，掌握度 ${pct}%`}
                          onClick={() => setSelectedStarId(node.id)}
                          onMouseEnter={() => setHoveredStarId(node.id)}
                          onMouseLeave={() => setHoveredStarId((prev) => (prev === node.id ? null : prev))}
                          onKeyDown={(ev) => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                              ev.preventDefault()
                              setSelectedStarId(node.id)
                            }
                          }}
                        >
                          {/* 贴纸背后的柔和氛围背光（仅 opacity 过渡，不触发模糊光栅化） */}
                          <circle
                            r={ringR + 9}
                            fill={node.needsAttention ? '#f1b35c' : planet.accent}
                            fillOpacity={isSelected ? 0.24 : isHovered ? 0.19 : 0.1}
                            className="starmap-aura"
                          />

                          {/* 待复习琥珀呼吸环（纯 opacity 动画） */}
                          {node.needsAttention && (
                            <circle
                              r={ringR + 5}
                              fill="none"
                              stroke="rgba(245, 186, 98, 0.78)"
                              strokeWidth="1.6"
                              strokeDasharray="5 4"
                              className="starmap-pulse"
                            />
                          )}

                          {/* 掌握度细轨道弧（置于星体贴纸后层，不切割手绘星环） */}
                          <circle
                            r={ringR}
                            fill="none"
                            stroke="rgba(255, 246, 228, 0.14)"
                            strokeWidth="1.4"
                          />
                          <circle
                            r={ringR}
                            fill="none"
                            stroke={node.mastery >= 0.8 ? '#63ccb9' : planet.accent}
                            strokeOpacity={isSelected || isHovered ? 0.92 : 0.54}
                            strokeWidth={isSelected ? '2.2' : '1.7'}
                            strokeLinecap="round"
                            strokeDasharray={`${masteryArc.toFixed(1)} ${circum.toFixed(1)}`}
                            transform="rotate(-90)"
                            className="starmap-aura"
                          />

                          {/* 选中态星盘罗盘准星（四向鎏金菱标） */}
                          {isSelected && (
                            <g>
                              <circle
                                r={reticleR}
                                fill="none"
                                stroke="rgba(255, 241, 206, 0.72)"
                                strokeWidth="1.2"
                                strokeDasharray="2 5"
                              />
                              {[
                                [0, -reticleR],
                                [0, reticleR],
                                [-reticleR, 0],
                                [reticleR, 0],
                              ].map(([dx, dy], idx) => (
                                <path
                                  key={idx}
                                  d={`M ${dx} ${dy - 3.6} L ${dx + 2.6} ${dy} L ${dx} ${dy + 3.6} L ${dx - 2.6} ${dy} Z`}
                                  fill="#fff2cf"
                                />
                              ))}
                            </g>
                          )}

                          {/* 手绘透明底星体贴纸本体 */}
                          <image
                            href={planet.image}
                            x={-half}
                            y={-half}
                            width={spriteSize}
                            height={spriteSize}
                            preserveAspectRatio="xMidYMid meet"
                          />

                          {/* 星体下方深蓝微透铭牌胶囊 */}
                          <g transform={`translate(0, ${labelTop})`}>
                            <rect
                              x={-pillW / 2}
                              y={0}
                              width={pillW}
                              height={pillH}
                              rx={9}
                              fill={isSelected ? 'rgba(13, 21, 42, 0.88)' : 'rgba(9, 14, 28, 0.74)'}
                              stroke={
                                isSelected
                                  ? 'rgba(255, 236, 189, 0.82)'
                                  : isHovered
                                    ? 'rgba(245, 214, 152, 0.55)'
                                    : 'rgba(232, 210, 168, 0.24)'
                              }
                              strokeWidth={isSelected ? '1.2' : '0.9'}
                            />
                            <text
                              y={13.5}
                              textAnchor="middle"
                              fill="#faf3e6"
                              fontSize="11.5"
                              fontWeight={isSelected ? '700' : '600'}
                            >
                              {shownLabel}
                            </text>
                            <text
                              y={25.5}
                              textAnchor="middle"
                              fill={node.needsAttention ? '#f5c273' : 'rgba(229, 236, 250, 0.74)'}
                              fontSize="9.5"
                              fontWeight={node.needsAttention ? '600' : '500'}
                            >
                              {node.needsAttention ? `掌握 ${pct}% · 待复习` : `掌握 ${pct}%`}
                            </text>
                          </g>
                        </g>
                      )
                    })}
                  </g>
                </svg>
              </div>
            )}
          </div>

          <div className="card col" style={{ minHeight: 0, overflowY: 'auto' }}>
            <div className="card-title">
              <span className="row" style={{ gap: 8, alignItems: 'center' }}>
                {selectedPlanet && (
                  <img
                    src={selectedPlanet.image}
                    alt={selectedPlanet.name}
                    className="starmap-detail-emblem"
                  />
                )}
                <span className="col" style={{ gap: 1 }}>
                  <span>{selectedStar ? `星域 · ${selectedStar.label}` : '星域详情'}</span>
                  {selectedPlanet && selectedStar && (
                    <span className="muted" style={{ fontSize: 11, fontWeight: 400 }}>
                      {selectedPlanet.name} · {selectedStar.isCenter ? '核心主星' : selectedPlanet.subtitle}
                    </span>
                  )}
                </span>
              </span>
              {selectedStar && (
                <span className={`badge ${selectedStar.needsAttention ? 'badge-warning' : 'badge-success'}`}>
                  掌握度 {Math.round(selectedStar.mastery * 100)}%
                </span>
              )}
            </div>
            {!selectedStar ? (
              <div className="empty-state">点击左侧星图节点查看联动内容</div>
            ) : (
              <div className="col" style={{ gap: 10 }}>
                <div className="grid-2" style={{ gap: 8 }}>
                  <div className="card-subtle" style={{ padding: '8px 10px' }}>
                    <div className="muted" style={{ fontSize: 11 }}>笔记 / 资料</div>
                    <strong>{selectedStar.counts.notes} 篇 / {selectedStar.counts.files} 份</strong>
                  </div>
                  <div className="card-subtle" style={{ padding: '8px 10px' }}>
                    <div className="muted" style={{ fontSize: 11 }}>到期闪卡 / 待攻错题</div>
                    <strong style={{ color: selectedStar.needsAttention ? 'var(--warning)' : 'var(--teal)' }}>
                      {selectedStar.counts.dueCards} 张 / {selectedStar.counts.wrongs} 道
                    </strong>
                  </div>
                </div>

                {selectedStar.noteIds.length > 0 && (
                  <div className="col" style={{ gap: 6 }}>
                    <div className="muted" style={{ fontSize: 12 }}>关联笔记</div>
                    {notes
                      .filter((n) => selectedStar.noteIds.includes(n.id))
                      .map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          className="card-subtle between"
                          style={{ cursor: 'pointer', textAlign: 'left', width: '100%' }}
                          onClick={() => {
                            setTab('notes')
                            void handleSelectNote(n.id)
                          }}
                        >
                          <strong style={{ fontSize: 12.5 }}>{n.title}</strong>
                          <span className="muted" style={{ fontSize: 11 }}>打开 →</span>
                        </button>
                      ))}
                  </div>
                )}

                {selectedStar.fileIds.length > 0 && (
                  <div className="col" style={{ gap: 6 }}>
                    <div className="muted" style={{ fontSize: 12 }}>关联资料</div>
                    {files
                      .filter((f) => selectedStar.fileIds.includes(f.id))
                      .map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className="card-subtle between"
                          style={{ cursor: 'pointer', textAlign: 'left', width: '100%' }}
                          onClick={() => {
                            setTab('files')
                            void handleOpenFile(f.id)
                          }}
                        >
                          <strong style={{ fontSize: 12.5 }}>{f.title}</strong>
                          <span className="muted" style={{ fontSize: 11 }}>查看 →</span>
                        </button>
                      ))}
                  </div>
                )}

                {selectedStar.counts.dueCards > 0 && (
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      setDueOnly(true)
                      setTab('flashcards')
                    }}
                  >
                    <Layers size={13} /> 立刻复习这 {selectedStar.counts.dueCards} 张到期闪卡
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        )
      })()}

      {/* TAB 6: 学习日记（一键汇总今日战果 + 学伴批注） */}
      {tab === 'diaries' && (
        <div style={{ display: 'grid', gridTemplateColumns: '390px 1fr', gap: 18, flex: 1, minHeight: 0 }}>
          <div className="card col">
            <div className="between">
              <strong style={{ fontSize: 15 }}>写一篇今日复盘</strong>
              <button
                className="btn btn-sm"
                disabled={summarizingDiary}
                onClick={() => void handleGenerateDiaryDraft()}
              >
                <Sparkles size={13} color="var(--accent)" />
                {summarizingDiary ? 'AI 总结中…' : 'AI 一键总结今日战果'}
              </button>
            </div>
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
              placeholder="点击上方「一键汇总今日战果」自动拉取今日专注与知识库进度，再补两句心得…"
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
                    <div style={{ whiteSpace: 'pre-wrap', color: 'var(--text-primary)', lineHeight: 1.65 }}>
                      {d.content}
                    </div>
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
