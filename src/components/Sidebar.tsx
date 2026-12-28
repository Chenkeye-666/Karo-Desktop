import {
  Brain,
  Calculator,
  Clock,
  Compass,
  Landmark,
  Moon,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react'
import { NoctilAppIcon } from './BrandLogo'

export type NavKey = 'timer' | 'twin' | 'brain' | 'solve' | 'palace' | 'settings'

interface SidebarProps {
  active: NavKey
  onSelect: (key: NavKey) => void
  backendOnline: boolean
  userNickname: string
  activeTimerBadge: string | null
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  onOpenGuide: () => void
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
  userNickname,
  activeTimerBadge,
  theme,
  onToggleTheme,
  onOpenGuide,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <NoctilAppIcon size={40} />
        <div style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 6, alignItems: 'baseline' }}>
            <div className="brand-title">星栖</div>
            <span className="brand-en">NOCTIL</span>
          </div>
          <div className="brand-sub">{userNickname || '静谧星夜书斋'}</div>
        </div>
      </div>

      {activeTimerBadge && active !== 'timer' && (
        <button className="sidebar-timer-pill" onClick={() => onSelect('timer')} title="回到专注圣殿">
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
        <div className="nav-group-label">学习空间</div>
        {STUDY_NAV.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            data-tour={`nav-${key}`}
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

        <div className="nav-group-label" style={{ marginTop: 14 }}>偏好</div>
        <button
          data-tour="nav-settings"
          className={`nav-item ${active === 'settings' ? 'active' : ''}`}
          onClick={() => onSelect('settings')}
        >
          <Settings size={17} strokeWidth={1.9} />
          <span>设置</span>
        </button>
      </div>

      <div className="sidebar-footer">
        <button
          className="btn btn-ghost"
          onClick={onOpenGuide}
          style={{ width: '100%', justifyContent: 'flex-start', padding: '7px 10px' }}
        >
          <Compass size={15} color="var(--teal)" />
          <span>新手引导</span>
        </button>

        <button
          className="btn btn-ghost"
          onClick={onToggleTheme}
          style={{ width: '100%', justifyContent: 'flex-start', padding: '7px 10px' }}
        >
          {theme === 'dark' ? <Sun size={15} color="var(--accent)" /> : <Moon size={15} color="var(--accent)" />}
          <span>{theme === 'dark' ? '浅色宣纸主题' : '深色星夜主题'}</span>
        </button>

        {!backendOnline && (
          <div className="status-pill">
            <span className="status-dot offline" />
            <div style={{ fontWeight: 600, color: 'var(--danger)', fontSize: 12 }}>
              服务已断开
            </div>
          </div>
        )}
      </div>
    </aside>
  )
}
