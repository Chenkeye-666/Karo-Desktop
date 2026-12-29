import type { PalaceItem, PalaceItemType, PalaceRoomTheme } from '../types/api'

export type PalaceSkinPackId = 'classic' | 'cuphead' | 'clay'

export interface PalaceSkinPackMeta {
  id: PalaceSkinPackId
  label: string
  shortLabel: string
  desc: string
}

export const PALACE_SKIN_PACKS: readonly PalaceSkinPackMeta[] = [
  {
    id: 'classic',
    label: '典雅原木',
    shortLabel: '原木',
    desc: '经典胡桃木与黄铜暖调手绘',
  },
  {
    id: 'cuphead',
    label: '茶杯绘本',
    shortLabel: '茶杯',
    desc: '1930s 鼠尾草绿镶边与星月手绘套',
  },
  {
    id: 'clay',
    label: '手作黏土',
    shortLabel: '黏土',
    desc: '微缩手作黏土与羊毛毡立体质感',
  },
]

const REWARD_BASES = new Set([
  'reward_seal',
  'reward_orrery',
  'reward_gramophone',
  'reward_trophy',
])

const NON_CLASSIC_PACKS: readonly Exclude<PalaceSkinPackId, 'classic'>[] = ['cuphead', 'clay']

/** 提取成就摆件的基础皮肤标识（兼容 reward_orrery / reward_orrery:cuphead / reward_orrery:clay） */
export function getBaseRewardSkin(skinId?: string | null): string | null {
  if (!skinId) return null
  const base = skinId.split(':', 1)[0]
  return REWARD_BASES.has(base) ? base : null
}

/** 判断某件家具/摆件当前使用的是哪一套外观皮肤 */
export function getFurnitureSkinPack(skinId?: string | null): PalaceSkinPackId {
  if (!skinId) return 'classic'
  for (const pack of NON_CLASSIC_PACKS) {
    if (skinId === pack || skinId.startsWith(`${pack}:`) || skinId.endsWith(`:${pack}`)) {
      return pack
    }
  }
  return 'classic'
}

/** 依次轮换下一套外观皮肤（供沉浸模式快捷按钮使用） */
export function nextSkinPack(current: PalaceSkinPackId): PalaceSkinPackId {
  const idx = PALACE_SKIN_PACKS.findIndex((p) => p.id === current)
  const nextIdx = (idx + 1) % PALACE_SKIN_PACKS.length
  return PALACE_SKIN_PACKS[nextIdx].id
}

/** 判断普通落地灯当前是否处于点亮状态（兼容 classic / cuphead / clay 全部皮肤） */
export function isFloorLamp(item?: Pick<PalaceItem, 'item_type' | 'skin_id'> | null): boolean {
  return Boolean(item && item.item_type === 'lamp' && !getBaseRewardSkin(item.skin_id))
}

export function isLampLit(item?: Pick<PalaceItem, 'item_type' | 'skin_id'> | null): boolean {
  if (!isFloorLamp(item)) return false
  const skin = item?.skin_id || ''
  return skin !== 'off' && !skin.endsWith(':off')
}

/** 切换落地灯的开/关状态，同时完整保留其皮肤套系 */
export function toggleLampSkinId(skinId?: string | null): string {
  const pack = getFurnitureSkinPack(skinId)
  const currentlyOff = skinId === 'off' || Boolean(skinId && skinId.endsWith(':off'))
  if (pack !== 'classic') {
    return currentlyOff ? `${pack}:lit` : `${pack}:off`
  }
  return currentlyOff ? 'lit' : 'off'
}

/** 将指定皮肤套系应用到既有家具/摆件上（保留成就身份与落地灯开关状态） */
export function applySkinPackToItem(
  item: Pick<PalaceItem, 'item_type' | 'skin_id'>,
  pack: PalaceSkinPackId
): string {
  const baseReward = getBaseRewardSkin(item.skin_id)
  if (baseReward) {
    return pack === 'classic' ? baseReward : `${baseReward}:${pack}`
  }
  if (item.item_type === 'lamp') {
    const lit = isLampLit(item)
    if (pack !== 'classic') {
      return lit ? `${pack}:lit` : `${pack}:off`
    }
    return lit ? 'lit' : 'off'
  }
  return pack === 'classic' ? '' : pack
}

/** 为新摆放的家具/摆件构造初始 skin_id */
export function buildNewItemSkinId(
  itemType: PalaceItemType,
  pack: PalaceSkinPackId,
  rewardSkinId?: string | null
): string | undefined {
  const baseReward = getBaseRewardSkin(rewardSkinId)
  if (baseReward) {
    return pack === 'classic' ? baseReward : `${baseReward}:${pack}`
  }
  if (itemType === 'lamp') {
    return pack === 'classic' ? 'lit' : `${pack}:lit`
  }
  return pack === 'classic' ? undefined : pack
}

/** 根据房间主题给出默认推荐皮肤套系 */
export function defaultSkinPackForRoom(theme: PalaceRoomTheme): PalaceSkinPackId {
  return theme === 'cuphead_parlor' ? 'cuphead' : 'classic'
}
