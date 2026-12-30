import { useEffect, useState } from 'react'
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  FileText,
  GraduationCap,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { api } from '../api/client'
import { TRANSITION_COLLAPSE } from '../constants/motion'
import type { BrainFile, TwinAvatarId, TwinStudySession, TwinStudyStepStatus } from '../types/api'

interface TwinTutorBarProps {
  session: TwinStudySession
  companionName: string
  streaming: boolean
  onContinueStep: (stepIndex?: number) => void
  onToggleStepStatus: (stepIndex: number, nextStatus: TwinStudyStepStatus) => Promise<void>
  onArchiveSession: () => Promise<void>
  onOpenLauncher: () => void
}

const STEP_STATUS_LABELS: Record<TwinStudyStepStatus, string> = {
  pending: '待学',
  in_progress: '进行中',
  done: '已通关',
  review: '待二刷',
}

export function TwinTutorBar({
  session,
  companionName,
  streaming,
  onContinueStep,
  onToggleStepStatus,
  onArchiveSession,
  onOpenLauncher,
}: TwinTutorBarProps) {
  const [expanded, setExpanded] = useState(false)
  const [busyIdx, setBusyIdx] = useState<number | null>(null)
  const currentTitle = session.current_step?.title || '复习推进中'

  const handleCycleStatus = async (idx: number, current: TwinStudyStepStatus) => {
    if (busyIdx !== null) return
    const next: TwinStudyStepStatus =
      current === 'done' ? 'pending' : current === 'review' ? 'done' : 'done'
    setBusyIdx(idx)
    try {
      await onToggleStepStatus(idx, next)
    } finally {
      setBusyIdx(null)
    }
  }

  return (
    <div className="twin-tutor-bar">
      <div className="twin-tutor-head">
        <div className="twin-tutor-meta">
          <span className="twin-tutor-icon" aria-hidden="true">
            <GraduationCap size={14} />
          </span>
          <div className="twin-tutor-titles">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <strong className="twin-tutor-title">{session.title}</strong>
              <span className="badge" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                {session.subject_tag}
              </span>
              <span className="badge badge-gold" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                {session.done_steps}/{session.total_steps} 节
              </span>
              {session.review_steps > 0 && (
                <span className="badge badge-warning" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                  待二刷 {session.review_steps}
                </span>
              )}
            </div>
            <div className="twin-tutor-sub">
              <span>当前焦点：{currentTitle}</span>
              {session.source_file_title && (
                <span className="muted"> · 资料断点第 {session.next_chunk_offset + 1} 段</span>
              )}
            </div>
          </div>
        </div>

        <div className="row" style={{ gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={streaming}
            onClick={() => onContinueStep()}
            title={`让 ${companionName} 沿着当前断点继续精讲`}
          >
            <Play size={12} /> 继续带学
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            清单 {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>
      </div>

      <div className="twin-tutor-progress-track" aria-hidden="true">
        <div className="twin-tutor-progress-fill" style={{ width: `${session.progress_pct}%` }} />
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="twin-tutor-steps"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={TRANSITION_COLLAPSE}
            style={{ overflow: 'hidden' }}
          >
            <div className="twin-tutor-drawer">
              <div className="twin-tutor-step-list">
                {session.steps.map((st, idx) => {
                  const isCurrent = idx === session.current_step_index
                  const isDone = st.status === 'done'
                  const isReview = st.status === 'review'
                  return (
                    <div
                      key={st.id || idx}
                      className={`twin-tutor-step-row ${isCurrent ? 'is-current' : ''} ${isDone ? 'is-done' : ''} ${isReview ? 'is-review' : ''}`}
                    >
                      <button
                        type="button"
                        className="twin-tutor-check-btn"
                        disabled={busyIdx !== null}
                        title={isDone ? '点击取消已完成' : '点击标记该节已通关'}
                        aria-label={`${isDone ? '取消完成' : '标记完成'} ${st.title}`}
                        onClick={() => void handleCycleStatus(idx, st.status)}
                      >
                        {isDone ? (
                          <CheckCircle2 size={15} color="var(--teal)" />
                        ) : isReview ? (
                          <RotateCcw size={14} color="var(--warning)" />
                        ) : (
                          <Circle size={14} color={isCurrent ? 'var(--accent)' : 'var(--text-muted)'} />
                        )}
                      </button>
                      <div className="twin-tutor-step-info">
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <span className="twin-tutor-step-title">
                            {idx + 1}. {st.title}
                          </span>
                          <span className={`twin-tutor-status-pill is-${st.status}`}>
                            {STEP_STATUS_LABELS[st.status] || st.status}
                          </span>
                          {st.chunk_start !== undefined && (
                            <span className="muted" style={{ fontSize: 10.5 }}>
                              第 {st.chunk_start + 1}–{(st.chunk_end ?? st.chunk_start) + 1} 段
                            </span>
                          )}
                        </div>
                        {st.note && (
                          <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                            {st.note}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '3px 8px', fontSize: 11.5, flexShrink: 0 }}
                        disabled={streaming}
                        onClick={() => {
                          setExpanded(false)
                          onContinueStep(idx)
                        }}
                      >
                        讲这节
                      </button>
                    </div>
                  )
                })}
              </div>

              <div className="between twin-tutor-drawer-foot">
                <span className="muted" style={{ fontSize: 11.5 }}>
                  跨天或切换学伴都会保留此进度与资料断点
                </span>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenLauncher}>
                    <Plus size={12} /> 新建/切换计划
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void onArchiveSession()}>
                    结束本轮
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

interface TwinTutorLauncherModalProps {
  open: boolean
  companionName: string
  avatarId: TwinAvatarId
  sessions: TwinStudySession[]
  onClose: () => void
  onStartSession: (session: TwinStudySession, autoPrompt: string) => void
  onResumeSession: (sessionId: number) => Promise<void>
  onDeleteSession: (sessionId: number) => Promise<void>
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
}

export function TwinTutorLauncherModal({
  open,
  companionName,
  avatarId,
  sessions,
  onClose,
  onStartSession,
  onResumeSession,
  onDeleteSession,
  onToast,
}: TwinTutorLauncherModalProps) {
  const [mode, setMode] = useState<'file' | 'custom'>('file')
  const [files, setFiles] = useState<BrainFile[]>([])
  const [loadingFiles, setLoadingFiles] = useState(false)
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null)
  const [customTitle, setCustomTitle] = useState('')
  const [customSubject, setCustomSubject] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setLoadingFiles(true)
    void api
      .listBrainFiles({ page: 1, page_size: 30 })
      .then((res) => {
        const list = res.items || []
        setFiles(list)
        if (list.length > 0) {
          setSelectedFileId((prev) => (prev && list.some((f) => f.id === prev) ? prev : list[0].id))
        } else {
          setMode('custom')
        }
      })
      .catch(() => {
        setFiles([])
        setMode('custom')
      })
      .finally(() => setLoadingFiles(false))
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const handleLaunch = async () => {
    if (submitting) return
    if (mode === 'file' && !selectedFileId) {
      onToast('请先选择一份资料库文件，或切换到自定义主题开课', 'info')
      return
    }
    if (mode === 'custom' && !customTitle.trim()) {
      onToast('请输入想复习的主题（例如：大学物理·电磁学冲刺）', 'info')
      return
    }
    setSubmitting(true)
    try {
      const created = await api.createTwinStudySession(
        mode === 'file'
          ? { source_file_id: selectedFileId, avatar_id: avatarId }
          : {
              title: customTitle.trim(),
              subject_tag: customSubject.trim() || undefined,
              avatar_id: avatarId,
            }
      )
      const firstStep = created.current_step?.title || created.steps[0]?.title || '第一节'
      const autoPrompt = created.source_file_id
        ? `我已按《${created.source_file_title}》建好了 ${created.total_steps} 节复习清单。请直接精读第 1 节「${firstStep}」（file_id=${created.source_file_id}，从第 ${created.next_chunk_offset} 段开始），把这一小节讲透并出 1 道小测考我！`
        : `我已建好「${created.title}」带学计划。请从第 1 节「${firstStep}」开始一步步给我精讲，讲完出 1 道小测验证我是否真懂！`
      setCustomTitle('')
      setCustomSubject('')
      onStartSession(created, autoPrompt)
      onClose()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '启动带学计划失败', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  const pastSessions = sessions.filter((s) => s.status !== 'active')

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="twin-notebox-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
        >
          <motion.div
            className="twin-tutor-modal"
            role="dialog"
            aria-modal="true"
            aria-label="开启交互式带学复习"
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="between" style={{ paddingBottom: 12, borderBottom: '1px solid var(--border-subtle)' }}>
              <div className="row" style={{ gap: 9 }}>
                <span className="twin-tutor-icon" aria-hidden="true">
                  <GraduationCap size={16} />
                </span>
                <div>
                  <strong style={{ fontSize: 16 }}>让 {companionName} 带你逐节复习</strong>
                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                    自动拆章建清单 · 逐节深度精讲 + 小测验收 · 跨天断点续讲
                  </div>
                </div>
              </div>
              <button type="button" className="wr-close-btn" onClick={onClose} aria-label="关闭带学窗口">
                <X size={15} />
              </button>
            </div>

            <div className="row" style={{ gap: 8, marginTop: 14 }}>
              <button
                type="button"
                className={`chip ${mode === 'file' ? 'selected' : ''}`}
                onClick={() => setMode('file')}
              >
                <FileText size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
                按资料库文件拆章 ({files.length})
              </button>
              <button
                type="button"
                className={`chip ${mode === 'custom' ? 'selected' : ''}`}
                onClick={() => setMode('custom')}
              >
                <Sparkles size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
                自定义复习专题
              </button>
            </div>

            <div className="col" style={{ gap: 10, marginTop: 12 }}>
              {mode === 'file' ? (
                loadingFiles ? (
                  <div className="muted row" style={{ justifyContent: 'center', padding: '20px 0', gap: 6 }}>
                    <Loader2 size={14} className="spin" /> 正在读取资料库…
                  </div>
                ) : files.length === 0 ? (
                  <div className="card-subtle" style={{ padding: 14, textAlign: 'center', fontSize: 12.5 }}>
                    <div className="muted">资料库还没有上传文件（支持 PDF / Word / MD / TXT / 图片）。</div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ marginTop: 8 }}
                      onClick={() => setMode('custom')}
                    >
                      改用自定义专题开课
                    </button>
                  </div>
                ) : (
                  <div className="twin-tutor-file-list">
                    {files.map((f) => {
                      const active = selectedFileId === f.id
                      return (
                        <button
                          key={f.id}
                          type="button"
                          className={`twin-tutor-file-item ${active ? 'active' : ''}`}
                          onClick={() => setSelectedFileId(f.id)}
                        >
                          <BookOpen size={14} color={active ? 'var(--accent)' : 'var(--text-muted)'} style={{ flexShrink: 0 }} />
                          <div style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                            <div className="twin-tutor-file-name">{f.title}</div>
                            <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                              {f.subject_tag || '未分类'} · {f.file_type.toUpperCase()} · 自动按全书目录拆章
                            </div>
                          </div>
                          {active && <CheckCircle2 size={15} color="var(--accent)" style={{ flexShrink: 0 }} />}
                        </button>
                      )
                    })}
                  </div>
                )
              ) : (
                <div className="col" style={{ gap: 10 }}>
                  <label className="settings-field">
                    <span className="settings-field-label">复习专题 / 章节目标</span>
                    <input
                      className="input"
                      maxLength={100}
                      placeholder="例如：大学物理·电磁学冲刺 / 数字逻辑卡诺图化简"
                      value={customTitle}
                      onChange={(e) => setCustomTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleLaunch()
                      }}
                    />
                  </label>
                  <label className="settings-field">
                    <span className="settings-field-label">所属科目（选填）</span>
                    <input
                      className="input"
                      maxLength={24}
                      placeholder="例如：大学物理、数字逻辑与EDA设计、高数"
                      value={customSubject}
                      onChange={(e) => setCustomSubject(e.target.value)}
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="between" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
              <span className="muted" style={{ fontSize: 11.5 }}>
                抽查答错会自动记入闪卡/错题本，攻克即刻标掌握
              </span>
              <button
                type="button"
                className="btn btn-primary"
                disabled={submitting || (mode === 'file' && !selectedFileId)}
                onClick={() => void handleLaunch()}
              >
                {submitting ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                {submitting ? '正在拆章建课…' : '立即开始带学'}
              </button>
            </div>

            {pastSessions.length > 0 && (
              <div className="col" style={{ gap: 6, marginTop: 14, paddingTop: 12, borderTop: '1px dashed var(--border-subtle)' }}>
                <div className="muted" style={{ fontSize: 12 }}>历史带学计划（点击可断点续讲）</div>
                <div className="col" style={{ gap: 6, maxHeight: 148, overflowY: 'auto' }}>
                  {pastSessions.slice(0, 6).map((s) => (
                    <div key={s.id} className="card-subtle between" style={{ padding: '7px 10px', gap: 8 }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="row" style={{ gap: 6 }}>
                          <strong style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {s.title}
                          </strong>
                          <span className="badge" style={{ fontSize: 10 }}>
                            {s.done_steps}/{s.total_steps}
                          </span>
                        </div>
                        <div className="muted" style={{ fontSize: 11 }}>
                          {s.subject_tag} · {s.status === 'completed' ? '已通关' : '已归档'}
                        </div>
                      </div>
                      <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            void onResumeSession(s.id).then(() => onClose())
                          }}
                        >
                          继续
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ color: 'var(--danger)', padding: '4px 6px' }}
                          title="删除此记录"
                          onClick={() => void onDeleteSession(s.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
