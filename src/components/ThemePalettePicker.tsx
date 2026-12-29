import { useEffect, useRef, useState } from 'react'
import { Check, ChevronUp, Coffee, Gem, LampDesk, Moon, MoonStar, Palette, Sun, Trees } from 'lucide-react'
import { APP_THEMES, type AppThemeId, type AppThemeMeta, resolveAppTheme } from '../constants/themes'

function renderThemeIcon(themeId: AppThemeId, size = 14) {
  switch (themeId) {
    case 'light':
      return <Sun size={size} strokeWidth={2} />
    case 'cuphead':
      return <Coffee size={size} strokeWidth={2} />
    case 'espresso':
      return <LampDesk size={size} strokeWidth={2} />
    case 'twilight':
      return <MoonStar size={size} strokeWidth={2} />
    case 'matcha':
      return <Trees size={size} strokeWidth={2} />
    case 'obsidian':
      return <Gem size={size} strokeWidth={2} />
  }
}

interface ThemeMiniPreviewProps {
  theme: AppThemeMeta
}

function ThemeMiniPreview({ theme }: ThemeMiniPreviewProps) {
  const [bg, card, accent, text] = theme.preview
  return (
    <span className="theme-mini-preview" style={{ background: bg }} aria-hidden="true">
      <span className="theme-mini-sidebar" style={{ background: card, opacity: 0.92 }}>
        <span className="theme-mini-dot" style={{ background: accent }} />
        <span className="theme-mini-line" style={{ background: text, opacity: 0.4 }} />
        <span className="theme-mini-line short" style={{ background: text, opacity: 0.25 }} />
      </span>
      <span className="theme-mini-body">
        <span className="theme-mini-card" style={{ background: card }}>
          <span className="theme-mini-accent-bar" style={{ background: accent }} />
          <span className="theme-mini-line" style={{ background: text, opacity: 0.35 }} />
        </span>
      </span>
    </span>
  )
}

interface SidebarThemePickerProps {
  currentTheme: string
  onSelectTheme: (theme: AppThemeId) => void
}

export function SidebarThemePicker({ currentTheme, onSelectTheme }: SidebarThemePickerProps) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const active = resolveAppTheme(currentTheme)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const lightThemes = APP_THEMES.filter((t) => t.group === 'light')
  const darkThemes = APP_THEMES.filter((t) => t.group === 'dark')

  return (
    <div className="theme-picker-wrap" data-tour="sidebar-theme" ref={wrapRef}>
      {open && (
        <div className="theme-popover" role="dialog" aria-label="选择外观主题">
          <div className="theme-popover-header">
            <span className="row" style={{ gap: 6, fontWeight: 700, fontSize: 13 }}>
              <Palette size={14} color="var(--accent)" /> 星页外观主题
            </span>
            <span className="muted" style={{ fontSize: 11 }}>
              点击即时预览切换
            </span>
          </div>

          <div className="theme-group-title">
            <Sun size={11} /> 日间绘本 · 2 套
          </div>
          <div className="theme-option-list">
            {lightThemes.map((t) => {
              const selected = active.id === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`theme-option-card ${selected ? 'active' : ''}`}
                  onClick={() => onSelectTheme(t.id)}
                >
                  <ThemeMiniPreview theme={t} />
                  <span className="theme-option-info">
                    <span className="theme-option-name">{t.label}</span>
                    <span className="theme-option-desc">{t.desc}</span>
                  </span>
                  {selected && (
                    <span className="theme-option-check">
                      <Check size={13} />
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div className="theme-group-title" style={{ marginTop: 10 }}>
            <Moon size={11} /> 夜间氛围 · 4 套精选
          </div>
          <div className="theme-option-list">
            {darkThemes.map((t) => {
              const selected = active.id === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`theme-option-card ${selected ? 'active' : ''}`}
                  onClick={() => onSelectTheme(t.id)}
                >
                  <ThemeMiniPreview theme={t} />
                  <span className="theme-option-info">
                    <span className="theme-option-name">{t.label}</span>
                    <span className="theme-option-desc">{t.desc}</span>
                  </span>
                  {selected && (
                    <span className="theme-option-check">
                      <Check size={13} />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}

      <button
        type="button"
        className={`btn btn-ghost theme-trigger-btn ${open ? 'open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title="切换日间宣纸、茶杯绘本或 4 套精选深色主题"
      >
        <span className="theme-trigger-icon" aria-hidden="true">
          {renderThemeIcon(active.id, 13)}
        </span>
        <span className="theme-trigger-label">{active.label}</span>
        <ChevronUp
          size={13}
          style={{
            opacity: 0.65,
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.16s ease',
          }}
        />
      </button>
    </div>
  )
}

interface SettingsThemeGridProps {
  currentTheme: string
  onSelectTheme: (theme: AppThemeId) => void
}

export function SettingsThemeGrid({ currentTheme, onSelectTheme }: SettingsThemeGridProps) {
  const active = resolveAppTheme(currentTheme)
  return (
    <div className="theme-settings-grid">
      {APP_THEMES.map((t) => {
        const selected = active.id === t.id
        return (
          <button
            key={t.id}
            type="button"
            className={`theme-option-card ${selected ? 'active' : ''}`}
            onClick={() => onSelectTheme(t.id)}
          >
            <ThemeMiniPreview theme={t} />
            <span className="theme-option-info">
              <span className="theme-option-name">
                {t.label}
                <span className="theme-option-tag">{t.isDark ? '深色' : '浅色'}</span>
              </span>
              <span className="theme-option-desc">{t.desc}</span>
            </span>
            {selected && (
              <span className="theme-option-check">
                <Check size={13} />
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
