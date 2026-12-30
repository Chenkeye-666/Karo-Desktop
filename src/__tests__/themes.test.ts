import { describe, expect, it } from 'vitest'
import { APP_THEMES, isDarkAppTheme, resolveAppTheme } from '../constants/themes'

describe('Xingye multi-theme palette system', () => {
  it('defines 2 light themes and 4 curated dark themes with unique ids and valid colors', () => {
    expect(APP_THEMES).toHaveLength(6)
    const ids = new Set(APP_THEMES.map((t) => t.id))
    expect(ids.size).toBe(6)
    expect(APP_THEMES.filter((t) => !t.isDark).map((t) => t.id)).toEqual(['light', 'cuphead'])
    expect(APP_THEMES.filter((t) => t.isDark).map((t) => t.id)).toEqual([
      'espresso',
      'twilight',
      'rose',
      'obsidian',
    ])
    for (const theme of APP_THEMES) {
      expect(theme.windowBg).toMatch(/^#[0-9a-f]{6}$/i)
      expect(theme.preview).toHaveLength(4)
      expect(theme.swatch).toHaveLength(3)
    }
  })

  it('migrates legacy dark and matcha themes smoothly and handles unknown fallback', () => {
    expect(resolveAppTheme('dark').id).toBe('espresso')
    expect(resolveAppTheme('matcha').id).toBe('rose')
    expect(resolveAppTheme('unknown-theme').id).toBe('espresso')
    expect(resolveAppTheme(undefined).id).toBe('espresso')
    expect(resolveAppTheme('light').id).toBe('light')
    expect(resolveAppTheme('cuphead').id).toBe('cuphead')
    expect(resolveAppTheme('twilight').id).toBe('twilight')
    expect(resolveAppTheme('rose').id).toBe('rose')
    expect(resolveAppTheme('obsidian').id).toBe('obsidian')
  })

  it('accurately detects dark vs light surface polarity', () => {
    expect(isDarkAppTheme('light')).toBe(false)
    expect(isDarkAppTheme('cuphead')).toBe(false)
    expect(isDarkAppTheme('dark')).toBe(true)
    expect(isDarkAppTheme('espresso')).toBe(true)
    expect(isDarkAppTheme('twilight')).toBe(true)
    expect(isDarkAppTheme('rose')).toBe(true)
    expect(isDarkAppTheme('matcha')).toBe(true)
    expect(isDarkAppTheme('obsidian')).toBe(true)
  })
})
