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
  backdropTop: string
  backdropBottom: string
  wallLeft: string
  wallRight: string
  wallTrim: string
  floorA: string
  floorB: string
  floorStroke: string
  slabLeft: string
  slabRight: string
  rugMain: string
  rugBorder: string
  windowSkyTop: string
  windowSkyBottom: string
  windowEffect: 'stars' | 'sunbeams' | 'snow' | 'cyber'
  ambientTint: string
}

export const PALACE_THEMES: Record<PalaceRoomTheme, PalaceThemePalette> = {
  library: {
    id: 'library',
    label: '星夜藏书室',
    desc: '深胡桃木与静谧星空窗',
    backdropTop: '#121829',
    backdropBottom: '#0b0e18',
    wallLeft: '#272f45',
    wallRight: '#1f263a',
    wallTrim: '#5c4632',
    floorA: '#5f4631',
    floorB: '#543d2a',
    floorStroke: 'rgba(34, 22, 13, 0.35)',
    slabLeft: '#3a291c',
    slabRight: '#2b1e14',
    rugMain: '#7d2f3a',
    rugBorder: '#d9ab66',
    windowSkyTop: '#0d1a38',
    windowSkyBottom: '#223561',
    windowEffect: 'stars',
    ambientTint: 'rgba(230, 184, 115, 0.08)',
  },
  warm_study: {
    id: 'warm_study',
    label: '午后宣纸书斋',
    desc: '暖橡木地板与斜阳百叶窗',
    backdropTop: '#f3eadb',
    backdropBottom: '#e5d7c1',
    wallLeft: '#efe5d3',
    wallRight: '#e3d5be',
    wallTrim: '#b8946b',
    floorA: '#c9a273',
    floorB: '#bd9667',
    floorStroke: 'rgba(117, 81, 46, 0.25)',
    slabLeft: '#96724c',
    slabRight: '#7d5c3a',
    rugMain: '#4f7a6e',
    rugBorder: '#e2c48d',
    windowSkyTop: '#9cd2f5',
    windowSkyBottom: '#f7e6c4',
    windowEffect: 'sunbeams',
    ambientTint: 'rgba(255, 226, 168, 0.14)',
  },
  snow_cabin: {
    id: 'snow_cabin',
    label: '雪夜暖木屋',
    desc: '窗外飘雪与暖炉松木香',
    backdropTop: '#182436',
    backdropBottom: '#101824',
    wallLeft: '#4e392a',
    wallRight: '#3f2d21',
    wallTrim: '#7a593f',
    floorA: '#7a583b',
    floorB: '#6d4e34',
    floorStroke: 'rgba(42, 26, 15, 0.32)',
    slabLeft: '#4d3523',
    slabRight: '#3b281a',
    rugMain: '#983939',
    rugBorder: '#f0dfd0',
    windowSkyTop: '#1d3252',
    windowSkyBottom: '#42618c',
    windowEffect: 'snow',
    ambientTint: 'rgba(255, 190, 120, 0.12)',
  },
  cyber_lab: {
    id: 'cyber_lab',
    label: '极客星夜工坊',
    desc: '暗调钢木与护眼极光灯带',
    backdropTop: '#0d1420',
    backdropBottom: '#070a12',
    wallLeft: '#1c2436',
    wallRight: '#151c2b',
    wallTrim: '#304361',
    floorA: '#2a3345',
    floorB: '#242c3c',
    floorStroke: 'rgba(94, 194, 183, 0.18)',
    slabLeft: '#161d2b',
    slabRight: '#0f1420',
    rugMain: '#1e4249',
    rugBorder: '#5ec2b7',
    windowSkyTop: '#0b182e',
    windowSkyBottom: '#173e57',
    windowEffect: 'cyber',
    ambientTint: 'rgba(94, 194, 183, 0.09)',
  },
}

export function resolvePalaceTheme(raw: string | undefined): PalaceThemePalette {
  if (raw && raw in PALACE_THEMES) {
    return PALACE_THEMES[raw as PalaceRoomTheme]
  }
  return PALACE_THEMES.library
}
