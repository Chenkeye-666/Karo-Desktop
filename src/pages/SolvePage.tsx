import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BookmarkPlus,
  Calculator,
  Check,
  Image as ImageIcon,
  Send,
  Square,
  Trash2,
} from 'lucide-react'
import { api, KaroApiError } from '../api/client'
import { MarkdownView } from '../components/MarkdownView'
import { SUBJECTS } from '../constants/subjects'
import type { SolveSessionDetail, WrongQuestion } from '../types/api'

interface SolvePageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  isActive?: boolean
}

export function SolvePage({ onToast, isActive = true }: SolvePageProps) {
  const [tab, setTab] = useState<'solve' | 'wrongs'>('solve')

  // Solve state
  const [subject, setSubject] = useState('数学')
  const [questionText, setQuestionText] = useState('')
  const [source, setSource] = useState<'manual' | 'photo'>('manual')
  const [imageUrl, setImageUrl] = useState<string | undefined>(undefined)
  const [uncertain, setUncertain] = useState<string[]>([])
  const [ocrBusy, setOcrBusy] = useState(false)

  const [streaming, setStreaming] = useState(false)
  const [streamText, setStreamText] = useState('')
  const [detail, setDetail] = useState<SolveSessionDetail | null>(null)
  const [wrongReasonDraft, setWrongReasonDraft] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const imgInputRef = useRef<HTMLInputElement | null>(null)

  // Wrongs state
  const [wrongs, setWrongs] = useState<WrongQuestion[]>([])
  const [filterSubject, setFilterSubject] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [editingReasonId, setEditingReasonId] = useState<number | null>(null)
  const [editingReasonText, setEditingReasonText] = useState('')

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

  useEffect(() => {
    void loadWrongs()
  }, [loadWrongs])

  const handleOcrFile = useCallback(async (file: File | undefined) => {
    if (!file) return
    setOcrBusy(true)
    try {
      const res = await api.solveOcr(file, subject)
      setQuestionText(res.question_text || '')
      setImageUrl(res.image_url)
      setUncertain(res.uncertain_segments || [])
      setSource('photo')
      onToast('图片识题完成，请核对题干后开始求解', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '图片识题失败', 'error')
    } finally {
      setOcrBusy(false)
      if (imgInputRef.current) imgInputRef.current.value = ''
    }
  }, [onToast, subject])

  // 窗口级监听 Ctrl+V 粘贴截图（仅在解题页激活时生效，不拦截纯文本粘贴）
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

  async function handleSolve() {
    const q = questionText.trim()
    if (!q || streaming) return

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
      onToast('分步求解已完成', 'success')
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

  async function handleAddWrong() {
    if (!detail) return
    try {
      await api.createWrong(detail.id, wrongReasonDraft.trim())
      setWrongReasonDraft('')
      onToast('已一键收入错题本', 'success')
      await loadWrongs()
    } catch (err) {
      if (err instanceof KaroApiError && err.code === 'WRONG_DUPLICATE') {
        onToast('该题目已在错题本中（已自动指纹去重）', 'info')
      } else {
        onToast(err instanceof Error ? err.message : '收入错题本失败', 'error')
      }
    }
  }

  async function handleUpdateWrongStatus(id: number, status: 'new' | 'reviewed' | 'mastered') {
    try {
      const updated = await api.updateWrong(id, { review_status: status })
      setWrongs((prev) => prev.map((w) => (w.id === id ? updated : w)))
      onToast('错题复习状态已更新', 'success')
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
      onToast(err instanceof Error ? err.message : '保存错因失败', 'error')
    }
  }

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
          <h1 className="page-title">
            <Calculator size={22} color="var(--accent)" />
            AI 解题室与错题本
          </h1>
          <p className="page-desc">
            支持拖拽或 Ctrl+V 粘贴题目截图 OCR · NDJSON 流式分步求解（KaTeX 渲染）· 公式安全指纹去重错题本
          </p>
        </div>
        <div className="tabs">
          <button className={`tab ${tab === 'solve' ? 'active' : ''}`} onClick={() => setTab('solve')}>
            分步求解
          </button>
          <button className={`tab ${tab === 'wrongs' ? 'active' : ''}`} onClick={() => setTab('wrongs')}>
            错题本 ({wrongs.length})
          </button>
        </div>
      </div>

      {tab === 'solve' && (
        <div style={{ display: 'grid', gridTemplateColumns: '420px 1fr', gap: 16, flex: 1, minHeight: 0 }}>
          {/* 左侧输入与识题 */}
          <div className="card col" style={{ minHeight: 0 }}>
            <div className="between">
              <strong style={{ fontSize: 14 }}>题目输入（支持直接 Ctrl+V 粘贴截图）</strong>
              <select
                className="select"
                style={{ width: 115 }}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              >
                {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            <div className="dropzone" style={{ padding: 14 }} onClick={() => imgInputRef.current?.click()}>
              <div className="row" style={{ justifyContent: 'center' }}>
                <ImageIcon size={18} color="var(--accent)" />
                <strong>{ocrBusy ? '正在识题...' : '点击上传或粘贴题目图片（PNG/JPG，≤10MB）'}</strong>
              </div>
              <input
                ref={imgInputRef}
                type="file"
                accept=".png,.jpg,.jpeg"
                style={{ display: 'none' }}
                onChange={(e) => void handleOcrFile(e.target.files?.[0])}
              />
            </div>

            {uncertain.length > 0 && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 10,
                  background: 'var(--warning-soft)',
                  color: 'var(--warning)',
                  fontSize: 12.5,
                }}
              >
                识别存疑片段（请人工校对）：{uncertain.join('、')}
              </div>
            )}

            <textarea
              className="textarea"
              style={{ flex: 1, minHeight: 160 }}
              placeholder="输入或粘贴题干，支持数学公式如：求极限 $\lim_{x \to 0} \frac{\sin x - x}{x^3}$ ..."
              value={questionText}
              onChange={(e) => {
                const next = e.target.value
                setQuestionText(next)
                if (!next.trim()) {
                  setImageUrl(undefined)
                  setUncertain([])
                  setSource('manual')
                }
              }}
            />

            <div className="row">
              {streaming ? (
                <button className="btn btn-danger" style={{ flex: 1 }} onClick={() => abortRef.current?.abort()}>
                  <Square size={14} /> 停止求解
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  disabled={!questionText.trim()}
                  onClick={() => void handleSolve()}
                >
                  <Send size={14} /> 开始分步求解
                </button>
              )}
              <button
                className="btn"
                onClick={() => {
                  setQuestionText('')
                  setImageUrl(undefined)
                  setUncertain([])
                  setSource('manual')
                }}
              >
                清空
              </button>
            </div>
          </div>

          {/* 右侧流式解答 & 结构化结果 */}
          <div className="card col" style={{ minHeight: 0, overflow: 'hidden' }}>
            <div className="card-title" style={{ marginBottom: 4 }}>
              <span>分步解答区</span>
              {detail?.needs_review && <span className="badge badge-warning">建议复核</span>}
            </div>

            <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4 }}>
              {detail ? (
                <div className="col">
                  <div>
                    <div className="muted" style={{ marginBottom: 6 }}>解题步骤</div>
                    <div className="col" style={{ gap: 8 }}>
                      {detail.solution_steps.map((step, i) => (
                        <div
                          key={i}
                          style={{
                            padding: '10px 12px',
                            borderRadius: 10,
                            background: 'var(--bg-input)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <div className="badge" style={{ marginBottom: 6 }}>步骤 {i + 1}</div>
                          <MarkdownView content={step} />
                        </div>
                      ))}
                    </div>
                  </div>

                  <div
                    style={{
                      padding: 14,
                      borderRadius: 12,
                      background: 'var(--gold-soft)',
                      border: '1px solid rgba(255,221,166,0.28)',
                    }}
                  >
                    <div style={{ fontWeight: 700, color: 'var(--gold)', marginBottom: 6 }}>最终答案</div>
                    <MarkdownView content={detail.final_answer} />
                  </div>

                  {detail.knowledge_tags?.length > 0 && (
                    <div className="chips">
                      {detail.knowledge_tags.map((tag) => (
                        <span key={tag} className="badge">#{tag}</span>
                      ))}
                    </div>
                  )}

                  <div
                    className="row"
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <input
                      className="input"
                      placeholder="可选：写下本次错因（如：泰勒展开阶数不够 / 忽略定义域）"
                      value={wrongReasonDraft}
                      onChange={(e) => setWrongReasonDraft(e.target.value)}
                    />
                    <button className="btn btn-gold" onClick={() => void handleAddWrong()}>
                      <BookmarkPlus size={15} /> 收入错题本
                    </button>
                  </div>
                </div>
              ) : streamText ? (
                <MarkdownView content={streamText} />
              ) : (
                <div className="empty-state">在左侧输入题目或粘贴截图，点击「开始分步求解」</div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'wrongs' && (
        <div className="card col" style={{ flex: 1, minHeight: 0 }}>
          <div className="row">
            <select
              className="select"
              style={{ width: 150 }}
              value={filterSubject}
              onChange={(e) => setFilterSubject(e.target.value)}
            >
              <option value="">全部科目</option>
              {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select
              className="select"
              style={{ width: 150 }}
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
            >
              <option value="">全部状态</option>
              <option value="new">待复习（new）</option>
              <option value="reviewed">已复习（reviewed）</option>
              <option value="mastered">已掌握（mastered）</option>
            </select>
          </div>

          <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 12 }}>
            {wrongs.length === 0 ? (
              <div className="empty-state">当前筛选条件下暂无错题</div>
            ) : (
              wrongs.map((w) => (
                <div
                  key={w.id}
                  style={{
                    padding: 14,
                    borderRadius: 12,
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="between" style={{ marginBottom: 8 }}>
                    <div className="row">
                      <span className="badge">{w.subject_tag || '未分类'}</span>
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
                      {(w.knowledge_tags || []).map((t) => (
                        <span key={t} className="muted">#{t}</span>
                      ))}
                    </div>
                    <div className="row">
                      {(['new', 'reviewed', 'mastered'] as const).map((st) => (
                        <button
                          key={st}
                          className={`btn btn-sm ${w.review_status === st ? 'btn-primary' : ''}`}
                          onClick={() => void handleUpdateWrongStatus(w.id, st)}
                        >
                          {st === 'new' ? '待复习' : st === 'reviewed' ? '已复习' : '已掌握'}
                        </button>
                      ))}
                      <button className="btn btn-sm btn-danger" onClick={() => void handleDeleteWrong(w.id)}>
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  <div style={{ marginBottom: 8 }}>
                    <MarkdownView content={w.question_text} />
                  </div>

                  {w.answer && (
                    <div
                      style={{
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: 'var(--bg-card)',
                        marginBottom: 8,
                        fontSize: 13,
                      }}
                    >
                      <span className="muted">参考答案：</span>
                      <MarkdownView content={w.answer} />
                    </div>
                  )}

                  {editingReasonId === w.id ? (
                    <div className="row">
                      <input
                        className="input"
                        value={editingReasonText}
                        onChange={(e) => setEditingReasonText(e.target.value)}
                        placeholder="输入错因分析（留空可清空）"
                      />
                      <button className="btn btn-primary btn-sm" onClick={() => void handleSaveWrongReason(w.id)}>
                        <Check size={13} /> 保存
                      </button>
                      <button className="btn btn-sm" onClick={() => setEditingReasonId(null)}>
                        取消
                      </button>
                    </div>
                  ) : (
                    <div className="between">
                      <span className="muted">错因：{w.wrong_reason || '未填写'}</span>
                      <button
                        className="btn btn-sm"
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
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
