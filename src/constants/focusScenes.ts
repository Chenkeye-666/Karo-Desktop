import focusSanctuaryImg from '../assets/focus-sanctuary.jpg'
import focusParisianRoseImg from '../assets/focus-parisian-rose.webp'

export type AmbientParticlePreset = 'none' | 'snow' | 'sakura' | 'rain' | 'sunmotes' | 'stars' | 'dawnsilk'

export interface BuiltinScene {
  id: string
  name: string
  subtitle: string
  kind: 'image'
  url: string
  particles: AmbientParticlePreset
  defaultAmbientId: string
}

export interface AmbientSoundDef {
  id: string
  name: string
  desc: string
  url: string | null
}

export interface BuiltinMusicTrack {
  id: string
  name: string
  tag: string
  url: string
}

export function getBuiltinMediaUrl(relPath: string): string {
  if (typeof window !== 'undefined' && window.karoDesktop) {
    return `karo-media://builtin/${relPath}`
  }
  return `/builtin-media/${relPath}`
}

export const BUILTIN_SCENES: BuiltinScene[] = [
  {
    id: 'sanctuary',
    name: '星夜观星窗',
    subtitle: '黄铜台灯与拱形星窗',
    kind: 'image',
    url: focusSanctuaryImg,
    particles: 'stars',
    defaultAmbientId: 'night',
  },
  {
    id: 'paris-dawn-silk',
    name: '巴黎晨雾 · 极光丝绸',
    subtitle: '日蚀晨光与流动玫瑰丝带',
    kind: 'image',
    url: focusParisianRoseImg,
    particles: 'dawnsilk',
    defaultAmbientId: 'rain',
  },
  {
    id: 'study-snow',
    name: '雪山书房',
    subtitle: '雪岭湖畔原木书桌',
    kind: 'image',
    url: getBuiltinMediaUrl('wallpapers/study-snow.jpg'),
    particles: 'snow',
    defaultAmbientId: 'forest',
  },
  {
    id: 'study-rain',
    name: '雨山暖灯',
    subtitle: '雨雾青山与窗前暖光',
    kind: 'image',
    url: getBuiltinMediaUrl('wallpapers/study-rain.jpg'),
    particles: 'rain',
    defaultAmbientId: 'rain',
  },
  {
    id: 'study-sakura',
    name: '京都樱庭',
    subtitle: '春日落樱庭院窗台',
    kind: 'image',
    url: getBuiltinMediaUrl('wallpapers/study-sakura.jpg'),
    particles: 'sakura',
    defaultAmbientId: 'stream',
  },
  {
    id: 'study-forest',
    name: '晨雾林屋',
    subtitle: '森林木屋与林间光影',
    kind: 'image',
    url: getBuiltinMediaUrl('wallpapers/study-forest.jpg'),
    particles: 'sunmotes',
    defaultAmbientId: 'forest',
  },
  {
    id: 'study-anime-summer',
    name: '晴夏海窗',
    subtitle: '清爽夏日海风书房',
    kind: 'image',
    url: getBuiltinMediaUrl('wallpapers/study-anime-summer.jpg'),
    particles: 'sunmotes',
    defaultAmbientId: 'ocean',
  },
  {
    id: 'study-anime-night',
    name: '星夜阁楼',
    subtitle: '静谧阁楼星夜书桌',
    kind: 'image',
    url: getBuiltinMediaUrl('wallpapers/study-anime-night.jpg'),
    particles: 'stars',
    defaultAmbientId: 'night',
  },
]

export const AMBIENT_SOUNDS: AmbientSoundDef[] = [
  { id: 'none', name: '静音', desc: '关闭环境白噪音', url: null },
  { id: 'rain', name: '窗外细雨', desc: '舒缓雨声循环', url: getBuiltinMediaUrl('sounds/rain.mp3') },
  { id: 'ocean', name: '海浪拍岸', desc: '轻柔海风与潮汐', url: getBuiltinMediaUrl('sounds/ocean.mp3') },
  { id: 'stream', name: '山涧清泉', desc: '清澈溪水流动', url: getBuiltinMediaUrl('sounds/stream.mp3') },
  { id: 'forest', name: '林间微风', desc: '松林沙沙轻风', url: getBuiltinMediaUrl('sounds/forest.mp3') },
  { id: 'campfire', name: '篝火噼啪', desc: '温暖壁炉木炭声', url: getBuiltinMediaUrl('sounds/campfire.mp3') },
  { id: 'night', name: '夏夜虫鸣', desc: '静谧深夜草虫', url: getBuiltinMediaUrl('sounds/night.mp3') },
]

export const BUILTIN_MUSIC: BuiltinMusicTrack[] = [
  { id: 'serene-view', name: '宁静远景 · 清透低拍', tag: 'Lo-Fi', url: getBuiltinMediaUrl('music/serene-view.mp3') },
  { id: 'possible-dreams', name: '微光之梦 · 轻柔古典', tag: '纯钢琴', url: getBuiltinMediaUrl('music/possible-dreams.mp3') },
  { id: 'forest-mist', name: '林雾低语 · 森林空灵', tag: '空灵冥想', url: getBuiltinMediaUrl('music/forest-mist.mp3') },
  { id: 'valley-sunset', name: '山谷落日 · 暮色铺底', tag: '氛围纯音', url: getBuiltinMediaUrl('music/valley-sunset.mp3') },
  { id: 'beautiful-dream', name: '暖梦轻爵 · 钢琴三重奏', tag: '咖啡馆爵士', url: getBuiltinMediaUrl('music/beautiful-dream.mp3') },
  { id: 'moonlight-lounge', name: '月下漫想 · 深夜小调', tag: '深夜小调', url: getBuiltinMediaUrl('music/moonlight-lounge.mp3') },
  { id: 'chillax', name: '松弛时刻 · 新世纪疗愈', tag: '新世纪', url: getBuiltinMediaUrl('music/chillax.mp3') },
]
