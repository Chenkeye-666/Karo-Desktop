import { useCallback, useEffect, useState } from 'react'
import {
  Cpu,
  Download,
  FolderOpen,
  KeyRound,
  RefreshCw,
  Save,
  Shield,
  Trash2,
  User,
} from 'lucide-react'
import type { DesktopSettings, SidecarStatus } from '../../electron/sidecar'
import { api } from '../api/client'
import { QUESTIONNAIRE } from '../constants/questionnaire'
import type { DataRequestItem, LoginDevice, UserAccount, UserProfile } from '../types/api'

interface SettingsPageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
  sidecarStatus: SidecarStatus | null
  desktopSettings: DesktopSettings
  onSaveDesktopSettings: (next: Partial<DesktopSettings>, restart?: boolean) => Promise<void>
  onRestartBackend: () => Promise<void>
  onUserUpdated: (user: UserAccount) => void
}

type SettingsTab = 'ai' | 'profile' | 'questionnaire' | 'privacy'

export function SettingsPage({
  onToast,
  sidecarStatus,
  desktopSettings,
  onSaveDesktopSettings,
  onRestartBackend,
  onUserUpdated,
}: SettingsPageProps) {
  const [tab, setTab] = useState<SettingsTab>('ai')

  const [form, setForm] = useState<DesktopSettings>(desktopSettings)
  const [savingAi, setSavingAi] = useState(false)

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

  const [answers, setAnswers] = useState<Record<string, unknown>>({})
  const [submittingQ, setSubmittingQ] = useState(false)

  useEffect(() => {
    setForm(desktopSettings)
  }, [desktopSettings])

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
      onToast('AI 密钥已 DPAPI 加密保存并热重启本地引擎', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败', 'error')
    } finally {
      setSavingAi(false)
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
      const filename = `karo-export-${new Date().toISOString().slice(0, 10)}.json`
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

  async function handleSubmitQuestionnaire() {
    setSubmittingQ(true)
    try {
      const payload = QUESTIONNAIRE.map((q) => ({
        question_id: q.id,
        value: answers[q.id] ?? null,
      }))
      const updated = await api.submitQuestionnaire(payload)
      setProfile(updated)
      onToast('25 题学习画像已生成并同步至 AI 学伴！', 'success')
      setTab('profile')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '提交问卷失败', 'error')
    } finally {
      setSubmittingQ(false)
    }
  }

  const answeredCount = Object.values(answers).filter(
    (v) => v !== null && v !== '' && (!Array.isArray(v) || v.length > 0)
  ).length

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
          <h1 className="page-title">个人与引擎设置</h1>
          <p className="page-desc">本机 DPAPI 加密大模型密钥 · 本地 SQLite 引擎监控 · 25 题画像与数据归档</p>
        </div>
        <div className="tabs">
          <button className={`tab ${tab === 'ai' ? 'active' : ''}`} onClick={() => setTab('ai')}>
            <KeyRound size={13} /> AI 与引擎
          </button>
          <button className={`tab ${tab === 'profile' ? 'active' : ''}`} onClick={() => setTab('profile')}>
            <User size={13} /> 资料与画像
          </button>
          <button className={`tab ${tab === 'questionnaire' ? 'active' : ''}`} onClick={() => setTab('questionnaire')}>
            25 题问卷
          </button>
          <button className={`tab ${tab === 'privacy' ? 'active' : ''}`} onClick={() => setTab('privacy')}>
            <Shield size={13} /> 隐私与数据
          </button>
        </div>
      </div>

      {tab === 'ai' && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="card col">
            <div className="card-title">大模型 API 配置（OpenAI 兼容，留空使用离线 Mock）</div>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>LLM API Key（Windows DPAPI 加密存储，绝不上传 Git）</div>
              <input
                type="password"
                className="input"
                placeholder="sk-..."
                value={form.llmApiKey}
                onChange={(e) => setForm({ ...form, llmApiKey: e.target.value })}
              />
            </label>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>LLM Base URL</div>
              <input className="input" value={form.llmBaseUrl} onChange={(e) => setForm({ ...form, llmBaseUrl: e.target.value })} />
            </label>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>对话与解题模型（如 deepseek-chat / gpt-4o-mini）</div>
              <input className="input" value={form.llmModel} onChange={(e) => setForm({ ...form, llmModel: e.target.value })} />
            </label>
            <label>
              <div className="muted" style={{ marginBottom: 4 }}>视觉 OCR 模型（填后自动激活解题室 & 智脑真识图）</div>
              <input
                className="input"
                placeholder="如 qwen-vl-plus / deepseek-flash，留空回退占位"
                value={form.visionModel}
                onChange={(e) => setForm({ ...form, visionModel: e.target.value })}
              />
            </label>
            <div className="grid-2">
              <label>
                <div className="muted" style={{ marginBottom: 4 }}>每日 AI 额度</div>
                <input type="number" className="input" value={form.aiDailyQuota} onChange={(e) => setForm({ ...form, aiDailyQuota: Number(e.target.value) })} />
              </label>
              <label>
                <div className="muted" style={{ marginBottom: 4 }}>每日 OCR 额度</div>
                <input type="number" className="input" value={form.ocrDailyQuota} onChange={(e) => setForm({ ...form, ocrDailyQuota: Number(e.target.value) })} />
              </label>
            </div>
            <label className="card-subtle between" style={{ cursor: 'pointer' }}>
              <div>
                <strong style={{ fontSize: 13 }}>关闭窗口时最小化到系统托盘</strong>
                <div className="muted" style={{ fontSize: 11.5 }}>后台保持专注计时与双轨白噪音运行（可在托盘右键完全退出）</div>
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
            <button className="btn btn-primary" disabled={savingAi} onClick={() => void handleSaveAi()}>
              <Save size={14} /> {savingAi ? '正在热重启本地引擎…' : '保存并立即生效'}
            </button>
          </div>

          <div className="card col">
            <div className="card-title">
              <span className="row"><Cpu size={15} color="var(--accent)" /> 内置 Flask Sidecar</span>
              <div className="row">
                <button className="btn btn-sm" onClick={() => void window.karoDesktop?.openDataDir()}>
                  <FolderOpen size={13} /> 数据目录
                </button>
                <button className="btn btn-sm" onClick={() => void onRestartBackend()}>
                  <RefreshCw size={13} /> 重启
                </button>
              </div>
            </div>
            <div className="col" style={{ gap: 6, fontSize: 13 }}>
              <div>运行态：<span className={`badge ${sidecarStatus?.running ? 'badge-success' : 'badge-danger'}`}>{sidecarStatus?.running ? '运行中' : '未运行'}</span></div>
              <div>接口地址：<code>{sidecarStatus?.apiBaseUrl || api.getBaseUrl()}</code></div>
              <div>SQLite：<code>{sidecarStatus?.dbPath || '浏览器调试模式'}</code></div>
              <div>上传目录：<code>{sidecarStatus?.uploadDir || '—'}</code></div>
              {sidecarStatus?.lastError && <div className="badge badge-danger">{sidecarStatus.lastError}</div>}
            </div>
            <div
              style={{
                background: '#090c12',
                color: '#9aa4ba',
                borderRadius: 12,
                padding: 12,
                fontFamily: 'var(--font-mono)',
                fontSize: 11.5,
                maxHeight: 220,
                overflowY: 'auto',
                whiteSpace: 'pre-wrap',
                border: '1px solid var(--border-subtle)',
              }}
            >
              {(sidecarStatus?.logs || ['[web] 浏览器调试模式']).join('\n')}
            </div>
          </div>
        </div>
      )}

      {tab === 'profile' && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="card col">
            <div className="card-title">基础学习资料</div>
            <div className="muted">本地账号：{me?.phone || '—'}（ID #{me?.id || '—'}）</div>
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
              <button className="btn btn-sm btn-primary" onClick={() => setTab('questionnaire')}>填写 / 重测问卷</button>
            </div>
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
        <div className="card col">
          <div className="between">
            <div>
              <strong style={{ fontFamily: 'var(--font-serif)', fontSize: 17 }}>25 题学习画像问卷</strong>
              <div className="muted">已作答 {answeredCount} / 25 题（允许跳过任意题，提交后实时派生学伴人格）</div>
            </div>
            <button className="btn btn-primary" disabled={submittingQ} onClick={() => void handleSubmitQuestionnaire()}>
              {submittingQ ? '提交中…' : '提交生成我的学习画像'}
            </button>
          </div>

          <div style={{ height: 5, borderRadius: 99, background: 'var(--bg-input)', overflow: 'hidden' }}>
            <div style={{ width: `${Math.round((answeredCount / 25) * 100)}%`, height: '100%', background: 'var(--accent)', transition: 'width 0.3s ease' }} />
          </div>

          <div className="col" style={{ gap: 12 }}>
            {QUESTIONNAIRE.map((q) => {
              const val = answers[q.id]
              return (
                <div key={q.id} className="card-subtle">
                  <div className="between" style={{ marginBottom: 9 }}>
                    <strong>{q.id}. {q.title}</strong>
                    <span className="muted" style={{ fontSize: 11.5 }}>{q.section}</span>
                  </div>
                  {q.type === 'single' && (
                    <div className="chips">
                      {q.options?.map((opt) => (
                        <button
                          key={opt}
                          className={`chip ${val === opt ? 'selected' : ''}`}
                          onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: val === opt ? null : opt }))}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}
                  {q.type === 'multi' && (
                    <div className="chips">
                      {q.options?.map((opt) => {
                        const arr = Array.isArray(val) ? (val as string[]) : []
                        const active = arr.includes(opt)
                        return (
                          <button
                            key={opt}
                            className={`chip ${active ? 'selected' : ''}`}
                            onClick={() => {
                              const next = active ? arr.filter((x) => x !== opt) : [...arr, opt]
                              setAnswers((prev) => ({ ...prev, [q.id]: next }))
                            }}
                          >
                            {opt}
                          </button>
                        )
                      })}
                    </div>
                  )}
                  {q.type === 'scale' && (
                    <div className="row">
                      <span className="muted">{q.scaleLabels?.[0]}</span>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          className={`chip ${val === n ? 'selected' : ''}`}
                          onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: n }))}
                        >
                          {n}
                        </button>
                      ))}
                      <span className="muted">{q.scaleLabels?.[1]}</span>
                    </div>
                  )}
                </div>
              )
            })}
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
                      <strong>{d.device_id}</strong> <span className="badge">{d.platform || 'unknown'}</span>
                      {isCurrent && <span className="badge badge-success" style={{ marginLeft: 6 }}>当前设备</span>}
                      <div className="muted">活跃：{d.last_active_at ? new Date(d.last_active_at).toLocaleString() : '—'}</div>
                    </div>
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={isCurrent}
                      onClick={() => void handleRevokeDevice(d.id)}
                    >
                      <Trash2 size={12} /> {isCurrent ? '使用中' : '下线'}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="card col">
            <div className="card-title">个人学习数据归档与注销（V0.3）</div>
            <button className="btn btn-gold" onClick={() => void handleExportData()}>
              <Download size={15} /> 一键导出全部个人学习数据（JSON）
            </button>

            <div className="card-subtle col">
              <strong style={{ color: 'var(--danger)' }}>7 天冷静期注销申请</strong>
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

            <div className="muted">历史申请记录（{dataRequests.length}）</div>
            <div className="col" style={{ gap: 6, maxHeight: 240, overflowY: 'auto' }}>
              {dataRequests.map((r) => (
                <div key={r.id} className="card-subtle between" style={{ padding: '8px 10px', fontSize: 12.5 }}>
                  <span>
                    <span className="badge badge-gold" style={{ marginRight: 6 }}>{r.request_type}</span>
                    {r.status}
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
