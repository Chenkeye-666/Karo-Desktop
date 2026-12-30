export type AppThemeId = 'light' | 'cuphead' | 'espresso' | 'twilight' | 'rose' | 'obsidian'

export interface AppThemeMeta {
  id: AppThemeId
  label: string
  enLabel: string
  desc: string
  group: 'light' | 'dark'
  isDark: boolean
  windowBg: string
  /** 迷你预览色卡：[背景底色, 侧栏/卡片色, 主强调色, 文字主色] */
  preview: [string, string, string, string]
  swatch: [string, string, string]
}

export const APP_THEMES: AppThemeMeta[] = [
  {
    id: 'light',
    label: '浅色宣纸',
    enLabel: 'Daylight Paper',
    desc: '温润宣纸与焦糖琥珀，清爽通透的日间手账感',
    group: 'light',
    isDark: false,
    windowBg: '#f5f1e8',
    preview: ['#f5f1e8', '#fffdf9', '#b87a2a', '#24201a'],
    swatch: ['#f5f1e8', '#e8dcc6', '#b87a2a'],
  },
  {
    id: 'cuphead',
    label: '茶杯复古绘本',
    enLabel: 'Cuphead Parlor',
    desc: '1930s 奶油画纸、鼠尾草绿与爵士朱红，带复古手绘墨线质感',
    group: 'light',
    isDark: false,
    windowBg: '#f3e7ce',
    preview: ['#f3e7ce', '#fff9ea', '#c8503d', '#3a2618'],
    swatch: ['#f3e7ce', '#5e917d', '#c8503d'],
  },
  {
    id: 'espresso',
    label: '暖咖书斋夜',
    enLabel: 'Warm Espresso',
    desc: '暖炭胡桃木与香槟台灯光，最百搭星页书房与学伴',
    group: 'dark',
    isDark: true,
    windowBg: '#15110f',
    preview: ['#15110f', '#221c18', '#daa364', '#f3ebe0'],
    swatch: ['#15110f', '#2c231d', '#daa364'],
  },
  {
    id: 'twilight',
    label: '暮紫星穹',
    enLabel: 'Twilight Indigo',
    desc: '深邃暮蓝紫与月光薰衣草，浪漫通透的二次元星夜',
    group: 'dark',
    isDark: true,
    windowBg: '#100f1b',
    preview: ['#100f1b', '#1c1a30', '#9aa8ff', '#f0effa'],
    swatch: ['#100f1b', '#262344', '#9aa8ff'],
  },
  {
    id: 'rose',
    label: '巴黎晨雾粉',
    enLabel: 'Parisian Rose',
    desc: '深邃丝绒黑底、烟熏玻璃与玫瑰晨雾流光，高定暗黑质感',
    group: 'dark',
    isDark: true,
    windowBg: '#0c0910',
    preview: ['#0c0910', '#130e19', '#f09bb0', '#fff0f3'],
    swatch: ['#0c0910', '#7b6d9e', '#f09bb0'],
  },
  {
    id: 'obsidian',
    label: '极简曜石磨砂',
    enLabel: 'Minimal Obsidian',
    desc: '克制中性炭黑与微光柔铂，把视觉主角完全留给画面',
    group: 'dark',
    isDark: true,
    windowBg: '#101013',
    preview: ['#101013', '#1b1b21', '#d8c8ad', '#f2f2f4'],
    swatch: ['#101013', '#282832', '#d8c8ad'],
  },
]

const THEME_MAP: Record<AppThemeId, AppThemeMeta> = Object.fromEntries(
  APP_THEMES.map((t) => [t.id, t])
) as Record<AppThemeId, AppThemeMeta>

/**
 * 解析并平滑兼容历史主题值：
 * 旧版 'dark' 自动平滑升级为 'espresso'，旧版 'matcha' 平滑升级为 'rose'（巴黎晨雾粉）。
 */
export function resolveAppTheme(raw: string | null | undefined): AppThemeMeta {
  if (raw === 'dark') return THEME_MAP.espresso
  if (raw === 'matcha') return THEME_MAP.rose
  if (raw && raw in THEME_MAP) {
    return THEME_MAP[raw as AppThemeId]
  }
  return THEME_MAP.espresso
}

export function isDarkAppTheme(raw: string | null | undefined): boolean {
  return resolveAppTheme(raw).isDark
}

export function applyAppThemeToDocument(raw: string | null | undefined): AppThemeMeta {
  const meta = resolveAppTheme(raw)
  document.documentElement.setAttribute('data-theme', meta.id)
  document.documentElement.setAttribute('data-color-scheme', meta.isDark ? 'dark' : 'light')
  return meta
}
