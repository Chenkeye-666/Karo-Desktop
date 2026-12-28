import type { PalaceItem, PalaceRoomTheme } from '../types/api'

export const ISO_VIEW_W = 820
export const ISO_VIEW_H = 560
export const ISO_TILE_W = 68
export const ISO_TILE_H = 34
export const ISO_ORIGIN_X = 410
export const ISO_ORIGIN_Y = 186
export const ISO_WALL_H = 166
export const ISO_SLAB_H = 20

export interface ScreenPoint {
  x: number
  y: number
}

/**
 * 将网格坐标 (gx, gy)（单元格中心）投影到 2.5D 等距屏幕坐标。
 * gx 沿右下方向增大，gy 沿左下方向增大；(0, 0) 为房间最内侧墙角。
 */
export function isoToScreen(gx: number, gy: number): ScreenPoint {
  return {
    x: ISO_ORIGIN_X + (gx - gy) * (ISO_TILE_W / 2),
    y: ISO_ORIGIN_Y + (gx + gy) * (ISO_TILE_H / 2) + ISO_TILE_H / 2,
  }
}

/**
 * 返回单元格 (gx, gy) 菱形四个顶点（上、右、下、左）字符串，供 SVG polygon 使用。
 */
export function isoTileDiamondPoints(gx: number, gy: number): string {
  const c = isoToScreen(gx, gy)
  const hw = ISO_TILE_W / 2
  const hh = ISO_TILE_H / 2
  return `${c.x},${c.y - hh} ${c.x + hw},${c.y} ${c.x},${c.y + hh} ${c.x - hw},${c.y}`
}

/**
 * 将 SVG 画布坐标反算为最近的整数网格坐标 (gx, gy)，超出 [0, gridW-1] × [0, gridH-1] 返回 null。
 */
export function screenToIso(
  sx: number,
  sy: number,
  gridW = 10,
  gridH = 10
): { gx: number; gy: number } | null {
  const dx = (sx - ISO_ORIGIN_X) / (ISO_TILE_W / 2)
  const dy = (sy - ISO_ORIGIN_Y) / (ISO_TILE_H / 2)
  const gx = Math.floor((dx + dy) / 2)
  const gy = Math.floor((dy - dx) / 2)
  if (gx < 0 || gy < 0 || gx >= gridW || gy >= gridH) return null
  return { gx, gy }
}

/**
 * 判断家具贴靠哪面墙，用于自动调整书柜/挂画朝向：
 * - 'right-wall'：贴右后墙 (gy === 0)，面向左下方
 * - 'left-wall'：贴左后墙 (gx === 0 且 gy > 0)，面向右下方
 * - 'floor'：位于地板中庭
 */
export function detectWallPlacement(gx: number, gy: number): 'left-wall' | 'right-wall' | 'floor' {
  if (gy === 0) return 'right-wall'
  if (gx === 0) return 'left-wall'
  return 'floor'
}

/**
 * 画家算法深度排序：按 (gx + gy) 由远及近渲染，保证前排家具自然遮挡后排家具。
 */
export function sortPalaceItemsByDepth(items: PalaceItem[]): PalaceItem[] {
  return [...items].sort((a, b) => {
    const da = a.grid_x + a.grid_y
    const db = b.grid_x + b.grid_y
    if (da !== db) return da - db
    if (a.grid_y !== b.grid_y) return a.grid_y - b.grid_y
    return a.id - b.id
  })
}

export interface PalaceThemePalette {
  id: PalaceRoomTheme
  label: string
  desc: string
  swatch: [string, string, string]
  isLightBackdrop: boolean
  backdropTop: string
  backdropBottom: string
  backdropGlow: string
  wallLeftTop: string
  wallLeft: string
  wallRightTop: string
  wallRight: string
  wallTrim: string
  wallTrimLight: string
  wainscotFill: string
  floorA: string
  floorB: string
  floorStroke: string
  slabLeft: string
  slabRight: string
  slabAccent: string
  rugMain: string
  rugInner: string
  rugBorder: string
  curtainColor: string
  curtainShadow: string
  windowSkyTop: string
  windowSkyBottom: string
  windowBeamColor: string
  windowBeamOpacity: number
  windowEffect: 'stars' | 'sunbeams' | 'snow' | 'cyber'
  moteColor: string
  ambientTint: string
}

export const PALACE_THEMES: Record<PalaceRoomTheme, PalaceThemePalette> = {
  library: {
    id: 'library',
    label: '星夜藏书室',
    desc: '深胡桃木护墙、黄铜壁灯与静谧星空窗',
    swatch: ['#1e2742', '#7d2f3a', '#e6b873'],
    isLightBackdrop: false,
    backdropTop: '#161f36',
    backdropBottom: '#090c15',
    backdropGlow: 'rgba(230, 184, 115, 0.14)',
    wallLeftTop: '#2f3957',
    wallLeft: '#202840',
    wallRightTop: '#242d47',
    wallRight: '#171e31',
    wallTrim: '#634831',
    wallTrimLight: '#9c754d',
    wainscotFill: '#3b2b20',
    floorA: '#654932',
    floorB: '#573e2a',
    floorStroke: 'rgba(30, 19, 10, 0.36)',
    slabLeft: '#3d2a1c',
    slabRight: '#2a1c12',
    slabAccent: '#c99b56',
    rugMain: '#7b2a37',
    rugInner: '#5e1e29',
    rugBorder: '#e2b76e',
    curtainColor: '#5c2230',
    curtainShadow: '#3d1520',
    windowSkyTop: '#08122b',
    windowSkyBottom: '#233a6b',
    windowBeamColor: '#a9cbff',
    windowBeamOpacity: 0.16,
    windowEffect: 'stars',
    moteColor: '#f6d58e',
    ambientTint: 'rgba(230, 184, 115, 0.08)',
  },
  warm_study: {
    id: 'warm_study',
    label: '午后宣纸书斋',
    desc: '暖橡木地板、斜阳百叶窗与清雅挂轴',
    swatch: ['#f5ebd8', '#c89b68', '#528073'],
    isLightBackdrop: true,
    backdropTop: '#f8f0e2',
    backdropBottom: '#e5d4ba',
    backdropGlow: 'rgba(255, 214, 138, 0.34)',
    wallLeftTop: '#faf3e6',
    wallLeft: '#ede1cc',
    wallRightTop: '#f0e4cf',
    wallRight: '#dfd0b6',
    wallTrim: '#b68c5e',
    wallTrimLight: '#d8b489',
    wainscotFill: '#d8be98',
    floorA: '#d4ab7a',
    floorB: '#c79c6b',
    floorStroke: 'rgba(122, 83, 44, 0.24)',
    slabLeft: '#9e764d',
    slabRight: '#805d3a',
    slabAccent: '#e7c996',
    rugMain: '#4c7c6f',
    rugInner: '#3e685c',
    rugBorder: '#e8cda0',
    curtainColor: '#f7efe0',
    curtainShadow: '#decba9',
    windowSkyTop: '#7dc5f2',
    windowSkyBottom: '#fce7be',
    windowBeamColor: '#ffe299',
    windowBeamOpacity: 0.3,
    windowEffect: 'sunbeams',
    moteColor: '#fff2c2',
    ambientTint: 'rgba(255, 224, 160, 0.15)',
  },
  snow_cabin: {
    id: 'snow_cabin',
    label: '雪夜暖木屋',
    desc: '北欧原木叠墙、暖光串灯与窗外飘雪',
    swatch: ['#5f412c', '#9e3b3b', '#f5c782'],
    isLightBackdrop: false,
    backdropTop: '#1a2940',
    backdropBottom: '#0d1522',
    backdropGlow: 'rgba(255, 179, 102, 0.16)',
    wallLeftTop: '#6b4b34',
    wallLeft: '#533927',
    wallRightTop: '#593d29',
    wallRight: '#422c1d',
    wallTrim: '#8a6244',
    wallTrimLight: '#ba8c65',
    wainscotFill: '#4a3222',
    floorA: '#855f3f',
    floorB: '#765336',
    floorStroke: 'rgba(44, 26, 13, 0.34)',
    slabLeft: '#523722',
    slabRight: '#3c2718',
    slabAccent: '#dfad72',
    rugMain: '#9b3538',
    rugInner: '#7e282b',
    rugBorder: '#f4e4d4',
    curtainColor: '#8d3234',
    curtainShadow: '#632022',
    windowSkyTop: '#182d4d',
    windowSkyBottom: '#4b6c99',
    windowBeamColor: '#c9e0ff',
    windowBeamOpacity: 0.17,
    windowEffect: 'snow',
    moteColor: '#ffd494',
    ambientTint: 'rgba(255, 184, 108, 0.14)',
  },
  cyber_lab: {
    id: 'cyber_lab',
    label: '极客星夜工坊',
    desc: '声学格栅墙、护眼极光灯带与全景夜窗',
    swatch: ['#151e30', '#1d4d57', '#5ec2b7'],
    isLightBackdrop: false,
    backdropTop: '#101a2e',
    backdropBottom: '#060911',
    backdropGlow: 'rgba(94, 194, 183, 0.16)',
    wallLeftTop: '#232e47',
    wallLeft: '#171f33',
    wallRightTop: '#1b2438',
    wallRight: '#111827',
    wallTrim: '#2d3f5e',
    wallTrimLight: '#5ec2b7',
    wainscotFill: '#1a2438',
    floorA: '#2d374c',
    floorB: '#252e40',
    floorStroke: 'rgba(94, 194, 183, 0.19)',
    slabLeft: '#171f30',
    slabRight: '#0f1522',
    slabAccent: '#5ec2b7',
    rugMain: '#1a424b',
    rugInner: '#13323a',
    rugBorder: '#64d8cb',
    curtainColor: '#1e2b42',
    curtainShadow: '#121a2b',
    windowSkyTop: '#071124',
    windowSkyBottom: '#163c59',
    windowBeamColor: '#5ec2b7',
    windowBeamOpacity: 0.18,
    windowEffect: 'cyber',
    moteColor: '#7be3d7',
    ambientTint: 'rgba(94, 194, 183, 0.09)',
  },
}

export function resolvePalaceTheme(raw: string | undefined): PalaceThemePalette {
  if (raw && raw in PALACE_THEMES) {
    return PALACE_THEMES[raw as PalaceRoomTheme]
  }
  return PALACE_THEMES.library
}
