import { useCallback, useEffect, useState } from 'react'
import type { DesktopSettings, SidecarStatus } from '../electron/sidecar'
import { api } from './api/client'
import { NavKey, Sidebar } from './components/Sidebar'
import { ToastMessage, ToastStack } from './components/Toast'
import { BrainPage } from './pages/BrainPage'
import { PalacePage } from './pages/PalacePage'
import { SettingsPage } from './pages/SettingsPage'
import { SolvePage } from './pages/SolvePage'
import { TimerPage } from './pages/TimerPage'
import { TwinPage } from './pages/TwinPage'
import type { UserAccount } from './types/api'

const FALLBACK_SETTINGS: DesktopSettings = {
  llmApiKey: '',
  llmBaseUrl: 'https://api.deepseek.com/v1',
  llmModel: 'deepseek-chat',
  visionApiKey: '',
  visionBaseUrl: '',
  visionModel: '',
  aiDailyQuota: 200,
  ocrDailyQuota: 50,
  autoLoginPhone: '13800000001',
  theme: 'dark',
  closeToTray: false,
  focusSceneId: 'sanctuary',
  focusAutoImmersive: false,
  focusAutoDnd: false,
  focusAmbientId: 'none',
  focusAmbientVolume: 0.45,
  focusMusicVolume: 0.5,
}

export function App() {
  const [nav, setNav] = useState<NavKey>('timer')
  const [ready, setReady] = useState(false)
  const [bootError, setBootError] = useState<string | null>(null)
  const [immersive, setImmersive] = useState(false)

  const [sidecarStatus, setSidecarStatus] = useState<SidecarStatus | null>(null)
  const [settings, setSettings] = useState<DesktopSettings>(FALLBACK_SETTINGS)
  const [user, setUser] = useState<UserAccount | null>(null)
  const [activeTimerBadge, setActiveTimerBadge] = useState<string | null>(null)
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  const pushToast = useCallback((text: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.random()
    setToasts((prev) => [...prev, { id, text, type }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 3400)
  }, [])

  const bootstrap = useCallback(async () => {
    setBootError(null)
    try {
      let currentSettings = FALLBACK_SETTINGS
      let status: SidecarStatus | null = null

      if (window.karoDesktop) {
        currentSettings = { ...FALLBACK_SETTINGS, ...(await window.karoDesktop.getSettings()) }
        status = await window.karoDesktop.getStatus()
        if (status?.apiBaseUrl) {
          api.setBaseUrl(status.apiBaseUrl)
        }
      } else {
        api.setBaseUrl('http://127.0.0.1:15080/api/v1')
      }

      setSettings(currentSettings)
      setSidecarStatus(status)
      document.documentElement.setAttribute('data-theme', currentSettings.theme)

      api.setAutoLoginPhone(currentSettings.autoLoginPhone)
      await api.ensureAuthenticated()
      const me = await api.getMe()
      setUser(me)
      setReady(true)
    } catch (err) {
      setBootError(err instanceof Error ? err.message : '初始化本地服务失败')
    }
  }, [])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  useEffect(() => {
    const unsub = window.karoDesktop?.onImmersiveChanged((next) => {
      setImmersive(next)
      if (next) setNav('timer')
    })
    return () => unsub?.()
  }, [])

  const handleSaveSettings = useCallback(
    async (partial: Partial<DesktopSettings>, restart = true) => {
      if (window.karoDesktop) {
        const res = await window.karoDesktop.saveSettings(partial, restart)
        setSettings(res.settings)
        setSidecarStatus(res.status)
        document.documentElement.setAttribute('data-theme', res.settings.theme)
        if (res.status?.apiBaseUrl) {
          api.setBaseUrl(res.status.apiBaseUrl)
        }
        if (restart) {
          await api.ensureAuthenticated()
        }
      } else {
        setSettings((prev) => {
          const next = { ...prev, ...partial }
          document.documentElement.setAttribute('data-theme', next.theme)
          return next
        })
      }
    },
    []
  )

  async function handleRestartBackend() {
    if (!window.karoDesktop) return
    const status = await window.karoDesktop.restartBackend()
    setSidecarStatus(status)
    if (status?.apiBaseUrl) {
      api.setBaseUrl(status.apiBaseUrl)
    }
    await api.ensureAuthenticated()
    pushToast('本地后端已重启就绪', 'success')
  }

  function handleToggleTheme() {
    const nextTheme = settings.theme === 'dark' ? 'light' : 'dark'
    void handleSaveSettings({ theme: nextTheme }, false)
  }

  const handleSetImmersive = useCallback(async (enable: boolean) => {
    if (window.karoDesktop) {
      const result = await window.karoDesktop.setImmersive(enable)
      setImmersive(result)
    } else {
      setImmersive(enable)
    }
    if (enable) setNav('timer')
  }, [])

  if (!ready) {
    return (
      <div
        className="app-shell"
        style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 14 }}
      >
        <div className="brand-mark" style={{ width: 58, height: 58, fontSize: 28, borderRadius: 16 }}>
          K
        </div>
        <h2 style={{ margin: 0, fontFamily: 'var(--font-serif)', fontSize: 22 }}>正在唤醒 Karo 书斋引擎…</h2>
        <div className="muted">
          {bootError ? `启动异常：${bootError}` : '连接内置本地 Flask + SQLite 并准备你的个人工作台'}
        </div>
        {bootError && (
          <button className="btn btn-primary" onClick={() => void bootstrap()}>
            重试连接
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="app-shell">
      {!immersive && (
        <Sidebar
          active={nav}
          onSelect={setNav}
          backendOnline={sidecarStatus ? sidecarStatus.running : true}
          backendPort={sidecarStatus?.port ?? 15080}
          userNickname={user?.nickname || ''}
          activeTimerBadge={activeTimerBadge}
          theme={settings.theme}
          onToggleTheme={handleToggleTheme}
        />
      )}

      <main className="main-area">
        <div className="tab-pane" style={{ display: nav === 'timer' ? 'flex' : 'none' }}>
          <TimerPage
            onToast={pushToast}
            onActiveBadgeChange={setActiveTimerBadge}
            immersive={immersive}
            onSetImmersive={handleSetImmersive}
            desktopSettings={settings}
            onUpdateDesktopSettings={(partial) => void handleSaveSettings(partial, false)}
          />
        </div>
        <div className="tab-pane" style={{ display: nav === 'twin' ? 'flex' : 'none' }}>
          <TwinPage onToast={pushToast} />
        </div>
        <div className="tab-pane" style={{ display: nav === 'brain' ? 'flex' : 'none' }}>
          <BrainPage onToast={pushToast} isActive={nav === 'brain'} />
        </div>
        <div className="tab-pane" style={{ display: nav === 'solve' ? 'flex' : 'none' }}>
          <SolvePage onToast={pushToast} isActive={nav === 'solve'} />
        </div>
        <div className="tab-pane" style={{ display: nav === 'palace' ? 'flex' : 'none' }}>
          <PalacePage onToast={pushToast} />
        </div>
        <div className="tab-pane" style={{ display: nav === 'settings' ? 'flex' : 'none' }}>
          <SettingsPage
            onToast={pushToast}
            sidecarStatus={sidecarStatus}
            desktopSettings={settings}
            onSaveDesktopSettings={handleSaveSettings}
            onRestartBackend={handleRestartBackend}
            onUserUpdated={setUser}
          />
        </div>
      </main>

      <ToastStack items={toasts} />
    </div>
  )
}
