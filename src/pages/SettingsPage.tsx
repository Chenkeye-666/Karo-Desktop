import { useCallback, useEffect, useState } from 'react'
import {
  AlertCircle,
  Archive,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Download,
  Eye,
  EyeOff,
  FolderInput,
  FolderOpen,
  HardDrive,
  History,
  KeyRound,
  Loader2,
  Palette,
  PlugZap,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react'
import type { AiKeyTestResult } from '../../electron/aiKeyTester'
import type { BackupListInfo } from '../../electron/backupManager'
import type { DesktopSettings, SidecarStatus } from '../../electron/sidecar'
import type { StorageLocationInfo } from '../../electron/storageManager'
import type { UpdaterState } from '../../electron/updater'
import { api } from '../api/client'
import { SettingsThemeGrid } from '../components/ThemePalettePicker'
import { requestLosRefresh } from '../constants/losDispatch'
import { getSubjectColor, MAX_SUBJECT_LENGTH, UNCATEGORIZED_SUBJECT } from '../constants/subjects'
import { resolveAppTheme } from '../constants/themes'
import {
  hydrateAnswersFromProfile,
  loadSavedQuestionnaireAnswers,
  QUESTION_SECTIONS,
  QUESTIONNAIRE,
  type QuestionDef,
  recommendCompanionFromAnswers,
  saveQuestionnaireAnswers,
} from '../constants/questionnaire'
import type { DataRequestItem, LoginDevice, UserAccount, UserProfile } from '../types/api'

interface SettingsPageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  sidecarStatus: SidecarStatus | null
  desktopSettings: DesktopSettings
  onSaveDesktopSettings: (next: Partial<DesktopSettings>, restart?: boolean) => Promise<void>
  onRestartBackend: () => Promise<void>
  onUserUpdated: (user: UserAccount) => void
  onOpenGuide: () => void
  userSubjects: string[]
  onAddSubject: (rawName: string) => string | null
  onRemoveSubject: (name: string) => void
  onResetSubjects: () => void
}

type SettingsTab = 'ai' | 'profile' | 'questionnaire' | 'privacy'

const REQUEST_TYPE_LABELS: Record<string, string> = {
  export: '数据导出',
  delete: '账号注销',
}

const REQUEST_STATUS_LABELS: Record<string, string> = {
  completed: '已完成',
  pending: '处理中',
  scheduled: '冷静期中',
  cancelled: '已撤回',
  canceled: '已撤回',
  failed: '失败',
}

export function SettingsPage({
  onToast,
  sidecarStatus,
  desktopSettings,
  onSaveDesktopSettings,
  onRestartBackend,
  onUserUpdated,
  onOpenGuide,
  userSubjects,
  onAddSubject,
  onRemoveSubject,
  onResetSubjects,
}: SettingsPageProps) {
  const [tab, setTab] = useState<SettingsTab>('ai')
  const [showDiagnostics, setShowDiagnostics] = useState(false)
  const [subjectDraft, setSubjectDraft] = useState('')
  const [storageInfo, setStorageInfo] = useState<StorageLocationInfo | null>(null)
  const [migratingDir, setMigratingDir] = useState(false)
  const [backupInfo, setBackupInfo] = useState<BackupListInfo | null>(null)
  const [backupBusy, setBackupBusy] = useState<'idle' | 'creating' | 'restoring'>('idle')
  const [updaterState, setUpdaterState] = useState<UpdaterState | null>(null)

  useEffect(() => {
    const bridge = window.karoDesktop
    if (!bridge) return
    void bridge.getStorageInfo().then(setStorageInfo).catch(() => null)
    void bridge.listBackups().then(setBackupInfo).catch(() => null)
    void bridge.getUpdaterState().then(setUpdaterState).catch(() => null)
    return bridge.onUpdaterStateChanged((st) => setUpdaterState(st))
  }, [])

  async function handleCreateBackup(choosePath = false) {
    if (!window.karoDesktop || backupBusy !== 'idle') return
    setBackupBusy('creating')
    try {
      const res = await window.karoDesktop.createBackup(choosePath)
      if (res.canceled) return
      if (res.error) {
        onToast(res.error, 'error')
        return
      }
      if (res.list) setBackupInfo(res.list)
      onToast(
        choosePath && res.record
          ? `已导出备份：${res.record.filename}`
          : `已完成备份：${res.record?.filename || 'xingye-backup.zip'}`,
        'success'
      )
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建备份失败', 'error')
    } finally {
      setBackupBusy('idle')
    }
  }

  async function handleRestoreBackup(zipPath?: string) {
    if (!window.karoDesktop || backupBusy !== 'idle') return
    setBackupBusy('restoring')
    try {
      const res = await window.karoDesktop.restoreBackup(zipPath)
      if (res.canceled) return
      if (res.error) {
        onToast(res.error, 'error')
        return
      }
      if (res.restored) {
        onToast(`已恢复 ${res.restoredFiles ?? 0} 个文件，星页正在重启生效…`, 'success')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '恢复备份失败', 'error')
    } finally {
      setBackupBusy('idle')
    }
  }

  async function handleCheckUpdates() {
    if (!window.karoDesktop) return
    const next = await window.karoDesktop.checkForUpdates().catch(() => null)
    if (next) setUpdaterState(next)
  }

  async function handleDownloadUpdate() {
    if (!window.karoDesktop) return
    const next = await window.karoDesktop.downloadUpdate().catch(() => null)
    if (next) setUpdaterState(next)
  }

  function formatBytesHuman(bytes: number): string {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }

  async function handleMigrateDataDir() {
    if (!window.karoDesktop || migratingDir) return
    setMigratingDir(true)
    try {
      const res = await window.karoDesktop.migrateDataDir()
      if (res.canceled) return
      if (res.error) {
        onToast(res.error, 'error')
        return
      }
      if (res.migrated) {
        onToast(`数据已迁移至 ${res.targetDir}，星页正在重启生效…`, 'success')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '迁移失败', 'error')
    } finally {
      setMigratingDir(false)
    }
  }

  const [form, setForm] = useState<DesktopSettings>(desktopSettings)
  const [savingAi, setSavingAi] = useState(false)
  const [showApiKey, setShowApiKey] = useState(false)
  const [testingAi, setTestingAi] = useState(false)
  const [aiTestResult, setAiTestResult] = useState<AiKeyTestResult | null>(null)

  const [me, setMe] = useState<UserAccount | null>(null)
  const [nickname, setNickname] = useState('')
  const [grade, setGrade] = useState('')
  const [major, setMajor] = useState('')
  const [goal, setGoal] = useState('')

  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [privacy, setPrivacy] = useState({ show_online: true, personalized_rec: true, push_enabled: true })
  const [devices, setDevices] = useState<LoginDevice[]>([])
  const [dataRequests, setDataRequests] = useState<DataRequestItem[]>([])
  const [deleteConfirm, setDeleteConfirm] = useState('')

  const [answers, setAnswers] = useState<Record<string, unknown>>(() => loadSavedQuestionnaireAnswers())
  const [quizMode, setQuizMode] = useState<'quick' | 'full'>('quick')
  const [activeSectionIdx, setActiveSectionIdx] = useState(0)
  const [submittingQ, setSubmittingQ] = useState(false)

  useEffect(() => {
    setForm(desktopSettings)
  }, [desktopSettings])

  useEffect(() => {
    const onTourStep = (e: Event) => {
      const detail = (e as CustomEvent<{ nav?: string; stepId?: string }>).detail
      if (detail?.nav === 'settings' && detail?.stepId === 'settings-ai') {
        setTab('ai')
      }
    }
    window.addEventListener('xingye:tour-step', onTourStep)
    return () => window.removeEventListener('xingye:tour-step', onTourStep)
  }, [])

  const loadAccountData = useCallback(async () => {
    try {
      const [meRes, profRes, devRes, reqRes] = await Promise.all([
        api.getMe(),
        api.getProfile(),
        api.getDevices(),
        api.listDataRequests(1, 20),
      ])
      setMe(meRes)
      setNickname(meRes.nickname || '')
      setGrade(meRes.grade || '')
      setMajor(meRes.major || '')
      setGoal(meRes.goal || '')
      setProfile(profRes)
      setAnswers((prev) => {
        const hasLocal = Object.values(prev).some(
          (v) => v !== null && v !== '' && (!Array.isArray(v) || v.length > 0)
        )
        if (hasLocal) return prev
        const hydrated = hydrateAnswersFromProfile(profRes)
        if (Object.keys(hydrated).length > 0) {
          saveQuestionnaireAnswers(hydrated)
          return hydrated
        }
        return prev
      })
      setPrivacy({
        show_online: profRes.privacy?.show_online ?? profRes.show_online ?? true,
        personalized_rec: profRes.privacy?.personalized_rec ?? profRes.personalized_rec ?? true,
        push_enabled: profRes.privacy?.push_enabled ?? profRes.push_enabled ?? true,
      })
      setDevices(devRes.items || [])
      setDataRequests(reqRes.items || [])
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载账号信息失败', 'error')
    }
  }, [onToast])

  useEffect(() => {
    void loadAccountData()
  }, [loadAccountData])

  async function handleSaveAi() {
    setSavingAi(true)
    try {
      await onSaveDesktopSettings(form, true)
      onToast('配置已保存并生效', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败', 'error')
    } finally {
      setSavingAi(false)
    }
  }

  async function handleTestAiKey() {
    if (testingAi) return
    if (!window.karoDesktop?.testAiConfig) {
      onToast('当前环境不支持直连检测，请在桌面端使用', 'info')
      return
    }
    setTestingAi(true)
    setAiTestResult(null)
    try {
      const res = await window.karoDesktop.testAiConfig({
        llmApiKey: form.llmApiKey,
        llmBaseUrl: form.llmBaseUrl,
        llmModel: form.llmModel,
        visionApiKey: form.visionApiKey,
        visionBaseUrl: form.visionBaseUrl,
        visionModel: form.visionModel,
      })
      setAiTestResult(res)
      if (res.ok) {
        onToast(
          res.vision
            ? `密钥检测通过（对话 ${res.llm.latencyMs}ms · 识图 ${res.vision.latencyMs}ms）`
            : `密钥有效，模型「${res.llm.model}」已连通（${res.llm.latencyMs}ms）`,
          'success'
        )
      } else {
        const failed = !res.llm.ok ? res.llm : res.vision!
        onToast(failed.message, 'error')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '检测失败，请稍后重试', 'error')
    } finally {
      setTestingAi(false)
    }
  }

  async function handleSaveMe() {
    try {
      const updated = await api.updateMe({ nickname, grade, major, goal })
      setMe(updated)
      onUserUpdated(updated)
      onToast('个人资料已更新', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存资料失败', 'error')
    }
  }

  async function handleTogglePrivacy(key: 'show_online' | 'personalized_rec' | 'push_enabled') {
    const nextVal = !privacy[key]
    try {
      const res = await api.updatePrivacy({ [key]: nextVal })
      setPrivacy(res)
      if (key === 'push_enabled' || key === 'personalized_rec') {
        requestLosRefresh({ useAi: nextVal, silent: true })
      }
      onToast('隐私偏好已实时生效', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新隐私设置失败', 'error')
    }
  }

  async function handleRevokeDevice(id: number) {
    try {
      await api.revokeDevice(id)
      setDevices((prev) => prev.filter((d) => d.id !== id))
      onToast('设备已下线', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '下线设备失败', 'error')
    }
  }

  async function handleExportData() {
    try {
      const res = await api.createDataExport()
      const jsonText = JSON.stringify(res.export_data, null, 2)
      const filename = `xingye-export-${new Date().toISOString().slice(0, 10)}.json`
      if (window.karoDesktop) {
        const savedPath = await window.karoDesktop.saveJsonFile(filename, jsonText)
        onToast(`学习数据已导出至：${savedPath}`, 'success')
      } else {
        const blob = new Blob([jsonText], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        a.click()
        URL.revokeObjectURL(url)
        onToast('学习数据已开始下载', 'success')
      }
      await loadAccountData()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导出失败', 'error')
    }
  }

  async function handleRequestDelete() {
    try {
      await api.requestAccountDelete(deleteConfirm, '桌面端申请')
      setDeleteConfirm('')
      onToast('已进入 7 天冷静期，期间随时可撤回', 'info')
      await loadAccountData()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '申请失败', 'error')
    }
  }

  async function handleCancelDelete() {
    try {
      await api.cancelAccountDelete('桌面端撤回')
      onToast('已撤回注销申请', 'success')
      await loadAccountData()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '撤回失败', 'error')
    }
  }

  function updateAnswer(qid: string, nextVal: unknown) {
    setAnswers((prev) => {
      const next = { ...prev, [qid]: nextVal }
      saveQuestionnaireAnswers(next)
      return next
    })
  }

  async function handleSubmitQuestionnaire() {
    setSubmittingQ(true)
    try {
      const payload = QUESTIONNAIRE.map((q) => ({
        question_id: q.id,
        value: answers[q.id] ?? null,
      }))
      const updated = await api.submitQuestionnaire(payload)
      saveQuestionnaireAnswers(answers)
      setProfile(updated)
      onToast('学习画像已保存，已为你更新学伴偏好', 'success')
      setTab('profile')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '提交问卷失败', 'error')
    } finally {
      setSubmittingQ(false)
    }
  }

  const isAnswered = (val: unknown) =>
    val !== null && val !== undefined && val !== '' && (!Array.isArray(val) || val.length > 0)

  const quickQuestions = QUESTIONNAIRE.filter((q) => q.quickCore)
  const activeSection = QUESTION_SECTIONS[activeSectionIdx] || QUESTION_SECTIONS[0]
  const visibleQuestions: QuestionDef[] =
    quizMode === 'quick'
      ? quickQuestions
      : QUESTIONNAIRE.filter((q) => q.sectionId === activeSection.id)

  const answeredCount = QUESTIONNAIRE.filter((q) => isAnswered(answers[q.id])).length
  const quickAnsweredCount = quickQuestions.filter((q) => isAnswered(answers[q.id])).length
  const recommendation = recommendCompanionFromAnswers(answers, profile)

  const allTagGroups = [
    { label: '性格特征', list: profile?.tags?.personality ?? profile?.personality ?? [] },
    { label: '学习习惯', list: profile?.tags?.habits ?? profile?.habits ?? [] },
    { label: '审美偏好', list: profile?.tags?.aesthetic ?? profile?.aesthetic ?? [] },
    { label: '薄弱环节', list: profile?.tags?.weakness ?? profile?.weakness ?? [] },
    { label: '情绪倾向', list: profile?.tags?.emotion_tendency ?? profile?.emotion_tendency ?? [] },
  ]

  return (
    <div className="page-scroll">
      <div className="page-header">
        <div>
          <h1 className="page-title">设置</h1>
          <p className="page-desc">管理 AI 服务、个人资料与桌面使用偏好</p>
        </div>
        <div className="tabs">
          <button className={`tab ${tab === 'ai' ? 'active' : ''}`} onClick={() => setTab('ai')}>
            <KeyRound size={13} /> 通用与 AI
          </button>
          <button className={`tab ${tab === 'profile' ? 'active' : ''}`} onClick={() => setTab('profile')}>
            <User size={13} /> 个人资料
          </button>
          <button className={`tab ${tab === 'questionnaire' ? 'active' : ''}`} onClick={() => setTab('questionnaire')}>
            学习画像
          </button>
          <button className={`tab ${tab === 'privacy' ? 'active' : ''}`} onClick={() => setTab('privacy')}>
            <Shield size={13} /> 隐私与数据
          </button>
        </div>
      </div>

      {tab === 'ai' && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="card col" data-tour="settings-ai">
            <div className="card-title">AI 模型配置</div>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>API 密钥（仅在本机加密保存）</div>
              <div className="ai-key-input-wrap">
                <input
                  type={showApiKey ? 'text' : 'password'}
                  className="input"
                  placeholder="sk-..."
                  value={form.llmApiKey}
                  onChange={(e) => {
                    setForm({ ...form, llmApiKey: e.target.value })
                    setAiTestResult(null)
                  }}
                />
                <button
                  type="button"
                  className="ai-key-eye-btn"
                  title={showApiKey ? '隐藏密钥' : '显示密钥'}
                  aria-label={showApiKey ? '隐藏密钥' : '显示密钥'}
                  onClick={() => setShowApiKey((v) => !v)}
                >
                  {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </label>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>接口地址</div>
              <input
                className="input"
                value={form.llmBaseUrl}
                onChange={(e) => {
                  setForm({ ...form, llmBaseUrl: e.target.value })
                  setAiTestResult(null)
                }}
              />
            </label>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>对话与解题模型</div>
              <input
                className="input"
                placeholder="例如 deepseek-chat / gpt-4o-mini"
                value={form.llmModel}
                onChange={(e) => {
                  setForm({ ...form, llmModel: e.target.value })
                  setAiTestResult(null)
                }}
              />
            </label>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>识图模型（选填，用于截图识题）</div>
              <input
                className="input"
                placeholder="例如 qwen-vl-plus"
                value={form.visionModel}
                onChange={(e) => {
                  setForm({ ...form, visionModel: e.target.value })
                  setAiTestResult(null)
                }}
              />
            </label>
            <div className="grid-2">
              <label>
                <div className="muted" style={{ marginBottom: 4 }}>每日对话与解题上限</div>
                <input type="number" className="input" value={form.aiDailyQuota} onChange={(e) => setForm({ ...form, aiDailyQuota: Number(e.target.value) })} />
              </label>
              <label>
                <div className="muted" style={{ marginBottom: 4 }}>每日识图上限</div>
                <input type="number" className="input" value={form.ocrDailyQuota} onChange={(e) => setForm({ ...form, ocrDailyQuota: Number(e.target.value) })} />
              </label>
            </div>

            {aiTestResult && (
              <div className={`ai-key-status ${aiTestResult.ok ? 'is-ok' : 'is-err'}`} role="status">
                <div className="ai-key-status-row">
                  {aiTestResult.ok ? (
                    <CheckCircle2 size={15} className="ai-key-status-ico" />
                  ) : (
                    <AlertCircle size={15} className="ai-key-status-ico" />
                  )}
                  <div className="ai-key-status-body">
                    <div className="ai-key-status-title">{aiTestResult.llm.message}</div>
                    {aiTestResult.llm.detail && !aiTestResult.llm.ok && (
                      <div className="ai-key-status-detail">服务商返回：{aiTestResult.llm.detail}</div>
                    )}
                    {aiTestResult.vision && (
                      <div className="ai-key-status-vision">
                        <span>识图模型（{aiTestResult.vision.model}）：</span>
                        <span>{aiTestResult.vision.message}</span>
                        {aiTestResult.vision.detail && !aiTestResult.vision.ok && (
                          <div className="ai-key-status-detail">服务商返回：{aiTestResult.vision.detail}</div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="row" style={{ gap: 10 }}>
              <button
                type="button"
                className="btn"
                style={{ flex: 1 }}
                disabled={testingAi || savingAi}
                onClick={() => void handleTestAiKey()}
              >
                {testingAi ? <Loader2 size={14} className="spin" /> : <PlugZap size={14} />}
                {testingAi ? '正在检测连通性…' : '检测密钥是否有效'}
              </button>
              <button className="btn btn-primary" style={{ flex: 1 }} disabled={savingAi || testingAi} onClick={() => void handleSaveAi()}>
                <Save size={14} /> {savingAi ? '正在应用配置…' : '保存并生效'}
              </button>
            </div>
          </div>

          <div className="col" style={{ gap: 16 }}>
            <div className="card col">
              <div className="card-title">
                <span className="row"><Palette size={15} color="var(--accent)" /> 外观主题色盘</span>
                <span className="muted" style={{ fontSize: 12 }}>当前：{resolveAppTheme(form.theme).label}</span>
              </div>
              <SettingsThemeGrid
                currentTheme={form.theme}
                onSelectTheme={(nextTheme) => {
                  const next = { ...form, theme: nextTheme }
                  setForm(next)
                  void onSaveDesktopSettings({ theme: nextTheme }, false)
                }}
              />
            </div>

            <div className="card col">
              <div className="card-title">
                <span className="row"><BookOpen size={15} color="var(--accent)" /> 我的学习科目</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={onResetSubjects}>
                  恢复默认
                </button>
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                自定义后将同步到专注圣殿、学习智脑与 AI 解题室，移除科目不会删掉历史记录。
              </div>
              <form
                className="row"
                style={{ gap: 8 }}
                onSubmit={(e) => {
                  e.preventDefault()
                  const added = onAddSubject(subjectDraft)
                  if (added) setSubjectDraft('')
                }}
              >
                <input
                  className="input"
                  value={subjectDraft}
                  maxLength={MAX_SUBJECT_LENGTH}
                  placeholder="输入想学习的科目（如：数据结构、日语、经济学…）"
                  onChange={(e) => setSubjectDraft(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm" style={{ flexShrink: 0, padding: '8px 14px' }}>
                  <Plus size={13} /> 添加
                </button>
              </form>
              <div className="chips">
                <span className="chip subject-chip pinned" title="系统默认兜底分类">
                  <span className="subject-dot" style={{ background: getSubjectColor(UNCATEGORIZED_SUBJECT) }} />
                  {UNCATEGORIZED_SUBJECT}
                </span>
                {userSubjects.map((s) => (
                  <span key={s} className="chip subject-chip editing">
                    <span className="subject-dot" style={{ background: getSubjectColor(s) }} />
                    <span>{s}</span>
                    <button
                      type="button"
                      className="chip-remove-btn"
                      title={`移除「${s}」`}
                      aria-label={`移除科目 ${s}`}
                      onClick={() => onRemoveSubject(s)}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div className="card col">
              <div className="card-title">
                <span className="row"><SlidersHorizontal size={15} color="var(--accent)" /> 桌面体验</span>
              </div>

              <label className="card-subtle between" style={{ cursor: 'pointer' }}>
                <div>
                  <strong style={{ fontSize: 13 }}>关闭窗口时最小化到系统托盘</strong>
                  <div className="muted" style={{ fontSize: 11.5 }}>后台保持计时与音乐运行，可在托盘右键完全退出</div>
                </div>
                <input
                  type="checkbox"
                  checked={form.closeToTray}
                  onChange={(e) => {
                    const next = { ...form, closeToTray: e.target.checked }
                    setForm(next)
                    void onSaveDesktopSettings({ closeToTray: e.target.checked }, false)
                  }}
                />
              </label>

              <label className="card-subtle between" style={{ cursor: 'pointer' }}>
                <div>
                  <strong style={{ fontSize: 13 }}>开始专注时自动进入全屏</strong>
                  <div className="muted" style={{ fontSize: 11.5 }}>启动计时后直接切换至沉浸自习室画面</div>
                </div>
                <input
                  type="checkbox"
                  checked={form.focusAutoImmersive}
                  onChange={(e) => {
                    const next = { ...form, focusAutoImmersive: e.target.checked }
                    setForm(next)
                    void onSaveDesktopSettings({ focusAutoImmersive: e.target.checked }, false)
                  }}
                />
              </label>

              <label className="card-subtle between" style={{ cursor: 'pointer' }}>
                <div>
                  <strong style={{ fontSize: 13 }}>开始专注时自动开启勿扰</strong>
                  <div className="muted" style={{ fontSize: 11.5 }}>自动静音外部聊天与通知声音，结束时自动恢复</div>
                </div>
                <input
                  type="checkbox"
                  checked={form.focusAutoDnd}
                  onChange={(e) => {
                    const next = { ...form, focusAutoDnd: e.target.checked }
                    setForm(next)
                    void onSaveDesktopSettings({ focusAutoDnd: e.target.checked }, false)
                  }}
                />
              </label>

              {storageInfo && (
                <div className="card-subtle col" style={{ gap: 8 }}>
                  <div className="between">
                    <span className="row" style={{ gap: 6, fontWeight: 600, fontSize: 13 }}>
                      <HardDrive size={14} color="var(--accent)" /> 数据存储位置
                    </span>
                    <span className="badge">{formatBytesHuman(storageInfo.businessBytes)}</span>
                  </div>
                  <div
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 12,
                      color: 'var(--text-primary)',
                      wordBreak: 'break-all',
                      padding: '6px 9px',
                      borderRadius: 8,
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    {storageInfo.currentDir}
                  </div>
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    数据库、学习资料、动态壁纸、纯音乐与自定义学伴素材均保存在此目录，更换位置会自动安全迁移并重启。
                  </div>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={migratingDir}
                      onClick={() => void handleMigrateDataDir()}
                    >
                      <FolderInput size={13} color="var(--accent)" />
                      {migratingDir ? '正在安全迁移…' : '更改存储位置'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void window.karoDesktop?.openDataDir()}
                    >
                      <FolderOpen size={13} /> 打开资料夹
                    </button>
                  </div>
                </div>
              )}

              {backupInfo && (
                <div className="card-subtle col" style={{ gap: 8 }}>
                  <div className="between">
                    <span className="row" style={{ gap: 6, fontWeight: 600, fontSize: 13 }}>
                      <Archive size={14} color="var(--teal)" /> 数据备份与恢复
                    </span>
                    <span className="badge badge-teal">
                      每 {backupInfo.weeklyIntervalDays} 天自动备份 · 留存 {backupInfo.maxAutoKeep} 份
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.5 }}>
                    完整打包数据库、资料、壁纸、音乐与学伴素材为 `.zip`；恢复前会自动保留一份 `pre-restore` 安全快照。
                    {backupInfo.lastAutoBackupAt && (
                      <> · 最近自动备份：{new Date(backupInfo.lastAutoBackupAt).toLocaleString('zh-CN')}</>
                    )}
                  </div>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={backupBusy !== 'idle'}
                      onClick={() => void handleCreateBackup(false)}
                    >
                      <Archive size={13} />
                      {backupBusy === 'creating' ? '正在打包备份…' : '立即备份'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={backupBusy !== 'idle'}
                      onClick={() => void handleCreateBackup(true)}
                    >
                      <Download size={13} /> 导出备份到…
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={backupBusy !== 'idle'}
                      onClick={() => void handleRestoreBackup()}
                    >
                      <RotateCcw size={13} color="var(--accent)" />
                      {backupBusy === 'restoring' ? '正在恢复…' : '从备份恢复'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void window.karoDesktop?.openBackupsDir()}
                    >
                      <FolderOpen size={13} /> 备份目录
                    </button>
                  </div>
                  {backupInfo.backups.length > 0 && (
                    <div className="col" style={{ gap: 6, marginTop: 2 }}>
                      <div className="row muted" style={{ fontSize: 11.5, gap: 5 }}>
                        <History size={12} /> 最近备份记录（共 {backupInfo.backups.length} 份）
                      </div>
                      {backupInfo.backups.slice(0, 5).map((b) => (
                        <div
                          key={b.filename}
                          className="between"
                          style={{
                            padding: '6px 9px',
                            borderRadius: 8,
                            background: 'var(--bg-input)',
                            border: '1px solid var(--border-subtle)',
                            fontSize: 12,
                            gap: 8,
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  fontFamily: 'var(--font-mono)',
                                  fontSize: 11.5,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {b.filename}
                              </span>
                              <span className={`badge ${b.kind === 'auto' ? 'badge-teal' : b.kind === 'pre-restore' ? 'badge-gold' : ''}`}>
                                {b.kind === 'auto' ? '自动' : b.kind === 'pre-restore' ? '恢复前快照' : '手动'}
                              </span>
                            </div>
                            <div className="muted" style={{ fontSize: 11 }}>
                              {new Date(b.createdAt).toLocaleString('zh-CN')} · {formatBytesHuman(b.sizeBytes)}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={backupBusy !== 'idle'}
                            onClick={() => void handleRestoreBackup(b.fullPath)}
                          >
                            恢复
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {updaterState && (
                <div className="card-subtle col" style={{ gap: 8 }}>
                  <div className="between">
                    <span className="row" style={{ gap: 6, fontWeight: 600, fontSize: 13 }}>
                      <Sparkles size={14} color="var(--accent)" /> 版本与自动更新
                    </span>
                    <span className="badge">v{updaterState.currentVersion}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                    {updaterState.message}
                  </div>
                  {updaterState.status === 'downloading' && (
                    <div
                      style={{
                        height: 6,
                        borderRadius: 999,
                        background: 'var(--bg-input)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${updaterState.percent}%`,
                          height: '100%',
                          background: 'var(--accent)',
                          transition: 'width 0.25s ease',
                        }}
                      />
                    </div>
                  )}
                  {updaterState.releaseNotes && (updaterState.status === 'available' || updaterState.status === 'downloaded') && (
                    <div
                      className="muted"
                      style={{
                        fontSize: 11.5,
                        padding: '6px 9px',
                        borderRadius: 8,
                        background: 'var(--bg-input)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      {updaterState.releaseNotes}
                    </div>
                  )}
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    {updaterState.status !== 'unsupported' &&
                      updaterState.status !== 'downloading' &&
                      updaterState.status !== 'downloaded' && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={updaterState.status === 'checking'}
                          onClick={() => void handleCheckUpdates()}
                        >
                          <RefreshCw size={13} />
                          {updaterState.status === 'checking' ? '正在检查…' : '检查更新'}
                        </button>
                      )}
                    {updaterState.status === 'available' && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void handleDownloadUpdate()}
                      >
                        <Download size={13} /> 下载新版本 v{updaterState.availableVersion}
                      </button>
                    )}
                    {updaterState.status === 'downloaded' && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void window.karoDesktop?.installUpdate()}
                      >
                        <RefreshCw size={13} /> 重启并安装 v{updaterState.availableVersion}
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="row" style={{ marginTop: 4 }}>
                <button className="btn btn-sm" onClick={onOpenGuide}>
                  <Compass size={13} color="var(--teal)" /> 重新查看新手引导
                </button>
                {!storageInfo && (
                  <button className="btn btn-sm" onClick={() => void window.karoDesktop?.openDataDir()}>
                    <FolderOpen size={13} /> 打开本地资料夹
                  </button>
                )}
              </div>
            </div>

            <div className="card" style={{ padding: '14px 18px' }}>
              <div className="between" style={{ cursor: 'pointer' }} onClick={() => setShowDiagnostics((v) => !v)}>
                <span className="muted" style={{ fontWeight: 600 }}>故障排查</span>
                {showDiagnostics ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </div>
              {showDiagnostics && (
                <div className="col" style={{ marginTop: 12, gap: 10 }}>
                  <div className="between" style={{ fontSize: 13 }}>
                    <span>
                      本地服务状态：
                      <span className={`badge ${sidecarStatus?.running ? 'badge-success' : 'badge-danger'}`} style={{ marginLeft: 6 }}>
                        {sidecarStatus?.running ? '正常' : '异常'}
                      </span>
                    </span>
                    <button className="btn btn-sm" onClick={() => void onRestartBackend()}>
                      <RefreshCw size={12} /> 重启服务
                    </button>
                  </div>
                  {sidecarStatus?.lastError && <div className="badge badge-danger">{sidecarStatus.lastError}</div>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'profile' && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="card col">
            <div className="card-title">基础学习资料</div>
            <div className="muted">当前账号：{me?.phone || '—'}</div>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>昵称</div>
              <input className="input" maxLength={20} value={nickname} onChange={(e) => setNickname(e.target.value)} />
            </label>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>阶段 / 年级</div>
              <input className="input" maxLength={16} value={grade} onChange={(e) => setGrade(e.target.value)} />
            </label>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>专业方向</div>
              <input className="input" maxLength={32} value={major} onChange={(e) => setMajor(e.target.value)} />
            </label>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>备考目标</div>
              <input className="input" maxLength={128} value={goal} onChange={(e) => setGoal(e.target.value)} />
            </label>
            <button className="btn btn-primary" onClick={() => void handleSaveMe()}>
              <Save size={14} /> 保存资料
            </button>
          </div>

          <div className="card col">
            <div className="card-title">
              <span>学习画像标签</span>
              <button className="btn btn-sm btn-primary" onClick={() => setTab('questionnaire')}>
                {answeredCount > 0 ? '修改画像问卷' : '填写画像问卷'}
              </button>
            </div>
            {(answeredCount > 0 || allTagGroups.some((g) => g.list.length > 0)) && (
              <div
                className="card-subtle"
                style={{
                  borderColor: 'var(--accent)',
                  background: 'var(--accent-soft)',
                  padding: '10px 12px',
                }}
              >
                <div className="row" style={{ gap: 6, marginBottom: 4 }}>
                  <Sparkles size={13} color="var(--accent)" />
                  <strong style={{ fontSize: 13 }}>最契合你的星页学伴：{recommendation.name}</strong>
                </div>
                <div className="muted" style={{ fontSize: 12, lineHeight: 1.55 }}>
                  {recommendation.reason}
                </div>
              </div>
            )}
            {profile?.derived_tags && profile.derived_tags.length > 0 && (
              <div>
                <div className="muted" style={{ marginBottom: 6 }}>关键派生标签</div>
                <div className="chips">
                  {profile.derived_tags.map((t) => <span key={t} className="badge badge-gold">{t}</span>)}
                </div>
              </div>
            )}
            {allTagGroups.map((g) => (
              <div key={g.label}>
                <div className="muted" style={{ marginBottom: 5 }}>{g.label}</div>
                <div className="chips">
                  {g.list.length > 0 ? g.list.map((t) => <span key={t} className="badge">{t}</span>) : <span className="muted">尚未评估</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'questionnaire' && (
        <div className="card col" style={{ gap: 14 }}>
          <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <strong style={{ fontFamily: 'var(--font-serif)', fontSize: 18 }}>定制你的学习画像</strong>
              <div className="muted" style={{ marginTop: 2 }}>
                已作答 {answeredCount} / 25 题（所有题目均可跳过，已选答案会自动保留）
              </div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <div className="tabs">
                <button
                  className={`tab ${quizMode === 'quick' ? 'active' : ''}`}
                  onClick={() => setQuizMode('quick')}
                >
                  极速 8 题（{quickAnsweredCount}/8）
                </button>
                <button
                  className={`tab ${quizMode === 'full' ? 'active' : ''}`}
                  onClick={() => setQuizMode('full')}
                >
                  完整 25 题（分 5 章）
                </button>
              </div>
              <button className="btn btn-primary" disabled={submittingQ} onClick={() => void handleSubmitQuestionnaire()}>
                {submittingQ ? '保存中…' : '保存并生成画像'}
              </button>
            </div>
          </div>

          <div style={{ height: 5, borderRadius: 99, background: 'var(--bg-input)', overflow: 'hidden' }}>
            <div
              style={{
                width: `${Math.round(
                  ((quizMode === 'quick' ? quickAnsweredCount : answeredCount) /
                    (quizMode === 'quick' ? quickQuestions.length : QUESTIONNAIRE.length)) *
                    100
                )}%`,
                height: '100%',
                background: 'var(--accent)',
                transition: 'width 0.3s ease',
              }}
            />
          </div>

          {quizMode === 'full' && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {QUESTION_SECTIONS.map((sec, idx) => {
                const secQs = QUESTIONNAIRE.filter((q) => q.sectionId === sec.id)
                const secDone = secQs.filter((q) => isAnswered(answers[q.id])).length
                return (
                  <button
                    key={sec.id}
                    className={`chip ${activeSectionIdx === idx ? 'selected' : ''}`}
                    onClick={() => setActiveSectionIdx(idx)}
                  >
                    {idx + 1}. {sec.title}（{secDone}/{secQs.length}）
                  </button>
                )
              })}
            </div>
          )}

          <div className="col" style={{ gap: 12 }}>
            {visibleQuestions.map((q, idx) => {
              const val = answers[q.id]
              return (
                <div key={q.id} className="card-subtle" style={{ padding: '14px 16px' }}>
                  <div className="between" style={{ marginBottom: 4, gap: 8 }}>
                    <strong style={{ fontSize: 14.5 }}>
                      {idx + 1}. {q.title}
                    </strong>
                    <span className="muted" style={{ fontSize: 11.5, flexShrink: 0 }}>
                      {q.section}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
                    {q.hint}
                  </div>
                  {q.type === 'single' && (
                    <div className="chips">
                      {q.options?.map((opt) => (
                        <button
                          key={opt.value}
                          className={`chip ${val === opt.value ? 'selected' : ''}`}
                          onClick={() => updateAnswer(q.id, val === opt.value ? null : opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {q.type === 'multi' && (
                    <div className="chips">
                      {q.options?.map((opt) => {
                        const arr = Array.isArray(val) ? (val as string[]) : []
                        const active = arr.includes(opt.value)
                        return (
                          <button
                            key={opt.value}
                            className={`chip ${active ? 'selected' : ''}`}
                            onClick={() => {
                              const next = active ? arr.filter((x) => x !== opt.value) : [...arr, opt.value]
                              updateAnswer(q.id, next)
                            }}
                          >
                            {opt.label}
                          </button>
                        )
                      })}
                    </div>
                  )}
                  {q.type === 'scale' && (
                    <div className="chips">
                      {q.scaleSteps?.map((step) => (
                        <button
                          key={step.value}
                          className={`chip ${val === step.value ? 'selected' : ''}`}
                          onClick={() => updateAnswer(q.id, val === step.value ? null : step.value)}
                        >
                          {step.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className="between" style={{ paddingTop: 4 }}>
            {quizMode === 'full' ? (
              <div className="row" style={{ gap: 8 }}>
                <button
                  className="btn btn-sm"
                  disabled={activeSectionIdx === 0}
                  onClick={() => setActiveSectionIdx((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={14} /> 上一章
                </button>
                <button
                  className="btn btn-sm"
                  disabled={activeSectionIdx >= QUESTION_SECTIONS.length - 1}
                  onClick={() => setActiveSectionIdx((i) => Math.min(QUESTION_SECTIONS.length - 1, i + 1))}
                >
                  下一章 <ChevronRight size={14} />
                </button>
              </div>
            ) : (
              <button className="btn btn-ghost btn-sm" onClick={() => setQuizMode('full')}>
                想填得更细致？切换到完整 25 题 →
              </button>
            )}
            <button className="btn btn-primary" disabled={submittingQ} onClick={() => void handleSubmitQuestionnaire()}>
              {submittingQ ? '保存中…' : '保存并生成画像'}
            </button>
          </div>
        </div>
      )}

      {tab === 'privacy' && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="card col">
            <div className="card-title">隐私与通知开关</div>
            {[
              { key: 'personalized_rec' as const, title: '学伴个性化长期记忆', desc: '关闭后立即停用记忆提炼、对话注入与检索' },
              { key: 'push_enabled' as const, title: '学伴主动关怀', desc: '07:30–22:30 内按情绪与间隔温和触发' },
              { key: 'show_online' as const, title: '在线学习状态', desc: '用于后续共学状态展示' },
            ].map((item) => (
              <div key={item.key} className="card-subtle between">
                <div>
                  <strong>{item.title}</strong>
                  <div className="muted">{item.desc}</div>
                </div>
                <button
                  className={`btn btn-sm ${privacy[item.key] ? 'btn-primary' : ''}`}
                  onClick={() => void handleTogglePrivacy(item.key)}
                >
                  {privacy[item.key] ? '已开启' : '已关闭'}
                </button>
              </div>
            ))}

            <div className="card-title" style={{ marginTop: 8 }}>登录设备（{devices.length}）</div>
            <div className="col" style={{ gap: 8 }}>
              {devices.map((d) => {
                const isCurrent = d.device_id === api.getCurrentDeviceId()
                return (
                  <div key={d.id} className="card-subtle between">
                    <div>
                      <strong>{isCurrent ? '当前电脑' : d.platform === 'desktop' ? '桌面设备' : '其他设备'}</strong>
                      {isCurrent && <span className="badge badge-success" style={{ marginLeft: 8 }}>使用中</span>}
                      <div className="muted">最近活跃：{d.last_active_at ? new Date(d.last_active_at).toLocaleString() : '—'}</div>
                    </div>
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={isCurrent}
                      onClick={() => void handleRevokeDevice(d.id)}
                    >
                      <Trash2 size={12} /> {isCurrent ? '当前' : '下线'}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="card col">
            <div className="card-title">数据备份与账号管理</div>
            <button className="btn btn-gold" onClick={() => void handleExportData()}>
              <Download size={15} /> 导出全部个人学习数据
            </button>

            <div className="card-subtle col">
              <strong style={{ color: 'var(--danger)' }}>注销账号（7 天冷静期）</strong>
              <div className="row">
                <input
                  className="input"
                  placeholder='输入“确认注销”方可提交'
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                />
                <button className="btn btn-danger btn-sm" onClick={() => void handleRequestDelete()}>提交</button>
                <button className="btn btn-sm" onClick={() => void handleCancelDelete()}>撤回</button>
              </div>
            </div>

            <div className="muted">操作记录（{dataRequests.length}）</div>
            <div className="col" style={{ gap: 6, maxHeight: 240, overflowY: 'auto' }}>
              {dataRequests.map((r) => (
                <div key={r.id} className="card-subtle between" style={{ padding: '8px 10px', fontSize: 12.5 }}>
                  <span>
                    <span className="badge badge-gold" style={{ marginRight: 6 }}>
                      {REQUEST_TYPE_LABELS[r.request_type] || r.request_type}
                    </span>
                    {REQUEST_STATUS_LABELS[r.status] || r.status}
                    {r.scheduled_at && <span className="muted" style={{ marginLeft: 8 }}>预计执行：{new Date(r.scheduled_at).toLocaleString()}</span>}
                  </span>
                  <span className="muted">{new Date(r.created_at).toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
