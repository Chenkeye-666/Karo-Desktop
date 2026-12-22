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

const NAV_ITEMS: Array<{ key: NavKey; label: string; icon: typeof Clock }> = [
  { key: 'timer', label: '专注时钟', icon: Clock },
  { key: 'twin', label: 'AI 学伴', icon: Sparkles },
  { key: 'brain', label: '学习智脑', icon: Brain },
  { key: 'solve', label: 'AI 解题室', icon: Calculator },
  { key: 'palace', label: '记忆宫殿', icon: Landmark },
  { key: 'settings', label: '个人与设置', icon: Settings },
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
        <div className="brand-orb">K</div>
        <div>
          <div className="brand-title">Karo Desktop</div>
          <div className="brand-sub">{userNickname || '个人备考 AI 工作台'}</div>
        </div>
      </div>

      <nav className="nav-list">
        {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            className={`nav-item ${active === key ? 'active' : ''}`}
            onClick={() => onSelect(key)}
          >
            <Icon size={18} />
            <span style={{ flex: 1 }}>{label}</span>
            {key === 'timer' && activeTimerBadge && (
              <span className="badge badge-gold" style={{ fontSize: 11 }}>
                {activeTimerBadge}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="sidebar-footer">
        <button className="btn" onClick={onToggleTheme} style={{ width: '100%', justifyContent: 'flex-start' }}>
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          <span>{theme === 'dark' ? '切换浅雾紫主题' : '切换星空深色主题'}</span>
        </button>

        <div className="status-pill" title={`内置本地 Flask 端口: ${backendPort}`}>
          <span className={`status-dot ${backendOnline ? '' : 'offline'}`} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
              {backendOnline ? '本地引擎在线' : '引擎离线'}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              127.0.0.1:{backendPort} · SQLite
            </div>
          </div>
        </div>
      </div>
    </aside>
  )
}
