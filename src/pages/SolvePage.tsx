import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BookmarkPlus,
  Check,
  Code2,
  Compass,
  History,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  Scissors,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { motion } from 'motion/react'
import { api, KaroApiError } from '../api/client'
import { type CompanionBrief, LosModuleBanner } from '../components/LosDispatchUI'
import { BorderBeam, triggerCelebration } from '../components/MagicEffects'
import { MarkdownView } from '../components/MarkdownView'
import { SubjectSelect } from '../components/SubjectSelect'
import { COMPANION_CHANGED_EVENT, loadCustomOcs, resolveCompanion } from '../constants/companions'
import { LOS_DISPATCH_EVENT, type LosDispatchDetail, requestLosRefresh } from '../constants/losDispatch'
import { EASE_SMOOTH, SPRING_SNAPPY } from '../constants/motion'
import {
  buildSelectableSubjects,
  isCodingSubject,
  pickDefaultSubject,
} from '../constants/subjects'
import type {
  LosFeedbackAction,
  LosSignal,
  SolveHintResult,
  SolveSessionDetail,
  SolveVariantItem,
  TwinAvatarId,
  WrongQuestion,
} from '../types/api'

interface SolvePageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  isActive?: boolean
  pendingSnipDataUrl?: string | null
  onConsumePendingSnip?: () => void
  userSubjects: string[]
  onAddSubject: (rawName: string) => string | null
  losSignal?: LosSignal | null
  losCompanion?: CompanionBrief
  onExecuteLosSignal?: (signal: LosSignal) => void
  onFeedbackLosSignal?: (signal: LosSignal, action: Exclude<LosFeedbackAction, 'accepted'>) => void
}

function dataUrlToPngFile(dataUrl: string, filename = 'snip.png'): File {
  const [header, b64] = dataUrl.split(',')
  const mime = /data:([^;]+);/.exec(header)?.[1] || 'image/png'
  const bin = atob(b64 || '')
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new File([bytes], filename, { type: mime })
}

export function SolvePage({
  onToast,
  isActive = true,
  pendingSnipDataUrl = null,
  onConsumePendingSnip,
  userSubjects,
  onAddSubject,
  losSignal = null,
  losCompanion,
  onExecuteLosSignal,
  onFeedbackLosSignal,
}: SolvePageProps) {
  const [tab, setTab] = useState<'solve' | 'wrongs' | 'history'>('solve')
  const [solveMode, setSolveMode] = useState<'direct' | 'socratic'>('direct')

  // Active companion for persona-flavored hints & reviews
  const [activeAvatarId, setActiveAvatarId] = useState<TwinAvatarId>('a1')
  const [companionRev, setCompanionRev] = useState(0)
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

  const defaultSubject = useMemo(() => pickDefaultSubject(userSubjects, '编程'), [userSubjects])
  const selectableSubjects = useMemo(() => buildSelectableSubjects(userSubjects), [userSubjects])
  const [subject, setSubject] = useState(() => pickDefaultSubject(userSubjects, '编程'))
  const codingMode = isCodingSubject(subject)
  const [questionText, setQuestionText] = useState('')
  const [source, setSource] = useState<'manual' | 'photo'>('manual')
  const [imageUrl, setImageUrl] = useState<string | undefined>(undefined)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [uncertain, setUncertain] = useState<string[]>([])
  const [ocrBusy, setOcrBusy] = useState(false)

  // Direct full-solution state
  const [streaming, setStreaming] = useState(false)
  const [streamText, setStreamText] = useState('')
  const [detail, setDetail] = useState<SolveSessionDetail | null>(null)
  const [wrongReasonDraft, setWrongReasonDraft] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const imgInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!detail && !selectableSubjects.includes(subject)) {
      setSubject(defaultSubject)
    }
  }, [defaultSubject, detail, selectableSubjects, subject])

  // Socratic guided hint state (SLV-07)
  const [hintSteps, setHintSteps] = useState<SolveHintResult[]>([])
  const [stuckDraft, setStuckDraft] = useState('')
  const [hintBusy, setHintBusy] = useState(false)

  // Solve history state (SLV-06)
  const [historyItems, setHistoryItems] = useState<SolveSessionDetail[]>([])
  const [historyFilterSubject, setHistoryFilterSubject] = useState('')

  // Wrongs & Variants state (SLV-04/05/08)
  const [wrongs, setWrongs] = useState<WrongQuestion[]>([])
  const [filterSubject, setFilterSubject] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [editingReasonId, setEditingReasonId] = useState<number | null>(null)
  const [editingReasonText, setEditingReasonText] = useState('')
  const [variantsByWrongId, setVariantsByWrongId] = useState<Record<number, SolveVariantItem[]>>({})
  const [loadingVariantId, setLoadingVariantId] = useState<number | null>(null)
  const [revealedVariants, setRevealedVariants] = useState<Record<string, { hint?: boolean; answer?: boolean }>>({})

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  const loadWrongs = useCallback(async () => {
    try {
      const res = await api.listWrongs({
        subject_tag: filterSubject || undefined,
        review_status: filterStatus || undefined,
      })
      setWrongs(res.items || [])
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载错题本失败', 'error')
    }
  }, [filterStatus, filterSubject, onToast])

  const loadHistory = useCallback(async () => {
    try {
      const res = await api.listSolveSessions({
        subject_tag: historyFilterSubject || undefined,
        page: 1,
        page_size: 30,
      })
      setHistoryItems(res.items || [])
    } catch {
      // ignore initial load error
    }
  }, [historyFilterSubject])

  useEffect(() => {
    void loadWrongs()
  }, [loadWrongs])

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  useEffect(() => {
    if (isActive) {
      void api.getTwinProfile().then((p) => {
        if (p?.avatar_id) setActiveAvatarId(p.avatar_id)
      }).catch(() => undefined)
    }
  }, [isActive])

  const handleOcrFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return
      setTab('solve')
      setOcrBusy(true)
      const localObjUrl = URL.createObjectURL(file)
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev)
        return localObjUrl
      })
      try {
        const res = await api.solveOcr(file, subject)
        setQuestionText(res.question_text || '')
        setImageUrl(res.image_url)
        setUncertain(res.uncertain_segments || [])
        setSource('photo')
        setHintSteps([])
        onToast('图片识题完成，可微调题干后开始推导或引导', 'success')
      } catch (err) {
        onToast(err instanceof Error ? err.message : '图片识题失败', 'error')
      } finally {
        setOcrBusy(false)
        if (imgInputRef.current) imgInputRef.current.value = ''
      }
    },
    [onToast, subject]
  )

  // Consume global screen-snip image (Ctrl+Shift+Q)
  useEffect(() => {
    if (!pendingSnipDataUrl) return
    const file = dataUrlToPngFile(pendingSnipDataUrl, `snip-${Date.now()}.png`)
    onConsumePendingSnip?.()
    void handleOcrFile(file)
  }, [pendingSnipDataUrl, onConsumePendingSnip, handleOcrFile])

  useEffect(() => {
    if (!isActive || tab !== 'solve') return
    const onWindowPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items
      if (!items) return
      const imgItem = Array.from(items).find((i) => i.type.startsWith('image/'))
      if (imgItem) {
        const f = imgItem.getAsFile()
        if (f) {
          e.preventDefault()
          void handleOcrFile(f)
        }
      }
    }
    window.addEventListener('paste', onWindowPaste)
    return () => window.removeEventListener('paste', onWindowPaste)
  }, [isActive, tab, handleOcrFile])

  function clearQuestion() {
    setQuestionText('')
    setImageUrl(undefined)
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
    setUncertain([])
    setSource('manual')
    setHintSteps([])
    setStuckDraft('')
  }

  async function handleSolve() {
    const q = questionText.trim()
    if (!q || streaming) return

    setSolveMode('direct')
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setStreaming(true)
    setStreamText('')
    setDetail(null)

    try {
      let acc = ''
      const done = await api.solveStream(
        {
          source,
          subject_tag: subject,
          question_text: q,
          ...(imageUrl ? { image_url: imageUrl } : {}),
        },
        {
          signal: ctrl.signal,
          onDelta: (chunk) => {
            acc += chunk
            setStreamText(acc)
          },
        }
      )
      const sessionDetail = await api.getSolveSession(done.session_id)
      setDetail(sessionDetail)
      void loadHistory()
      onToast('分步推导已完成', 'success')
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        onToast(err instanceof Error ? err.message : '求解失败', 'error')
      } else {
        onToast('已中止求解', 'info')
      }
    } finally {
      abortRef.current = null
      setStreaming(false)
    }
  }

  async function handleRequestHint(stepOverride?: number) {
    const q = questionText.trim()
    if (!q || hintBusy) return
    const nextStep = stepOverride ?? Math.min(3, hintSteps.length + 1)
    setSolveMode('socratic')
    setHintBusy(true)
    try {
      const res = await api.getSolveHint({
        question_text: q,
        subject_tag: subject,
        step: nextStep,
        stuck_point: stuckDraft.trim() || undefined,
        companion_name: activeCompanion.name,
        companion_style: `${activeCompanion.roleTitle}；${activeCompanion.archetype}`,
      })
      setHintSteps((prev) => {
        const filtered = prev.filter((item) => item.step !== res.step)
        return [...filtered, res].sort((a, b) => a.step - b.step)
      })
      setStuckDraft('')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '获取引导提示失败', 'error')
    } finally {
      setHintBusy(false)
    }
  }

  async function handleAddWrong() {
    if (!detail) return
    try {
      await api.createWrong(detail.id, wrongReasonDraft.trim())
      setWrongReasonDraft('')
      onToast('已一键收录进错题本', 'success')
      await loadWrongs()
    } catch (err) {
      if (err instanceof KaroApiError && err.code === 'WRONG_DUPLICATE') {
        onToast('这道题已经在错题本里了', 'info')
      } else {
        onToast(err instanceof Error ? err.message : '收录失败', 'error')
      }
    }
  }

  async function handleCreateFlashcardFromSolve(
    qText: string,
    answerText: string,
    subjectTag: string,
    wrongReason?: string
  ) {
    const front = qText.trim().slice(0, 420)
    const back = [
      wrongReason ? `**避坑错因**：${wrongReason}` : '',
      `**核心解法/结论**：\n${answerText.trim()}`,
    ]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 4800)

    try {
      await api.createFlashcard({
        front,
        back,
        subject_tag: subjectTag || '未分类',
        source_type: 'manual',
      })
      onToast('已提炼为「避坑闪卡」，自动加入智脑 SM-2 复习队列', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建闪卡失败', 'error')
    }
  }

  async function handleGenerateVariants(wrongId: number) {
    setLoadingVariantId(wrongId)
    try {
      const res = await api.getSolveVariants(wrongId, 2)
      setVariantsByWrongId((prev) => ({ ...prev, [wrongId]: res.items || [] }))
      onToast(`已生成 ${res.items?.length || 0} 道同考点变式验收题`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '生成变式题失败', 'error')
    } finally {
      setLoadingVariantId(null)
    }
  }

  async function handleUpdateWrongStatus(id: number, status: 'new' | 'reviewed' | 'mastered') {
    try {
      const updated = await api.updateWrong(id, { review_status: status })
      setWrongs((prev) => prev.map((w) => (w.id === id ? updated : w)))
      onToast(status === 'mastered' ? '恭喜攻克一道错题！已标记为已掌握' : '错题状态已更新', 'success')
      if (status === 'mastered') {
        triggerCelebration({ x: 0.58, y: 0.42, count: 40 })
        requestLosRefresh({ useAi: false, silent: true })
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新失败', 'error')
    }
  }

  async function handleSaveWrongReason(id: number) {
    try {
      const updated = await api.updateWrong(id, { wrong_reason: editingReasonText })
      setWrongs((prev) => prev.map((w) => (w.id === id ? updated : w)))
      setEditingReasonId(null)
      onToast('错因已保存', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败', 'error')
    }
  }

  useEffect(() => {
    const onTourStep = (e: Event) => {
      const detail = (e as CustomEvent<{ nav?: string; stepId?: string }>).detail
      if (detail?.nav === 'solve' && (detail?.stepId === 'solve-input' || detail?.stepId === 'solve-stage')) {
        setTab('solve')
      }
    }
    window.addEventListener('xingye:tour-step', onTourStep)
    return () => window.removeEventListener('xingye:tour-step', onTourStep)
  }, [])

  useEffect(() => {
    const onLosDispatch = (e: Event) => {
      const detail = (e as CustomEvent<LosDispatchDetail>).detail
      if (!detail || detail.targetModule !== 'solve') return
      const p = detail.signal.action_payload || {}
      const targetTab = p.tab === 'history' ? 'history' : 'wrongs'
      setTab(targetTab)
      const subj = typeof p.subject_tag === 'string' ? p.subject_tag.trim() : ''
      const revStatus = typeof p.review_status === 'string' ? p.review_status.trim() : ''
      if (targetTab === 'wrongs') {
        setFilterSubject(subj)
        setFilterStatus(revStatus)
        onToast(
          subj ? `已直达「${subj}」错题本，挑一道开始复盘吧` : '已直达错题本，挑一道开始复盘吧',
          'success'
        )
      }
    }
    window.addEventListener(LOS_DISPATCH_EVENT, onLosDispatch)
    return () => window.removeEventListener(LOS_DISPATCH_EVENT, onLosDispatch)
  }, [onToast])

  async function handleDeleteWrong(id: number) {
    try {
      await api.deleteWrong(id)
      setWrongs((prev) => prev.filter((w) => w.id !== id))
      onToast('错题已删除', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  return (
    <div className="page-full">
      <div className="page-header">
        <div>
          <h1 className="page-title">AI 解题室</h1>
          <p className="page-desc">
            支持 Ctrl+Shift+Q 全局截屏识题 · 苏格拉底分步引导 · 错题变式验收与一键转闪卡
          </p>
        </div>
        <div className="row" data-tour="solve-header" style={{ gap: 10 }}>
          {window.karoDesktop && (
            <button
              className="btn btn-sm"
              title="随时按 Ctrl+Shift+Q 框选屏幕题目或报错栈"
              onClick={() => void window.karoDesktop?.startScreenSnip(true)}
            >
              <Scissors size={13} color="var(--accent)" /> 截屏识题 (Ctrl+Shift+Q)
            </button>
          )}
          <div className="tabs">
            {(
              [
                ['solve', '解题台', false],
                ['wrongs', `错题本 (${wrongs.length})`, false],
                ['history', `历史 (${historyItems.length})`, true],
              ] as const
            ).map(([k, label, withIcon]) => (
              <button
                key={k}
                className={`tab tab-motion ${tab === k ? 'active' : ''}`}
                onClick={() => setTab(k)}
              >
                {tab === k && (
                  <motion.span
                    layoutId="solve-main-tab"
                    className="tab-active-bg"
                    transition={SPRING_SNAPPY}
                    aria-hidden="true"
                  />
                )}
                {withIcon && <History size={13} className="tab-content" />}
                <span className="tab-content">{label}</span>
              </button>
            ))}
          </div>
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

      {tab === 'solve' && (
        <div style={{ display: 'grid', gridTemplateColumns: '430px 1fr', gap: 18, flex: 1, minHeight: 0 }}>
          {/* 左侧题干与截图区 */}
          <div className="card col" data-tour="solve-input" style={{ minHeight: 0 }}>
            <div className="between">
              <div className="row" style={{ gap: 8 }}>
                <strong style={{ fontSize: 14 }}>题目输入区</strong>
                {codingMode && (
                  <span className="badge badge-gold" style={{ fontSize: 11 }}>
                    <Code2 size={11} /> 算法/排错模板
                  </span>
                )}
              </div>
              <SubjectSelect
                subjects={userSubjects}
                value={subject}
                onChange={setSubject}
                onAddSubject={onAddSubject}
                extraSubjects={[subject]}
                width={126}
              />
            </div>

            {previewUrl ? (
              <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', border: '1px solid var(--border-strong)', maxHeight: 168 }}>
                <img src={previewUrl} alt="已上传题目截图" style={{ width: '100%', maxHeight: 168, objectFit: 'contain', background: '#090b11', display: 'block' }} />
                <button
                  className="btn btn-sm"
                  style={{ position: 'absolute', top: 8, right: 8, padding: '4px 6px' }}
                  onClick={clearQuestion}
                  title="移除截图"
                >
                  <X size={13} />
                </button>
              </div>
            ) : (
              <div className="dropzone" style={{ padding: 14 }} onClick={() => imgInputRef.current?.click()}>
                <div className="row" style={{ justifyContent: 'center' }}>
                  <ImageIcon size={17} color="var(--accent)" />
                  <strong style={{ fontSize: 13.5 }}>{ocrBusy ? '正在识别图片题目…' : '点击选图、Ctrl+V 粘贴，或按 Ctrl+Shift+Q 框选截屏'}</strong>
                </div>
                <div className="muted" style={{ marginTop: 3, fontSize: 11.5 }}>支持题目截图、LeetCode 题面与代码报错栈</div>
              </div>
            )}

            <input
              ref={imgInputRef}
              type="file"
              accept=".png,.jpg,.jpeg"
              style={{ display: 'none' }}
              onChange={(e) => void handleOcrFile(e.target.files?.[0])}
            />

            {uncertain.length > 0 && (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'var(--warning-soft)',
                  color: 'var(--warning)',
                  fontSize: 12.5,
                }}
              >
                待核对片段：{uncertain.join('、')}
              </div>
            )}

            <textarea
              className="textarea"
              style={{ flex: 1, minHeight: 145, fontFamily: 'var(--font-mono)', fontSize: 13 }}
              placeholder={
                codingMode
                  ? '贴入算法题干、代码片段或报错堆栈…'
                  : '输入或校对题目内容…'
              }
              value={questionText}
              onChange={(e) => {
                const next = e.target.value
                setQuestionText(next)
                if (!next.trim()) clearQuestion()
              }}
            />

            {/* 双模式操作区：苏格拉底引导 vs 直出分步全解 */}
            <div className="col" style={{ gap: 8 }}>
              <div className="row" style={{ gap: 8 }}>
                <button
                  className={`btn ${solveMode === 'socratic' ? 'btn-teal' : ''}`}
                  style={{ flex: 1 }}
                  disabled={!questionText.trim() || hintBusy || streaming}
                  onClick={() => void handleRequestHint(1)}
                >
                  <Lightbulb size={14} /> {hintBusy ? '思考线索中…' : '学伴引导（不剧透）'}
                </button>
                {streaming ? (
                  <button className="btn btn-danger" style={{ flex: 1 }} onClick={() => abortRef.current?.abort()}>
                    <Square size={14} /> 停止推导
                  </button>
                ) : (
                  <button
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    disabled={!questionText.trim()}
                    onClick={() => void handleSolve()}
                  >
                    <Send size={14} /> 直出分步全解
                  </button>
                )}
                <button className="btn" onClick={clearQuestion}>清空</button>
              </div>
            </div>
          </div>

          {/* 右侧演草纸：支持「苏格拉底渐进引导」与「分步演算全解」双视图 */}
          <div className="card col" data-tour="solve-stage" style={{ position: 'relative', minHeight: 0, overflow: 'hidden' }}>
            <BorderBeam active={streaming || hintBusy} borderRadius={16} durationSec={5.5} />
            <div className="between" style={{ marginBottom: 4, flexWrap: 'wrap', gap: 8 }}>
              <div className="row" style={{ gap: 9 }}>
                <img
                  src={activeCompanion.img}
                  alt={activeCompanion.name}
                  style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover', objectPosition: 'center 15%', border: `1.5px solid ${activeCompanion.accent}` }}
                />
                <span style={{ fontFamily: 'var(--font-serif)', fontSize: 17, fontWeight: 700 }}>
                  {solveMode === 'socratic' ? `${activeCompanion.name} · 引导推演` : '分步演算稿'}
                </span>
                {detail?.needs_review && solveMode === 'direct' && (
                  <span className="badge badge-warning">建议人工复核</span>
                )}
              </div>
              <div className="tabs">
                {(
                  [
                    ['socratic', '引导模式', Compass],
                    ['direct', '完整推导', Sparkles],
                  ] as const
                ).map(([m, label, Icon]) => (
                  <button
                    key={m}
                    className={`tab tab-motion ${solveMode === m ? 'active' : ''}`}
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() => setSolveMode(m)}
                  >
                    {solveMode === m && (
                      <motion.span
                        layoutId="solve-mode-tab"
                        className="tab-active-bg"
                        transition={SPRING_SNAPPY}
                        aria-hidden="true"
                      />
                    )}
                    <Icon size={12} className="tab-content" />
                    <span className="tab-content">{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', paddingRight: 6 }}>
              {solveMode === 'socratic' ? (
                hintSteps.length === 0 ? (
                  <div className="empty-state" style={{ height: '100%' }}>
                    <Lightbulb size={28} color="var(--teal)" />
                    <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, color: 'var(--text-primary)' }}>
                      让 {activeCompanion.name} 一步步带你推出来
                    </div>
                    <div className="muted" style={{ maxWidth: 420 }}>
                      不会一上来直接剧透答案，而是分 3 步给破题线索与反问，真正练出自己的解题手感
                    </div>
                    <button
                      className="btn btn-teal"
                      disabled={!questionText.trim() || hintBusy}
                      onClick={() => void handleRequestHint(1)}
                    >
                      <Lightbulb size={14} /> {hintBusy ? '生成第 1 步线索…' : '给我第 1 步破题线索'}
                    </button>
                  </div>
                ) : (
                  <div className="col" style={{ gap: 12 }}>
                    {hintSteps.map((h, idx) => (
                      <motion.div
                        key={h.step}
                        className="card-subtle col"
                        style={{ gap: 8, padding: '14px 16px' }}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.24, delay: Math.min(idx * 0.05, 0.2), ease: EASE_SMOOTH }}
                      >
                        <div className="between">
                          <span className="badge badge-gold">{h.stage_label}</span>
                          <span className="muted" style={{ fontSize: 11.5 }}>{activeCompanion.name} 的点拨</span>
                        </div>
                        <MarkdownView content={h.hint} />
                        {h.follow_up_question && (
                          <div
                            style={{
                              padding: '9px 12px',
                              borderRadius: 10,
                              background: 'var(--accent-soft)',
                              fontSize: 13,
                            }}
                          >
                            <strong>先想一想：</strong>
                            {h.follow_up_question}
                          </div>
                        )}
                      </motion.div>
                    ))}

                    <div className="card-subtle col" style={{ gap: 8 }}>
                      <input
                        className="input"
                        placeholder="写下你现在的想法或卡在哪里（选填），让学伴顺着你的思路给下一步提示…"
                        value={stuckDraft}
                        onChange={(e) => setStuckDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && hintSteps.length < 3 && !hintBusy) {
                            void handleRequestHint()
                          }
                        }}
                      />
                      <div className="between">
                        <button
                          className="btn btn-teal btn-sm"
                          disabled={hintSteps.length >= 3 || hintBusy}
                          onClick={() => void handleRequestHint()}
                        >
                          <Lightbulb size={13} />
                          {hintSteps.length >= 3
                            ? '3 步引导已全部展开'
                            : hintBusy
                              ? '生成下一步提示…'
                              : `再给第 ${hintSteps.length + 1} 步提示`}
                        </button>
                        <button className="btn btn-primary btn-sm" onClick={() => void handleSolve()}>
                          <Send size={13} /> 展开完整推导核对答案
                        </button>
                      </div>
                    </div>
                  </div>
                )
              ) : detail ? (
                <div className="col" style={{ gap: 16 }}>
                  <div className="step-timeline">
                    {detail.solution_steps.map((step, i) => (
                      <motion.div
                        key={i}
                        className="step-node"
                        initial={{ opacity: 0, x: 8 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.22, delay: Math.min(i * 0.045, 0.3), ease: EASE_SMOOTH }}
                      >
                        <span className="step-dot">{i + 1}</span>
                        <MarkdownView content={step} />
                      </motion.div>
                    ))}
                  </div>

                  <div
                    style={{
                      padding: '16px 18px',
                      borderRadius: 14,
                      background: 'var(--gold-soft)',
                      border: '1px solid var(--border-strong)',
                    }}
                  >
                    <div style={{ fontFamily: 'var(--font-serif)', fontWeight: 700, color: 'var(--accent)', marginBottom: 6 }}>
                      {isCodingSubject(detail.subject_tag) ? '核心结论与复杂度总结' : '最终答案'}
                    </div>
                    <MarkdownView content={detail.final_answer} />
                  </div>

                  {detail.knowledge_tags?.length > 0 && (
                    <div className="chips">
                      {detail.knowledge_tags.map((tag) => (
                        <span key={tag} className="badge">#{tag}</span>
                      ))}
                    </div>
                  )}

                  <div className="card-subtle col" style={{ gap: 8 }}>
                    <div className="row">
                      <input
                        className="input"
                        placeholder="选填本次错因（如：边界条件漏判 / 时间复杂度过高 / 洛必达条件漏查）…"
                        value={wrongReasonDraft}
                        onChange={(e) => setWrongReasonDraft(e.target.value)}
                      />
                      <button className="btn btn-gold" onClick={() => void handleAddWrong()}>
                        <BookmarkPlus size={15} /> 收入错题本
                      </button>
                    </div>
                    <div className="between">
                      <span className="muted" style={{ fontSize: 12 }}>
                        也可以直接压成一张避坑闪卡，按 SM-2 曲线定期抽查
                      </span>
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          void handleCreateFlashcardFromSolve(
                            detail.question_text,
                            detail.final_answer,
                            detail.subject_tag,
                            wrongReasonDraft.trim()
                          )
                        }
                      >
                        <Layers size={13} color="var(--teal)" /> 一键转避坑闪卡
                      </button>
                    </div>
                  </div>
                </div>
              ) : streamText ? (
                <MarkdownView content={streamText} />
              ) : (
                <div className="empty-state" style={{ height: '100%' }}>
                  <Sparkles size={26} color="var(--accent)" />
                  <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, color: 'var(--text-primary)' }}>
                    演草纸已备好
                  </div>
                  <div className="muted">
                    输入题干、粘贴截图或按 Ctrl+Shift+Q 截屏，选择「学伴引导」或「直出分步全解」
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'wrongs' && (
        <div className="card col" style={{ flex: 1, minHeight: 0 }}>
          <div className="row">
            <SubjectSelect
              subjects={userSubjects}
              value={filterSubject}
              onChange={setFilterSubject}
              includeAllOption
              extraSubjects={wrongs.map((w) => w.subject_tag)}
              width={148}
            />
            <select className="select" style={{ width: 155 }} value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
              <option value="">全部掌握度</option>
              <option value="new">待复习</option>
              <option value="reviewed">已复习</option>
              <option value="mastered">已掌握</option>
            </select>
          </div>

          <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 12 }}>
            {wrongs.length === 0 ? (
              <div className="empty-state">当前条件下暂无错题</div>
            ) : (
              wrongs.map((w) => {
                const vItems = variantsByWrongId[w.id] || []
                return (
                  <div key={w.id} className="card-subtle col" style={{ gap: 10 }}>
                    <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <div className="row" style={{ flexWrap: 'wrap' }}>
                        <span className="badge badge-gold">{w.subject_tag || '未分类'}</span>
                        <span
                          className={`badge ${
                            w.review_status === 'mastered'
                              ? 'badge-success'
                              : w.review_status === 'reviewed'
                                ? 'badge-gold'
                                : 'badge-warning'
                          }`}
                        >
                          {w.review_status === 'mastered' ? '已掌握' : w.review_status === 'reviewed' ? '已复习' : '待复习'}
                        </span>
                        {(w.knowledge_tags || []).map((t) => <span key={t} className="muted">#{t}</span>)}
                      </div>
                      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                        <button
                          className="btn btn-sm"
                          disabled={loadingVariantId === w.id}
                          onClick={() => void handleGenerateVariants(w.id)}
                        >
                          <Sparkles size={12} color="var(--accent)" />
                          {loadingVariantId === w.id ? '生成变式中…' : '出变式题验收'}
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={() =>
                            void handleCreateFlashcardFromSolve(
                              w.question_text,
                              w.answer || '请结合错因复盘核心破题口',
                              w.subject_tag,
                              w.wrong_reason
                            )
                          }
                        >
                          <Layers size={12} color="var(--teal)" /> 转避坑闪卡
                        </button>
                        {(['new', 'reviewed', 'mastered'] as const).map((st) => (
                          <button
                            key={st}
                            className={`btn btn-sm ${w.review_status === st ? 'btn-primary' : 'btn-ghost'}`}
                            onClick={() => void handleUpdateWrongStatus(w.id, st)}
                          >
                            {st === 'new' ? '待复习' : st === 'reviewed' ? '已复习' : '已掌握'}
                          </button>
                        ))}
                        <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => void handleDeleteWrong(w.id)}>
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    <MarkdownView content={w.question_text} />

                    {w.answer && (
                      <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                        <div className="muted" style={{ marginBottom: 4 }}>参考答案</div>
                        <MarkdownView content={w.answer} />
                      </div>
                    )}

                    {/* 同考点变式题交互验收区 */}
                    {vItems.length > 0 && (
                      <div className="col" style={{ gap: 8, padding: '10px 12px', borderRadius: 12, background: 'var(--accent-soft)', border: '1px solid var(--border-strong)' }}>
                        <div className="between">
                          <strong style={{ fontSize: 13 }}>同考点变式验收题（做对才算真掌握）</strong>
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => void handleUpdateWrongStatus(w.id, 'mastered')}
                          >
                            <Check size={12} /> 验收通过 · 标为已掌握
                          </button>
                        </div>
                        {vItems.map((v, idx) => {
                          const key = `${w.id}-${idx}`
                          const rev = revealedVariants[key] || {}
                          return (
                            <div key={key} className="card-subtle col" style={{ gap: 6, background: 'var(--bg-card)' }}>
                              <div className="between">
                                <span className="badge badge-gold">变式 #{idx + 1} · {v.focus}</span>
                                <div className="row" style={{ gap: 6 }}>
                                  <button
                                    className="btn btn-ghost btn-sm"
                                    onClick={() =>
                                      setRevealedVariants((prev) => ({
                                        ...prev,
                                        [key]: { ...prev[key], hint: !rev.hint },
                                      }))
                                    }
                                  >
                                    {rev.hint ? '隐藏提示' : '看提示'}
                                  </button>
                                  <button
                                    className="btn btn-sm"
                                    onClick={() =>
                                      setRevealedVariants((prev) => ({
                                        ...prev,
                                        [key]: { ...prev[key], answer: !rev.answer },
                                      }))
                                    }
                                  >
                                    {rev.answer ? '隐藏答案' : '核对答案'}
                                  </button>
                                </div>
                              </div>
                              <MarkdownView content={v.question} />
                              {rev.hint && (
                                <div className="muted" style={{ fontSize: 12.5 }}>
                                  <strong>提示：</strong>{v.hint}
                                </div>
                              )}
                              {rev.answer && (
                                <div style={{ padding: '8px 10px', borderRadius: 8, background: 'var(--bg-card-subtle)', fontSize: 12.5 }}>
                                  <strong>参考解析：</strong>
                                  <MarkdownView content={v.answer} />
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {editingReasonId === w.id ? (
                      <div className="row">
                        <input
                          className="input"
                          value={editingReasonText}
                          onChange={(e) => setEditingReasonText(e.target.value)}
                          placeholder="写下错因复盘…"
                        />
                        <button className="btn btn-primary btn-sm" onClick={() => void handleSaveWrongReason(w.id)}>
                          <Check size={13} /> 保存
                        </button>
                        <button className="btn btn-sm" onClick={() => setEditingReasonId(null)}>取消</button>
                      </div>
                    ) : (
                      <div className="between">
                        <span className="muted">错因复盘：{w.wrong_reason || '未填写'}</span>
                        <button
                          className="btn btn-sm btn-ghost"
                          onClick={() => {
                            setEditingReasonId(w.id)
                            setEditingReasonText(w.wrong_reason || '')
                          }}
                        >
                          编辑错因
                        </button>
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="card col" style={{ flex: 1, minHeight: 0 }}>
          <div className="between">
            <strong style={{ fontSize: 15 }}>历史推导记录（点击还原到解题演草纸）</strong>
            <SubjectSelect
              subjects={userSubjects}
              value={historyFilterSubject}
              onChange={setHistoryFilterSubject}
              includeAllOption
              extraSubjects={historyItems.map((h) => h.subject_tag)}
              width={148}
            />
          </div>
          <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 10 }}>
            {historyItems.length === 0 ? (
              <div className="empty-state">还没有解题记录</div>
            ) : (
              historyItems.map((item) => (
                <div
                  key={item.id}
                  className="card-subtle col"
                  style={{ gap: 6, cursor: 'pointer' }}
                  onClick={() => {
                    setSubject(item.subject_tag || defaultSubject)
                    setQuestionText(item.question_text)
                    setDetail(item)
                    setSolveMode('direct')
                    setTab('solve')
                  }}
                >
                  <div className="between">
                    <div className="row" style={{ gap: 8 }}>
                      <span className="badge badge-gold">{item.subject_tag || '未分类'}</span>
                      {(item.knowledge_tags || []).slice(0, 3).map((t) => (
                        <span key={t} className="muted" style={{ fontSize: 11.5 }}>#{t}</span>
                      ))}
                    </div>
                    <span className="muted" style={{ fontSize: 11.5 }}>
                      {new Date(item.created_at).toLocaleString()}
                    </span>
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.question_text}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
