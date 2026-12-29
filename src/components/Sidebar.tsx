import {
  Brain,
  Calculator,
  Clock,
  Compass,
  Landmark,
  Settings,
  Sparkles,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { SPRING_POP, SPRING_SNAPPY } from '../constants/motion'
import type { AppThemeId } from '../constants/themes'
import { XingyeAppIcon } from './BrandLogo'
import { SidebarThemePicker } from './ThemePalettePicker'

export type NavKey = 'timer' | 'twin' | 'brain' | 'solve' | 'palace' | 'settings'

interface SidebarProps {
  active: NavKey
  onSelect: (key: NavKey) => void
  backendOnline: boolean
  userNickname: string
  activeTimerBadge: string | null
  losBadges?: Partial<Record<NavKey, { count: number; title: string }>>
  theme: string
  onSelectTheme: (theme: AppThemeId) => void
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
  losBadges,
  theme,
  onSelectTheme,
  onOpenGuide,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <XingyeAppIcon size={40} />
        <div style={{ minWidth: 0 }}>
          <div className="brand-title">星页</div>
          <div className="brand-sub">{userNickname || '我的私人书斋'}</div>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {activeTimerBadge && active !== 'timer' && (
          <motion.button
            key="sidebar-timer-pill"
            className="sidebar-timer-pill"
            initial={{ opacity: 0, y: -8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={SPRING_POP}
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => onSelect('timer')}
            title="回到专注圣殿"
          >
            <span className="row" style={{ gap: 8, fontSize: 12.5, fontWeight: 600 }}>
              <span className="pulse-dot" />
              专注中
            </span>
            <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--accent)', fontSize: 13 }}>
              {activeTimerBadge}
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      <div className="nav-list">
        <div className="nav-group-label">学习空间</div>
        {STUDY_NAV.map(({ key, label, icon: Icon }) => {
          const isCurrent = active === key
          const losBadge = !isCurrent ? losBadges?.[key] : undefined
          return (
            <button
              key={key}
              data-tour={`nav-${key}`}
              className={`nav-item ${isCurrent ? 'active' : ''}`}
              title={losBadge ? `学习建议：${losBadge.title}` : undefined}
              onClick={() => onSelect(key)}
            >
              {isCurrent && (
                <>
                  <motion.span
                    layoutId="sidebar-nav-bg"
                    className="nav-item-active-bg"
                    transition={SPRING_SNAPPY}
                    aria-hidden="true"
                  />
                  <motion.span
                    layoutId="sidebar-nav-bar"
                    className="nav-item-active-bar"
                    transition={SPRING_SNAPPY}
                    aria-hidden="true"
                  />
                </>
              )}
              <Icon size={17} strokeWidth={1.9} className="nav-item-content" />
              <span className="nav-item-content" style={{ flex: 1 }}>{label}</span>
              {key === 'timer' && activeTimerBadge && active === 'timer' ? (
                <span className="badge badge-gold nav-item-content" style={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}>
                  {activeTimerBadge}
                </span>
              ) : losBadge ? (
                <span
                  className="nav-los-dot nav-item-content"
                  aria-label={`有 ${losBadge.count} 条学习建议`}
                />
              ) : null}
            </button>
          )
        })}

        <div className="nav-group-label" style={{ marginTop: 14 }}>偏好</div>
        <button
          data-tour="nav-settings"
          className={`nav-item ${active === 'settings' ? 'active' : ''}`}
          onClick={() => onSelect('settings')}
        >
          {active === 'settings' && (
            <>
              <motion.span
                layoutId="sidebar-nav-bg"
                className="nav-item-active-bg"
                transition={SPRING_SNAPPY}
                aria-hidden="true"
              />
              <motion.span
                layoutId="sidebar-nav-bar"
                className="nav-item-active-bar"
                transition={SPRING_SNAPPY}
                aria-hidden="true"
              />
            </>
          )}
          <Settings size={17} strokeWidth={1.9} className="nav-item-content" />
          <span className="nav-item-content">设置</span>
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

        <SidebarThemePicker currentTheme={theme} onSelectTheme={onSelectTheme} />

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
