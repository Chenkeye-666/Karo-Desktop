import {
  Brain,
  Calculator,
  Clock,
  Landmark,
  Moon,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react'

export type NavKey = 'timer' | 'twin' | 'brain' | 'solve' | 'palace' | 'settings'

interface SidebarProps {
  active: NavKey
  onSelect: (key: NavKey) => void
  backendOnline: boolean
  backendPort: number
  userNickname: string
  activeTimerBadge: string | null
  theme: 'dark' | 'light'
  onToggleTheme: () => void
}

const STUDY_NAV: Array<{ key: NavKey; label: string; icon: typeof Clock }> = [
  { key: 'timer', label: '专注圣殿', icon: Clock },
  { key: 'twin', label: 'AI 学伴', icon: Sparkles },
  { key: 'brain', label: '学习智脑', icon: Brain },
  { key: 'solve', label: 'AI 解题室', icon: Calculator },
  { key: 'palace', label: '记忆宫殿', icon: Landmark },
]

export function Sidebar({
  active,
  onSelect,
  backendOnline,
  backendPort,
  userNickname,
  activeTimerBadge,
  theme,
  onToggleTheme,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">K</div>
        <div style={{ minWidth: 0 }}>
          <div className="brand-title">Karo 书斋</div>
          <div className="brand-sub">{userNickname || '个人备考 AI 工作台'}</div>
        </div>
      </div>

      {activeTimerBadge && active !== 'timer' && (
        <button className="sidebar-timer-pill" onClick={() => onSelect('timer')} title="点击回到专注圣殿">
          <span className="row" style={{ gap: 8, fontSize: 12.5, fontWeight: 600 }}>
            <span className="pulse-dot" />
            专注中
          </span>
          <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--accent)', fontSize: 13 }}>
            {activeTimerBadge}
          </span>
        </button>
      )}

      <div className="nav-list">
        <div className="nav-group-label">Study OS</div>
        {STUDY_NAV.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            className={`nav-item ${active === key ? 'active' : ''}`}
            onClick={() => onSelect(key)}
          >
            <Icon size={17} strokeWidth={1.9} />
            <span style={{ flex: 1 }}>{label}</span>
            {key === 'timer' && activeTimerBadge && active === 'timer' && (
              <span className="badge badge-gold" style={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}>
                {activeTimerBadge}
              </span>
            )}
          </button>
        ))}

        <div className="nav-group-label" style={{ marginTop: 14 }}>Workspace</div>
        <button
          className={`nav-item ${active === 'settings' ? 'active' : ''}`}
          onClick={() => onSelect('settings')}
        >
          <Settings size={17} strokeWidth={1.9} />
          <span>个人与引擎设置</span>
        </button>
      </div>

      <div className="sidebar-footer">
        <button
          className="btn btn-ghost"
          onClick={onToggleTheme}
          style={{ width: '100%', justifyContent: 'flex-start', padding: '7px 10px' }}
        >
          {theme === 'dark' ? <Sun size={15} color="var(--accent)" /> : <Moon size={15} color="var(--accent)" />}
          <span>{theme === 'dark' ? '宣纸日光主题' : '深夜墨砚主题'}</span>
        </button>

        <div className="status-pill" title={`内置本地 Flask 端口: ${backendPort}`}>
          <span className={`status-dot ${backendOnline ? '' : 'offline'}`} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 12 }}>
              {backendOnline ? '本地引擎在线' : '引擎离线'}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              127.0.0.1:{backendPort}
            </div>
          </div>
        </div>
      </div>
    </aside>
  )
}
