import galaxyBgImg from '../assets/brain/starmap/galaxy-bg.webp'
import planetAmethystImg from '../assets/brain/starmap/planet-amethyst.webp'
import planetCoralImg from '../assets/brain/starmap/planet-coral.webp'
import planetEmeraldImg from '../assets/brain/starmap/planet-emerald.webp'
import planetIceImg from '../assets/brain/starmap/planet-ice.webp'
import planetSakuraImg from '../assets/brain/starmap/planet-sakura.webp'
import planetSaturnImg from '../assets/brain/starmap/planet-saturn.webp'
import sunCoreImg from '../assets/brain/starmap/sun-core.webp'
import type { StarMapPlanetId } from '../utils/brainHelpers'

export interface StarMapPlanetAsset {
  id: StarMapPlanetId
  name: string
  subtitle: string
  image: string
  accent: string
  /** 贴纸外围光环/进度弧半径系数（相对 spriteSize） */
  ringScale: number
  /** 下方铭牌距星体中心的偏移系数（宽星环行星略收紧，避免视觉悬空） */
  labelOffsetRatio: number
}

export const GALAXY_BG_URL = galaxyBgImg

export const STARMAP_PLANETS: Record<StarMapPlanetId, StarMapPlanetAsset> = {
  'sun-core': {
    id: 'sun-core',
    name: '鎏金星盘',
    subtitle: '核心主星域',
    image: sunCoreImg,
    accent: '#f5cb75',
    ringScale: 0.49,
    labelOffsetRatio: 0.47,
  },
  'planet-saturn': {
    id: 'planet-saturn',
    name: '琥珀土星',
    subtitle: '星环知识域',
    image: planetSaturnImg,
    accent: '#ecc07c',
    ringScale: 0.49,
    labelOffsetRatio: 0.37,
  },
  'planet-emerald': {
    id: 'planet-emerald',
    name: '翡翠海星',
    subtitle: '星海知识域',
    image: planetEmeraldImg,
    accent: '#63ccb9',
    ringScale: 0.47,
    labelOffsetRatio: 0.46,
  },
  'planet-amethyst': {
    id: 'planet-amethyst',
    name: '暮紫晶星',
    subtitle: '晶簇知识域',
    image: planetAmethystImg,
    accent: '#ba9bf2',
    ringScale: 0.49,
    labelOffsetRatio: 0.39,
  },
  'planet-ice': {
    id: 'planet-ice',
    name: '冰蓝星霜',
    subtitle: '霜辉知识域',
    image: planetIceImg,
    accent: '#82cdfa',
    ringScale: 0.49,
    labelOffsetRatio: 0.43,
  },
  'planet-coral': {
    id: 'planet-coral',
    name: '珊瑚赤星',
    subtitle: '暖陶知识域',
    image: planetCoralImg,
    accent: '#ec926e',
    ringScale: 0.49,
    labelOffsetRatio: 0.38,
  },
  'planet-sakura': {
    id: 'planet-sakura',
    name: '樱雾月星',
    subtitle: '月辉知识域',
    image: planetSakuraImg,
    accent: '#f2a7c5',
    ringScale: 0.49,
    labelOffsetRatio: 0.43,
  },
}

export function resolveStarMapPlanet(id?: StarMapPlanetId): StarMapPlanetAsset {
  if (id && id in STARMAP_PLANETS) {
    return STARMAP_PLANETS[id]
  }
  return STARMAP_PLANETS['planet-saturn']
}
