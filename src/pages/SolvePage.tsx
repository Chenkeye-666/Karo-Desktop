import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BookmarkPlus,
  Check,
  Image as ImageIcon,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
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

  const [subject, setSubject] = useState('数学')
  const [questionText, setQuestionText] = useState('')
  const [source, setSource] = useState<'manual' | 'photo'>('manual')
  const [imageUrl, setImageUrl] = useState<string | undefined>(undefined)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [uncertain, setUncertain] = useState<string[]>([])
  const [ocrBusy, setOcrBusy] = useState(false)

  const [streaming, setStreaming] = useState(false)
  const [streamText, setStreamText] = useState('')
  const [detail, setDetail] = useState<SolveSessionDetail | null>(null)
  const [wrongReasonDraft, setWrongReasonDraft] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const imgInputRef = useRef<HTMLInputElement | null>(null)

  const [wrongs, setWrongs] = useState<WrongQuestion[]>([])
  const [filterSubject, setFilterSubject] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [editingReasonId, setEditingReasonId] = useState<number | null>(null)
  const [editingReasonText, setEditingReasonText] = useState('')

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

  useEffect(() => {
    void loadWrongs()
  }, [loadWrongs])

  const handleOcrFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return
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
        onToast('图片识题完成，可微调题干后求解', 'success')
      } catch (err) {
        onToast(err instanceof Error ? err.message : '图片识题失败', 'error')
      } finally {
        setOcrBusy(false)
        if (imgInputRef.current) imgInputRef.current.value = ''
      }
    },
    [onToast, subject]
  )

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
  }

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

  async function handleAddWrong() {
    if (!detail) return
    try {
      await api.createWrong(detail.id, wrongReasonDraft.trim())
      setWrongReasonDraft('')
      onToast('已一键收录进错题本', 'success')
      await loadWrongs()
    } catch (err) {
      if (err instanceof KaroApiError && err.code === 'WRONG_DUPLICATE') {
        onToast('该题目已在错题本中（已自动指纹去重）', 'info')
      } else {
        onToast(err instanceof Error ? err.message : '收录失败', 'error')
      }
    }
  }

  async function handleUpdateWrongStatus(id: number, status: 'new' | 'reviewed' | 'mastered') {
    try {
      const updated = await api.updateWrong(id, { review_status: status })
      setWrongs((prev) => prev.map((w) => (w.id === id ? updated : w)))
      onToast('错题状态已更新', 'success')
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
            支持任意位置 Ctrl+V 贴图 OCR · 流式分步推导（KaTeX 数学公式）· 公式安全指纹去重错题集
          </p>
        </div>
        <div className="tabs">
          <button className={`tab ${tab === 'solve' ? 'active' : ''}`} onClick={() => setTab('solve')}>
            分步演草纸
          </button>
          <button className={`tab ${tab === 'wrongs' ? 'active' : ''}`} onClick={() => setTab('wrongs')}>
            精装错题本 ({wrongs.length})
          </button>
        </div>
      </div>

      {tab === 'solve' && (
        <div style={{ display: 'grid', gridTemplateColumns: '430px 1fr', gap: 18, flex: 1, minHeight: 0 }}>
          {/* 左侧题干与截图区 */}
          <div className="card col" style={{ minHeight: 0 }}>
            <div className="between">
              <strong style={{ fontSize: 14 }}>题目输入区</strong>
              <select className="select" style={{ width: 112 }} value={subject} onChange={(e) => setSubject(e.target.value)}>
                {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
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
              <div className="dropzone" style={{ padding: 15 }} onClick={() => imgInputRef.current?.click()}>
                <div className="row" style={{ justifyContent: 'center' }}>
                  <ImageIcon size={17} color="var(--accent)" />
                  <strong style={{ fontSize: 13.5 }}>{ocrBusy ? '视觉模型识别中…' : '点击选图，或直接 Ctrl+V 粘贴题目截图'}</strong>
                </div>
                <div className="muted" style={{ marginTop: 3, fontSize: 11.5 }}>PNG / JPG ≤ 10MB（设置页填入视觉模型即享真公式 OCR）</div>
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
              style={{ flex: 1, minHeight: 150, fontFamily: 'var(--font-mono)', fontSize: 13 }}
              placeholder="输入或校对题干，例如：求极限 $\lim_{x \to 0} \frac{\sin x - x}{x^3}$ …"
              value={questionText}
              onChange={(e) => {
                const next = e.target.value
                setQuestionText(next)
                if (!next.trim()) clearQuestion()
              }}
            />

            <div className="row">
              {streaming ? (
                <button className="btn btn-danger" style={{ flex: 1 }} onClick={() => abortRef.current?.abort()}>
                  <Square size={14} /> 停止推导
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  style={{ flex: 1, padding: '10px 16px' }}
                  disabled={!questionText.trim()}
                  onClick={() => void handleSolve()}
                >
                  <Send size={14} /> 开始分步推导
                </button>
              )}
              <button className="btn" onClick={clearQuestion}>清空</button>
            </div>
          </div>

          {/* 右侧演草纸时间轴解答区 */}
          <div className="card col" style={{ minHeight: 0, overflow: 'hidden' }}>
            <div className="card-title" style={{ marginBottom: 4 }}>
              <span style={{ fontFamily: 'var(--font-serif)', fontSize: 17 }}>分步演算稿</span>
              {detail?.needs_review && <span className="badge badge-warning">建议人工复核</span>}
            </div>

            <div style={{ flex: 1, overflowY: 'auto', paddingRight: 6 }}>
              {detail ? (
                <div className="col" style={{ gap: 16 }}>
                  <div className="step-timeline">
                    {detail.solution_steps.map((step, i) => (
                      <div key={i} className="step-node">
                        <span className="step-dot">{i + 1}</span>
                        <MarkdownView content={step} />
                      </div>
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
                      最终答案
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

                  <div className="card-subtle row">
                    <input
                      className="input"
                      placeholder="选填本次错因（如：忘检验收敛域 / 洛必达条件漏查）…"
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
                <div className="empty-state" style={{ height: '100%' }}>
                  <Sparkles size={26} color="var(--accent)" />
                  <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, color: 'var(--text-primary)' }}>
                    演草纸已备好
                  </div>
                  <div className="muted">粘贴题目截图或输入题干，点击「开始分步推导」</div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'wrongs' && (
        <div className="card col" style={{ flex: 1, minHeight: 0 }}>
          <div className="row">
            <select className="select" style={{ width: 145 }} value={filterSubject} onChange={(e) => setFilterSubject(e.target.value)}>
              <option value="">全部科目</option>
              {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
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
              wrongs.map((w) => (
                <div key={w.id} className="card-subtle col" style={{ gap: 10 }}>
                  <div className="between">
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
                    <div className="row">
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
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
