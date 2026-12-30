import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MotionConfig, motion } from 'motion/react'
import type { DesktopSettings, SidecarStatus } from '../electron/sidecar'
import { api } from './api/client'
import { XingyeAppIcon } from './components/BrandLogo'
import type { CompanionBrief } from './components/LosDispatchUI'
import { CelebrationOverlay } from './components/MagicEffects'
import { ONBOARDING_STORAGE_KEY, OnboardingGuide } from './components/OnboardingGuide'
import { NavKey, Sidebar } from './components/Sidebar'
import { AppToaster, notifyToast } from './components/Toast'
import { WindowControls } from './components/WindowControls'
import {
  ANIME_COMPANIONS,
  COMPANION_CHANGED_EVENT,
  loadCustomOcs,
  resolveCompanion,
} from './constants/companions'
import { emitLosDispatch, LOS_REFRESH_EVENT } from './constants/losDispatch'
import { TRANSITION_FADE } from './constants/motion'
import {
  DEFAULT_CUSTOM_SUBJECTS,
  loadWebSubjectsFallback,
  MAX_CUSTOM_SUBJECTS,
  normalizeSubjectList,
  sanitizeSubjectName,
  saveWebSubjectsFallback,
  UNCATEGORIZED_SUBJECT,
} from './constants/subjects'
import { applyAppThemeToDocument, type AppThemeId, isDarkAppTheme, resolveAppTheme } from './constants/themes'
import { BrainPage } from './pages/BrainPage'
import { PalacePage } from './pages/PalacePage'
import { SettingsPage } from './pages/SettingsPage'
import { SolvePage } from './pages/SolvePage'
import { TimerPage } from './pages/TimerPage'
import { TwinPage } from './pages/TwinPage'
import type {
  LosAdoptionStats,
  LosFeedbackAction,
  LosGuardrailState,
  LosPreferenceProfile,
  LosSignal,
  LosSignalModule,
  TwinAgentClientAction,
  TwinAvatarId,
  UserAccount,
} from './types/api'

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
  subjects: [...DEFAULT_CUSTOM_SUBJECTS],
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
  const [guideOpen, setGuideOpen] = useState(false)
  const [twinTheater, setTwinTheater] = useState(false)
  const [palaceImmersiveSurface, setPalaceImmersiveSurface] = useState<'none' | 'dark' | 'light'>('none')
  const [pendingSnipDataUrl, setPendingSnipDataUrl] = useState<string | null>(null)

  // LOS-03 ~ LOS-07 总智能体全站共享调度态
  const [losSignals, setLosSignals] = useState<LosSignal[]>([])
  const [losGuardrail, setLosGuardrail] = useState<LosGuardrailState | null>(null)
  const [losAdoption, setLosAdoption] = useState<LosAdoptionStats | null>(null)
  const [losPreference, setLosPreference] = useState<LosPreferenceProfile | null>(null)
  const [losEvalBusy, setLosEvalBusy] = useState(false)
  const losEvalInFlightRef = useRef(false)
  const [losCompanion, setLosCompanion] = useState<CompanionBrief>(() => ({
    name: ANIME_COMPANIONS[0].name,
    portrait: ANIME_COMPANIONS[0].img,
    avatar: ANIME_COMPANIONS[0].avatar,
    accent: ANIME_COMPANIONS[0].accent,
    style: `${ANIME_COMPANIONS[0].roleTitle}；${ANIME_COMPANIONS[0].archetype}`,
  }))
  const losCompanionStyleRef = useRef(`${ANIME_COMPANIONS[0].roleTitle}；${ANIME_COMPANIONS[0].archetype}`)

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

  const notifiedUpdateVerRef = useRef<string | null>(null)
  useEffect(() => {
    const bridge = window.karoDesktop
    if (!bridge) return
    return bridge.onUpdaterStateChanged((st) => {
      if (st.status === 'available' && st.availableVersion && notifiedUpdateVerRef.current !== `avail:${st.availableVersion}`) {
        notifiedUpdateVerRef.current = `avail:${st.availableVersion}`
        notifyToast(`发现星页新版本 v${st.availableVersion}，可前往「设置 → 版本与自动更新」下载升级`, 'info')
      } else if (st.status === 'downloaded' && st.availableVersion && notifiedUpdateVerRef.current !== `dl:${st.availableVersion}`) {
        notifiedUpdateVerRef.current = `dl:${st.availableVersion}`
        notifyToast(`星页 v${st.availableVersion} 已下载就绪，前往设置页重启即可生效`, 'success')
      }
    })
  }, [])

  const isDarkSurface =
    nav === 'palace' && palaceImmersiveSurface !== 'none'
      ? palaceImmersiveSurface === 'dark'
      : isDarkAppTheme(settings.theme) || (nav === 'twin' && twinTheater)

  const pushToast = useCallback((text: string, type: 'info' | 'success' | 'error' = 'info') => {
    notifyToast(text, type)
  }, [])

  const syncLosCompanion = useCallback(async (avatarIdOverride?: TwinAvatarId) => {
    try {
      const [twinRes, mediaMap] = await Promise.all([
        avatarIdOverride ? Promise.resolve({ avatar_id: avatarIdOverride }) : api.getTwinProfile().catch(() => null),
        window.karoDesktop?.listCompanionMedia().catch(() => null) ?? Promise.resolve(null),
      ])
      const avatarId = (twinRes?.avatar_id as TwinAvatarId | undefined) || 'a1'
      const comp = resolveCompanion(avatarId, loadCustomOcs())
      const customPoster = mediaMap?.[avatarId]?.poster?.source === 'custom' ? mediaMap[avatarId]?.poster?.url : ''
      const style = `${comp.roleTitle}；${comp.archetype}`
      losCompanionStyleRef.current = style
      setLosCompanion({
        name: comp.name,
        portrait: customPoster || comp.img,
        avatar: customPoster || comp.avatar,
        accent: comp.accent,
        style,
      })
      return { name: comp.name, style }
    } catch {
      return { name: losCompanion.name, style: losCompanionStyleRef.current }
    }
  }, [losCompanion.name])

  const evaluateLos = useCallback(
    async (options?: { useAi?: boolean; silent?: boolean }) => {
      if (losEvalInFlightRef.current) return
      losEvalInFlightRef.current = true
      setLosEvalBusy(true)
      try {
        const compInfo = await syncLosCompanion()
        const res = await api.evaluateLosSignals({
          use_ai: options?.useAi ?? true,
          max_signals: 5,
          companion_name: compInfo.name,
          companion_style: compInfo.style,
        })
        setLosSignals(res.items || [])
        setLosGuardrail(res.guardrail_state || null)
        setLosAdoption(res.adoption_stats || null)
        if (res.preference_profile) setLosPreference(res.preference_profile)
        if (!options?.silent) {
          if (res.guardrail_state?.push_enabled === false) {
            pushToast('智能建议已在隐私设置中暂停', 'info')
          } else if (res.items.length === 0) {
            pushToast('已完成全站学情巡检，当前暂无新的待办建议', 'info')
          } else {
            pushToast(
              res.ai_powered
                ? `${compInfo.name} 已结合全站学习进度生成 ${res.items.length} 条 AI 建议`
                : `已更新 ${res.items.length} 条跨模块学习建议`,
              'success'
            )
          }
        }
      } catch (err) {
        if (!options?.silent) {
          pushToast(err instanceof Error ? err.message : '评估学习建议失败', 'error')
        }
      } finally {
        losEvalInFlightRef.current = false
        setLosEvalBusy(false)
      }
    },
    [pushToast, syncLosCompanion]
  )

  const handleExecuteLosSignal = useCallback(
    async (signal: LosSignal) => {
      setLosSignals((prev) => prev.filter((item) => item.id !== signal.id))
      try {
        const res = await api.submitLosSignalFeedback(signal.id, { action: 'accepted' })
        setLosAdoption(res.adoption_stats || null)
        setLosGuardrail(res.guardrail_state || null)
        if (res.preference_profile) setLosPreference(res.preference_profile)
      } catch {
        // non-blocking feedback failure still honors navigation
      }
      setImmersive(false)
      setNav(signal.target_module)
      requestAnimationFrame(() => {
        emitLosDispatch(signal)
      })
    },
    []
  )

  const handleFeedbackLosSignal = useCallback(
    async (signal: LosSignal, action: Exclude<LosFeedbackAction, 'accepted'>) => {
      setLosSignals((prev) => prev.filter((item) => item.id !== signal.id))
      try {
        const res = await api.submitLosSignalFeedback(signal.id, { action })
        setLosAdoption(res.adoption_stats || null)
        setLosGuardrail(res.guardrail_state || null)
        if (res.preference_profile) setLosPreference(res.preference_profile)
        pushToast(
          action === 'snoozed' ? '已延后 2 小时再提醒' : '已收起，12 小时内不再重复此类建议',
          'info'
        )
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '提交反馈失败', 'error')
      }
    },
    [pushToast]
  )

  const handleExecuteAgentAction = useCallback((action: TwinAgentClientAction) => {
    const syntheticSignal: LosSignal = {
      id: -Date.now(),
      rule_code: 'twin_agent_tool',
      target_module: action.target_module,
      priority: 100,
      title: action.label,
      reason: '',
      action_label: action.label,
      action_payload: action.payload || {},
      status: 'accepted',
      ai_enhanced: true,
      local_date: new Date().toISOString().slice(0, 10),
      cooldown_until: null,
      expires_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    setImmersive(false)
    setNav(action.target_module)
    requestAnimationFrame(() => {
      emitLosDispatch(syntheticSignal)
    })
  }, [])

  useEffect(() => {
    if (!ready) return
    void evaluateLos({ useAi: true, silent: true })
  }, [ready, evaluateLos])

  useEffect(() => {
    if (!ready) return
    const onCompanionChanged = (e: Event) => {
      const id = (e as CustomEvent<{ avatarId?: TwinAvatarId }>).detail?.avatarId
      void syncLosCompanion(id)
    }
    const onRefreshRequested = (e: Event) => {
      const detail = (e as CustomEvent<{ useAi?: boolean; silent?: boolean }>).detail || {}
      void evaluateLos({ useAi: detail.useAi ?? false, silent: detail.silent ?? true })
    }
    window.addEventListener(COMPANION_CHANGED_EVENT, onCompanionChanged)
    window.addEventListener(LOS_REFRESH_EVENT, onRefreshRequested)
    return () => {
      window.removeEventListener(COMPANION_CHANGED_EVENT, onCompanionChanged)
      window.removeEventListener(LOS_REFRESH_EVENT, onRefreshRequested)
    }
  }, [ready, evaluateLos, syncLosCompanion])

  const losSignalByModule = useMemo(() => {
    const map: Partial<Record<LosSignalModule, LosSignal>> = {}
    for (const sig of losSignals) {
      if (!map[sig.target_module]) {
        map[sig.target_module] = sig
      }
    }
    return map
  }, [losSignals])

  const losBadgesByNav = useMemo(() => {
    const counts: Partial<Record<NavKey, { count: number; title: string }>> = {}
    for (const sig of losSignals) {
      const prev = counts[sig.target_module]
      if (!prev) {
        counts[sig.target_module] = { count: 1, title: sig.title }
      } else {
        counts[sig.target_module] = { count: prev.count + 1, title: prev.title }
      }
    }
    return counts
  }, [losSignals])

  const bootstrap = useCallback(async () => {
    setBootError(null)
    try {
      let currentSettings = FALLBACK_SETTINGS
      let status: SidecarStatus | null = null

      if (window.karoDesktop) {
        try {
          const importedEntries = await window.karoDesktop.consumeLocalStorageImport()
          if (importedEntries && importedEntries.length > 0) {
            for (const [k, v] of importedEntries) {
              localStorage.setItem(k, v)
            }
          }
        } catch {
          // ignore localStorage import errors
        }
        currentSettings = { ...FALLBACK_SETTINGS, ...(await window.karoDesktop.getSettings()) }
        currentSettings.subjects = normalizeSubjectList(currentSettings.subjects)
        status = await window.karoDesktop.getStatus()
        if (status?.apiBaseUrl) {
          api.setBaseUrl(status.apiBaseUrl)
        }
      } else {
        api.setBaseUrl('http://127.0.0.1:15080/api/v1')
        const savedWebSubjects = loadWebSubjectsFallback()
        if (savedWebSubjects !== undefined) {
          currentSettings = { ...currentSettings, subjects: savedWebSubjects }
        }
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
          if (partial.subjects !== undefined) {
            next.subjects = normalizeSubjectList(partial.subjects)
            saveWebSubjectsFallback(next.subjects)
          }
          applyAppThemeToDocument(next.theme)
          return next
        })
      }
    },
    []
  )

  const userSubjects = useMemo(() => normalizeSubjectList(settings.subjects), [settings.subjects])

  const handleAddSubject = useCallback(
    (rawName: string): string | null => {
      const cleaned = sanitizeSubjectName(rawName)
      if (!cleaned) {
        pushToast('请输入有效的科目名称', 'error')
        return null
      }
      if (cleaned === UNCATEGORIZED_SUBJECT) {
        return UNCATEGORIZED_SUBJECT
      }
      if (userSubjects.includes(cleaned)) {
        pushToast(`科目「${cleaned}」已在列表中，已为你选中`, 'info')
        return cleaned
      }
      if (userSubjects.length >= MAX_CUSTOM_SUBJECTS) {
        pushToast(`最多可保存 ${MAX_CUSTOM_SUBJECTS} 个自定义科目，请先移除不常用的科目`, 'error')
        return null
      }
      const next = [...userSubjects, cleaned]
      void handleSaveSettings({ subjects: next }, false)
      pushToast(`已添加科目「${cleaned}」`, 'success')
      return cleaned
    },
    [handleSaveSettings, pushToast, userSubjects]
  )

  const handleRemoveSubject = useCallback(
    (name: string) => {
      if (name === UNCATEGORIZED_SUBJECT) return
      const next = userSubjects.filter((s) => s !== name)
      void handleSaveSettings({ subjects: next }, false)
      pushToast(`已移除科目「${name}」（历史记录仍完整保留）`, 'info')
    },
    [handleSaveSettings, pushToast, userSubjects]
  )

  const handleResetSubjects = useCallback(() => {
    void handleSaveSettings({ subjects: [...DEFAULT_CUSTOM_SUBJECTS] }, false)
    pushToast('已恢复默认推荐科目', 'success')
  }, [handleSaveSettings, pushToast])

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
    <MotionConfig reducedMotion="user">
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
          losBadges={losBadgesByNav}
          theme={settings.theme}
          onSelectTheme={handleSelectTheme}
          onOpenGuide={() => setGuideOpen(true)}
        />
      )}

      <main className="main-area">
        <motion.div
          className="tab-pane"
          initial={false}
          animate={{ opacity: nav === 'timer' ? 1 : 0 }}
          transition={TRANSITION_FADE}
          style={{ display: nav === 'timer' ? 'flex' : 'none' }}
        >
          <TimerPage
            onToast={pushToast}
            onActiveBadgeChange={setActiveTimerBadge}
            immersive={immersive}
            onSetImmersive={handleSetImmersive}
            desktopSettings={settings}
            onUpdateDesktopSettings={(partial) => void handleSaveSettings(partial, false)}
            userSubjects={userSubjects}
            onAddSubject={handleAddSubject}
            onRemoveSubject={handleRemoveSubject}
            onResetSubjects={handleResetSubjects}
            losSignals={losSignals}
            losGuardrail={losGuardrail}
            losAdoption={losAdoption}
            losPreference={losPreference}
            losEvalBusy={losEvalBusy}
            losCompanion={losCompanion}
            onRefreshLosSignals={() => void evaluateLos({ useAi: true, silent: false })}
            onExecuteLosSignal={(sig) => void handleExecuteLosSignal(sig)}
            onFeedbackLosSignal={(sig, act) => void handleFeedbackLosSignal(sig, act)}
            onOpenSettings={() => setNav('settings')}
          />
        </motion.div>
        <motion.div
          className="tab-pane"
          initial={false}
          animate={{ opacity: nav === 'twin' ? 1 : 0 }}
          transition={TRANSITION_FADE}
          style={{ display: nav === 'twin' ? 'flex' : 'none' }}
        >
          <TwinPage
            onToast={pushToast}
            isActive={nav === 'twin'}
            focusSceneId={settings.focusSceneId}
            onViewModeChange={(mode) => setTwinTheater(mode === 'theater')}
            losSignal={losSignalByModule.twin || null}
            losCompanion={losCompanion}
            onExecuteLosSignal={(sig) => void handleExecuteLosSignal(sig)}
            onFeedbackLosSignal={(sig, act) => void handleFeedbackLosSignal(sig, act)}
            onExecuteAgentAction={handleExecuteAgentAction}
          />
        </motion.div>
        <motion.div
          className="tab-pane"
          initial={false}
          animate={{ opacity: nav === 'brain' ? 1 : 0 }}
          transition={TRANSITION_FADE}
          style={{ display: nav === 'brain' ? 'flex' : 'none' }}
        >
          <BrainPage
            onToast={pushToast}
            isActive={nav === 'brain'}
            userSubjects={userSubjects}
            onAddSubject={handleAddSubject}
            losSignal={losSignalByModule.brain || null}
            losCompanion={losCompanion}
            onExecuteLosSignal={(sig) => void handleExecuteLosSignal(sig)}
            onFeedbackLosSignal={(sig, act) => void handleFeedbackLosSignal(sig, act)}
          />
        </motion.div>
        <motion.div
          className="tab-pane"
          initial={false}
          animate={{ opacity: nav === 'solve' ? 1 : 0 }}
          transition={TRANSITION_FADE}
          style={{ display: nav === 'solve' ? 'flex' : 'none' }}
        >
          <SolvePage
            onToast={pushToast}
            isActive={nav === 'solve'}
            pendingSnipDataUrl={pendingSnipDataUrl}
            onConsumePendingSnip={() => setPendingSnipDataUrl(null)}
            userSubjects={userSubjects}
            onAddSubject={handleAddSubject}
            losSignal={losSignalByModule.solve || null}
            losCompanion={losCompanion}
            onExecuteLosSignal={(sig) => void handleExecuteLosSignal(sig)}
            onFeedbackLosSignal={(sig, act) => void handleFeedbackLosSignal(sig, act)}
          />
        </motion.div>
        <motion.div
          className="tab-pane"
          initial={false}
          animate={{ opacity: nav === 'palace' ? 1 : 0 }}
          transition={TRANSITION_FADE}
          style={{ display: nav === 'palace' ? 'flex' : 'none' }}
        >
          <PalacePage
            onToast={pushToast}
            isActive={nav === 'palace'}
            onImmersiveSurfaceChange={setPalaceImmersiveSurface}
            losSignal={losSignalByModule.palace || null}
            losCompanion={losCompanion}
            onExecuteLosSignal={(sig) => void handleExecuteLosSignal(sig)}
            onFeedbackLosSignal={(sig, act) => void handleFeedbackLosSignal(sig, act)}
          />
        </motion.div>
        <motion.div
          className="tab-pane"
          initial={false}
          animate={{ opacity: nav === 'settings' ? 1 : 0 }}
          transition={TRANSITION_FADE}
          style={{ display: nav === 'settings' ? 'flex' : 'none' }}
        >
          <SettingsPage
            onToast={pushToast}
            sidecarStatus={sidecarStatus}
            desktopSettings={settings}
            onSaveDesktopSettings={handleSaveSettings}
            onRestartBackend={handleRestartBackend}
            onUserUpdated={setUser}
            onOpenGuide={() => setGuideOpen(true)}
            userSubjects={userSubjects}
            onAddSubject={handleAddSubject}
            onRemoveSubject={handleRemoveSubject}
            onResetSubjects={handleResetSubjects}
          />
        </motion.div>
      </main>

      <OnboardingGuide
        open={guideOpen}
        immersive={immersive}
        currentNav={nav}
        onNavigate={setNav}
        onFinish={handleFinishGuide}
      />

      <CelebrationOverlay />
      <AppToaster theme={settings.theme} />
    </div>
    </MotionConfig>
  )
}
