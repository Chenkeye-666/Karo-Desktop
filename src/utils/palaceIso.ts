import floorCupheadTex from '../assets/palace/floor-cuphead.webp'
import floorLibraryTex from '../assets/palace/floor-library.webp'
import floorSnowCabinTex from '../assets/palace/floor-snow-cabin.webp'
import floorWarmStudyTex from '../assets/palace/floor-warm-study.webp'
import wallCupheadTex from '../assets/palace/wall-cuphead.webp'
import wallLibraryTex from '../assets/palace/wall-library.webp'
import wallSnowCabinTex from '../assets/palace/wall-snow-cabin.webp'
import wallWarmStudyTex from '../assets/palace/wall-warm-study.webp'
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
 * 拖拽家具专用的全房间（地板 + 左右墙面）落点反算：
 * 1. 光标在 10×10 地板菱形内 → 精确落到光标正下方的格子（所见即所得，彻底消除抓高家具顶部导致前排拖不过去的偏移 Bug）；
 * 2. 光标在左墙面上方 → 垂直向下投影吸附到贴左墙格 (gx = 0, gy)；
 * 3. 光标在右墙面上方 → 垂直向下投影吸附到贴右墙格 (gx, gy = 0)；
 * 4. 光标略微超出前侧边缘（<= 1.5 格）→ 平滑吸附到边缘格；拖出过远返回 null 取消。
 */
export function resolveDragTile(
  sx: number,
  sy: number,
  gridW = 10,
  gridH = 10,
  wallHeight = ISO_WALL_H
): { gx: number; gy: number } | null {
  const exact = screenToIso(sx, sy, gridW, gridH)
  if (exact) return exact

  const halfW = ISO_TILE_W / 2
  const halfH = ISO_TILE_H / 2
  const leftEdgeX = ISO_ORIGIN_X - gridH * halfW
  const rightEdgeX = ISO_ORIGIN_X + gridW * halfW

  // 检查光标是否落在左后墙区域（x ∈ [leftEdgeX - 24, ISO_ORIGIN_X] 且在左墙地板线之上）
  if (sx >= leftEdgeX - 24 && sx <= ISO_ORIGIN_X) {
    const t = Math.max(0, Math.min(gridH - 0.001, (ISO_ORIGIN_X - sx) / halfW))
    const floorLineY = ISO_ORIGIN_Y + t * halfH
    const topLineY = floorLineY - wallHeight - 28
    if (sy >= topLineY && sy <= floorLineY + 12) {
      return { gx: 0, gy: Math.max(0, Math.min(gridH - 1, Math.floor(t))) }
    }
  }

  // 检查光标是否落在右后墙区域（x ∈ [ISO_ORIGIN_X, rightEdgeX + 24] 且在右墙地板线之上）
  if (sx >= ISO_ORIGIN_X && sx <= rightEdgeX + 24) {
    const t = Math.max(0, Math.min(gridW - 0.001, (sx - ISO_ORIGIN_X) / halfW))
    const floorLineY = ISO_ORIGIN_Y + t * halfH
    const topLineY = floorLineY - wallHeight - 28
    if (sy >= topLineY && sy <= floorLineY + 12) {
      return { gx: Math.max(0, Math.min(gridW - 1, Math.floor(t))), gy: 0 }
    }
  }

  // 前侧边缘柔和吸附
  const dx = (sx - ISO_ORIGIN_X) / halfW
  const dy = (sy - ISO_ORIGIN_Y) / halfH
  const rawGx = (dx + dy) / 2
  const rawGy = (dy - dx) / 2
  const margin = 1.6
  if (rawGx < -margin || rawGy < -margin || rawGx > gridW + margin || rawGy > gridH + margin) {
    return null
  }
  return {
    gx: Math.max(0, Math.min(gridW - 1, Math.floor(rawGx))),
    gy: Math.max(0, Math.min(gridH - 1, Math.floor(rawGy))),
  }
}

export function screenToIsoClamped(
  sx: number,
  sy: number,
  gridW = 10,
  gridH = 10,
  margin = 1.6
): { gx: number; gy: number } | null {
  const dx = (sx - ISO_ORIGIN_X) / (ISO_TILE_W / 2)
  const dy = (sy - ISO_ORIGIN_Y) / (ISO_TILE_H / 2)
  const rawGx = (dx + dy) / 2
  const rawGy = (dy - dx) / 2
  if (rawGx < -margin || rawGy < -margin || rawGx > gridW + margin || rawGy > gridH + margin) {
    return null
  }
  const gx = Math.max(0, Math.min(gridW - 1, Math.floor(rawGx)))
  const gy = Math.max(0, Math.min(gridH - 1, Math.floor(rawGy)))
  return { gx, gy }
}

export const PALACE_MIN_ZOOM = 1.0
export const PALACE_MAX_ZOOM = 2.6

export interface PalaceCameraViewBox {
  x: number
  y: number
  w: number
  h: number
  zoom: number
  panX: number
  panY: number
}

/**
 * 根据房间基准画布与当前镜头缩放倍率/偏移，计算精确的 SVG viewBox，
 * 同时对缩放与平移做安全边界钳制，确保不会把房间拖出视野外。
 */
export function computeCameraViewBox(
  baseX: number,
  baseY: number,
  baseW: number,
  baseH: number,
  zoom: number,
  panX: number,
  panY: number
): PalaceCameraViewBox {
  const safeZoom = Math.max(PALACE_MIN_ZOOM, Math.min(PALACE_MAX_ZOOM, zoom))
  const w = baseW / safeZoom
  const h = baseH / safeZoom
  const extraMargin = safeZoom > 1.01 ? 56 : 0
  const maxPanX = Math.max(0, (baseW - w) / 2 + extraMargin)
  const maxPanY = Math.max(0, (baseH - h) / 2 + extraMargin)
  const clampedPanX = safeZoom <= 1.001 ? 0 : Math.max(-maxPanX, Math.min(maxPanX, panX))
  const clampedPanY = safeZoom <= 1.001 ? 0 : Math.max(-maxPanY, Math.min(maxPanY, panY))
  const centerX = baseX + baseW / 2 + clampedPanX
  const centerY = baseY + baseH / 2 + clampedPanY
  return {
    x: centerX - w / 2,
    y: centerY - h / 2,
    w,
    h,
    zoom: safeZoom,
    panX: clampedPanX,
    panY: clampedPanY,
  }
}

/**
 * 计算将平面 2:1 全景墙面贴图（宽 2*span，高 ISO_WALL_H）与 1:1 俯视地板贴图（span×span）
 * 精确折叠到 2.5D 正交等距左墙、右墙与地板菱形上的 SVG affine matrix 字符串。
 */
export function isoSurfaceTextureMatrices(gridW = 10, gridH = 10, wallHeight = ISO_WALL_H) {
  const spanW = gridW * (ISO_TILE_W / 2)
  const spanH = gridH * (ISO_TILE_W / 2)
  const wallTopY = ISO_ORIGIN_Y - wallHeight
  const leftWallTopX = ISO_ORIGIN_X - spanH
  const leftWallTopY = wallTopY + spanH * 0.5
  return {
    leftSpan: spanH,
    rightSpan: spanW,
    wallHeight,
    // 左半贴图 [0..spanH]×[0..wallHeight] → 左墙
    leftWallMatrix: `matrix(1 -0.5 0 1 ${leftWallTopX} ${leftWallTopY})`,
    // 右半贴图 [spanH..spanH+spanW]×[0..wallHeight] → 右墙（拐角处无缝拼接）
    rightWallMatrix: `matrix(1 0.5 0 1 ${ISO_ORIGIN_X - spanH} ${wallTopY - spanH * 0.5})`,
    // 1:1 俯视地板贴图 [0..spanW]×[0..spanH] → 地板菱形
    floorMatrix: `matrix(1 0.5 -1 0.5 ${ISO_ORIGIN_X} ${ISO_ORIGIN_Y})`,
  }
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
  windowEffect: 'stars' | 'sunbeams' | 'snow' | 'cuphead'
  moteColor: string
  ambientTint: string
  wallHeight?: number
  wallTextureUrl?: string
  floorTextureUrl?: string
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
    wallHeight: 290,
    wallTextureUrl: wallLibraryTex,
    floorTextureUrl: floorLibraryTex,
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
    wallHeight: 272,
    wallTextureUrl: wallWarmStudyTex,
    floorTextureUrl: floorWarmStudyTex,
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
    wallHeight: 290,
    wallTextureUrl: wallSnowCabinTex,
    floorTextureUrl: floorSnowCabinTex,
  },
  cuphead_parlor: {
    id: 'cuphead_parlor',
    label: '茶杯绘本屋',
    desc: '二次元 × 1930s 茶杯头复古手绘水彩与爵士画室',
    swatch: ['#f5e4bd', '#4f8f82', '#d45247'],
    isLightBackdrop: true,
    backdropTop: '#f4e4c4',
    backdropBottom: '#dbc092',
    backdropGlow: 'rgba(245, 194, 96, 0.34)',
    wallLeftTop: '#fbf0d5',
    wallLeft: '#efdcb2',
    wallRightTop: '#f3e2bc',
    wallRight: '#e3cb98',
    wallTrim: '#4c3222',
    wallTrimLight: '#d99a44',
    wainscotFill: '#558e82',
    floorA: '#f2dfb8',
    floorB: '#d18456',
    floorStroke: 'rgba(72, 44, 26, 0.44)',
    slabLeft: '#5a3a26',
    slabRight: '#3e2618',
    slabAccent: '#f2c15a',
    rugMain: '#cc4b43',
    rugInner: '#a83630',
    rugBorder: '#f7d688',
    curtainColor: '#cf4840',
    curtainShadow: '#73241f',
    windowSkyTop: '#6ec4dc',
    windowSkyBottom: '#fce4a6',
    windowBeamColor: '#ffe08a',
    windowBeamOpacity: 0.28,
    windowEffect: 'cuphead',
    moteColor: '#fff2b2',
    ambientTint: 'rgba(244, 198, 106, 0.14)',
    wallHeight: 282,
    wallTextureUrl: wallCupheadTex,
    floorTextureUrl: floorCupheadTex,
  },
}

export function resolvePalaceTheme(raw: string | undefined): PalaceThemePalette {
  if (raw === 'cyber_lab') return PALACE_THEMES.cuphead_parlor
  if (raw && raw in PALACE_THEMES) {
    return PALACE_THEMES[raw as PalaceRoomTheme]
  }
  return PALACE_THEMES.library
}
