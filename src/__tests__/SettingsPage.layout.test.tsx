// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopSettings, SidecarStatus } from '../../electron/sidecar'

const mockApi = vi.hoisted(() => ({
  getMe: vi.fn(),
  getProfile: vi.fn(),
  getDevices: vi.fn(),
  listDataRequests: vi.fn(),
  updateMe: vi.fn(),
  updatePrivacy: vi.fn(),
  getCurrentDeviceId: vi.fn(() => 'dev-current'),
}))

vi.mock('../api/client', () => ({
  api: mockApi,
}))

import { SettingsPage } from '../pages/SettingsPage'

const BASE_SETTINGS: DesktopSettings = {
  llmApiKey: '',
  llmBaseUrl: 'https://api.deepseek.com/v1',
  llmModel: 'deepseek-chat',
  visionApiKey: '',
  visionBaseUrl: '',
  visionModel: '',
  aiDailyQuota: 50,
  ocrDailyQuota: 20,
  autoLoginPhone: '13800138000',
  closeToTray: true,
  theme: 'cuphead',
  focusSceneId: 'sanctuary',
  focusAutoImmersive: false,
  focusAutoDnd: false,
  focusAmbientId: 'none',
  focusAmbientVolume: 0.45,
  focusMusicVolume: 0.5,
  subjects: ['数学', '数据结构'],
}

const BASE_SIDECAR: SidecarStatus = {
  running: true,
  port: 15080,
  apiBaseUrl: 'http://127.0.0.1:15080/api/v1',
  healthUrl: 'http://127.0.0.1:15080/api/v1/health',
  dbPath: 'D:\\XingyeData\\karo.db',
  uploadDir: 'D:\\XingyeData\\uploads',
  pythonPath: 'python',
  lastError: null,
  logs: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  mockApi.getMe.mockResolvedValue({
    id: 1,
    phone: '13800138000',
    nickname: '星页同学',
    grade: '大三',
    major: '计算机',
    goal: '期末冲刺',
  })
  mockApi.getProfile.mockResolvedValue({
    privacy: { show_online: true, personalized_rec: true, push_enabled: true },
    tags: { personality: ['理性'], habits: [], aesthetic: [], weakness: [], emotion_tendency: [] },
  })
  mockApi.getDevices.mockResolvedValue({
    items: [
      { id: 1, device_id: 'dev-current', platform: 'desktop', last_active_at: '2026-12-30T10:00:00Z' },
    ],
  })
  mockApi.listDataRequests.mockResolvedValue({ items: [] })

  ;(window as unknown as { karoDesktop?: Record<string, unknown> }).karoDesktop = {
    getStorageInfo: vi.fn().mockResolvedValue({
      currentDir: 'D:\\XingyeData',
      defaultDir: 'C:\\Users\\test\\AppData\\Roaming\\xingye',
      isCustom: true,
      businessBytes: 12 * 1024 * 1024,
    }),
    listBackups: vi.fn().mockResolvedValue({
      backupsDir: 'D:\\XingyeData\\backups',
      weeklyIntervalDays: 7,
      maxAutoKeep: 4,
      lastAutoBackupAt: '2026-12-29T08:00:00Z',
      backups: [
        { filename: 'backup-1.zip', fullPath: 'D:\\XingyeData\\backups\\backup-1.zip', sizeBytes: 1024000, createdAt: '2026-12-30T08:00:00Z', kind: 'manual' },
        { filename: 'backup-2.zip', fullPath: 'D:\\XingyeData\\backups\\backup-2.zip', sizeBytes: 1024000, createdAt: '2026-12-29T08:00:00Z', kind: 'auto' },
      ],
    }),
    getUpdaterState: vi.fn().mockResolvedValue({
      status: 'available',
      currentVersion: '0.3.5',
      availableVersion: '0.3.6',
      percent: 0,
      message: '有可用的桌面端新版本，点击即可下载安装',
      releaseNotes: '设置页三段式 Bento 重构',
    }),
    onUpdaterStateChanged: vi.fn(() => () => undefined),
    testAiConfig: vi.fn().mockResolvedValue({
      ok: true,
      llm: { ok: true, model: 'deepseek-chat', latencyMs: 115, message: '对话模型连接正常（115ms）' },
    }),
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    installUpdate: vi.fn(),
    openDataDir: vi.fn(),
    openBackupsDir: vi.fn(),
  }
})

afterEach(() => {
  delete (window as unknown as { karoDesktop?: unknown }).karoDesktop
  cleanup()
})

describe('SettingsPage General & AI three-tier Bento layout', () => {
  it('keeps top-right 4 tabs, surfaces updater on top command strip, and expands AI advanced quotas on demand', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { container } = render(
      <SettingsPage
        onToast={vi.fn()}
        sidecarStatus={BASE_SIDECAR}
        desktopSettings={BASE_SETTINGS}
        onSaveDesktopSettings={onSave}
        onRestartBackend={vi.fn().mockResolvedValue(undefined)}
        onUserUpdated={vi.fn()}
        onOpenGuide={vi.fn()}
        userSubjects={['数学', '数据结构']}
        onAddSubject={vi.fn().mockReturnValue(null)}
        onRemoveSubject={vi.fn()}
        onResetSubjects={vi.fn()}
      />
    )

    // 原右上 4 Tab 完整保留并具备标准 tab role 与选中态
    expect(screen.getByRole('tab', { name: /通用与 AI/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tab', { name: /个人资料/ })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /学习画像/ })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /隐私与数据/ })).toBeTruthy()

    // 顶部轻控制台直出版本更新入口
    expect(await screen.findByText('发现新版本 v0.3.6')).toBeTruthy()
    expect(screen.getByRole('button', { name: /下载 v0.3.6/ })).toBeTruthy()

    // 保留新手引导锚点，默认折叠识图与配额，点击可展开
    expect(container.querySelector('[data-tour="settings-ai"]')).toBeTruthy()
    expect(screen.queryByPlaceholderText('例如 qwen-vl-plus')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /识图模型与每日配额/ }))
    expect(screen.getByPlaceholderText('例如 qwen-vl-plus')).toBeTruthy()

    // 填写密钥并检测连通性 + 保存
    fireEvent.change(screen.getByPlaceholderText('sk-...'), { target: { value: 'sk-bento-test' } })
    fireEvent.click(screen.getByRole('button', { name: /检测密钥是否有效/ }))
    await waitFor(() => {
      expect(screen.getByText(/对话模型连接正常/)).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: /保存并生效/ }))
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ llmApiKey: 'sk-bento-test' }), true)
    })
  })

  it('toggles control-center tiles immediately and keeps backup history collapsed until toggled', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(
      <SettingsPage
        onToast={vi.fn()}
        sidecarStatus={BASE_SIDECAR}
        desktopSettings={BASE_SETTINGS}
        onSaveDesktopSettings={onSave}
        onRestartBackend={vi.fn().mockResolvedValue(undefined)}
        onUserUpdated={vi.fn()}
        onOpenGuide={vi.fn()}
        userSubjects={['数学', '数据结构']}
        onAddSubject={vi.fn().mockReturnValue(null)}
        onRemoveSubject={vi.fn()}
        onResetSubjects={vi.fn()}
      />
    )

    // 3 格控制中心磁贴即时切换
    const fullscreenTile = screen.getByRole('switch', { name: '专注自动全屏' })
    expect(fullscreenTile.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(fullscreenTile)
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({ focusAutoImmersive: true }, false)
    })

    // 历史备份列表默认收起，不撑高卡片，点击展开可见
    const historyBtn = await screen.findByRole('button', { name: /历史备份 \(2\)/ })
    expect(screen.queryByText('backup-1.zip')).toBeNull()
    fireEvent.click(historyBtn)
    expect(screen.getByText('backup-1.zip')).toBeTruthy()
    expect(screen.getByText('backup-2.zip')).toBeTruthy()
  })
})
