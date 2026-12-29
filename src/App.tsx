import { useCallback, useEffect, useState } from 'react'
import type { DesktopSettings, SidecarStatus } from '../electron/sidecar'
import { api } from './api/client'
import { XingyeAppIcon } from './components/BrandLogo'
import { ONBOARDING_STORAGE_KEY, OnboardingGuide } from './components/OnboardingGuide'
import { NavKey, Sidebar } from './components/Sidebar'
import { ToastMessage, ToastStack } from './components/Toast'
import { WindowControls } from './components/WindowControls'
import { applyAppThemeToDocument, type AppThemeId, isDarkAppTheme, resolveAppTheme } from './constants/themes'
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
  theme: 'espresso',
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
  const [guideOpen, setGuideOpen] = useState(false)
  const [twinTheater, setTwinTheater] = useState(false)
  const [palaceImmersiveSurface, setPalaceImmersiveSurface] = useState<'none' | 'dark' | 'light'>('none')
  const [pendingSnipDataUrl, setPendingSnipDataUrl] = useState<string | null>(null)

  useEffect(() => {
    const bridge = window.karoDesktop
    if (!bridge) return
    return bridge.onSnipCaptured(({ dataUrl }) => {
      if (!dataUrl) return
      setImmersive(false)
      setNav('solve')
      setPendingSnipDataUrl(dataUrl)
    })
  }, [])

  const isDarkSurface =
    nav === 'palace' && palaceImmersiveSurface !== 'none'
      ? palaceImmersiveSurface === 'dark'
      : isDarkAppTheme(settings.theme) || (nav === 'twin' && twinTheater)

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
      applyAppThemeToDocument(currentSettings.theme)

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
    if (!ready) return
    try {
      if (localStorage.getItem(ONBOARDING_STORAGE_KEY) !== '1') {
        const t = setTimeout(() => setGuideOpen(true), 360)
        return () => clearTimeout(t)
      }
    } catch {
      // ignore storage access issues
    }
  }, [ready])

  const handleFinishGuide = useCallback(
    (goTo?: NavKey) => {
      try {
        localStorage.setItem(ONBOARDING_STORAGE_KEY, '1')
      } catch {
        // ignore
      }
      setGuideOpen(false)
      if (goTo) setNav(goTo)
      if (goTo === 'settings') {
        pushToast('填入 API 密钥并点击保存即可生效', 'info')
      } else {
        pushToast('一切就绪，开始今天的专注吧', 'success')
      }
    },
    [pushToast]
  )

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
        applyAppThemeToDocument(res.settings.theme)
        if (res.status?.apiBaseUrl) {
          api.setBaseUrl(res.status.apiBaseUrl)
        }
        if (restart) {
          await api.ensureAuthenticated()
        }
      } else {
        setSettings((prev) => {
          const next = { ...prev, ...partial }
          applyAppThemeToDocument(next.theme)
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
    pushToast('服务已重启完成', 'success')
  }

  function handleSelectTheme(nextTheme: AppThemeId) {
    const meta = resolveAppTheme(nextTheme)
    applyAppThemeToDocument(meta.id)
    void handleSaveSettings({ theme: meta.id }, false)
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
        <div className="window-drag-strip" aria-hidden="true" />
        <WindowControls isDarkSurface={isDarkAppTheme(settings.theme)} />
        <XingyeAppIcon size={72} glow />
        <h2 style={{ margin: '4px 0 0', fontFamily: 'var(--font-serif)', fontSize: 24, letterSpacing: 1.5 }}>
          星页
        </h2>
        <div className="muted">
          {bootError ? `启动遇到问题：${bootError}` : '正在打开你的学习空间…'}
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
      {!immersive && <div className="window-drag-strip" aria-hidden="true" />}
      {!immersive && <WindowControls isDarkSurface={isDarkSurface} />}
      {!immersive && (
        <Sidebar
          active={nav}
          onSelect={setNav}
          backendOnline={sidecarStatus ? sidecarStatus.running : true}
          userNickname={user?.nickname || ''}
          activeTimerBadge={activeTimerBadge}
          theme={settings.theme}
          onSelectTheme={handleSelectTheme}
          onOpenGuide={() => setGuideOpen(true)}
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
          <TwinPage
            onToast={pushToast}
            isActive={nav === 'twin'}
            focusSceneId={settings.focusSceneId}
            onViewModeChange={(mode) => setTwinTheater(mode === 'theater')}
          />
        </div>
        <div className="tab-pane" style={{ display: nav === 'brain' ? 'flex' : 'none' }}>
          <BrainPage onToast={pushToast} isActive={nav === 'brain'} />
        </div>
        <div className="tab-pane" style={{ display: nav === 'solve' ? 'flex' : 'none' }}>
          <SolvePage
            onToast={pushToast}
            isActive={nav === 'solve'}
            pendingSnipDataUrl={pendingSnipDataUrl}
            onConsumePendingSnip={() => setPendingSnipDataUrl(null)}
          />
        </div>
        <div className="tab-pane" style={{ display: nav === 'palace' ? 'flex' : 'none' }}>
          <PalacePage onToast={pushToast} onImmersiveSurfaceChange={setPalaceImmersiveSurface} />
        </div>
        <div className="tab-pane" style={{ display: nav === 'settings' ? 'flex' : 'none' }}>
          <SettingsPage
            onToast={pushToast}
            sidecarStatus={sidecarStatus}
            desktopSettings={settings}
            onSaveDesktopSettings={handleSaveSettings}
            onRestartBackend={handleRestartBackend}
            onUserUpdated={setUser}
            onOpenGuide={() => setGuideOpen(true)}
          />
        </div>
      </main>

      <OnboardingGuide
        open={guideOpen}
        immersive={immersive}
        currentNav={nav}
        onNavigate={setNav}
        onFinish={handleFinishGuide}
      />

      <ToastStack items={toasts} />
    </div>
  )
}
