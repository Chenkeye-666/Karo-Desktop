import { describe, expect, it } from 'vitest'
import {
  applySkinPackToItem,
  buildNewItemSkinId,
  defaultSkinPackForRoom,
  getBaseRewardSkin,
  getFurnitureSkinPack,
  isFloorLamp,
  isLampLit,
  toggleLampSkinId,
} from '../constants/palaceSkins'

describe('palaceSkins helpers', () => {
  it('resolves classic vs cuphead skin packs across normal items, lamps, and rewards', () => {
    expect(getFurnitureSkinPack('')).toBe('classic')
    expect(getFurnitureSkinPack('lit')).toBe('classic')
    expect(getFurnitureSkinPack('off')).toBe('classic')
    expect(getFurnitureSkinPack('reward_orrery')).toBe('classic')

    expect(getFurnitureSkinPack('cuphead')).toBe('cuphead')
    expect(getFurnitureSkinPack('cuphead:lit')).toBe('cuphead')
    expect(getFurnitureSkinPack('cuphead:off')).toBe('cuphead')
    expect(getFurnitureSkinPack('reward_orrery:cuphead')).toBe('cuphead')

    expect(getBaseRewardSkin('reward_orrery')).toBe('reward_orrery')
    expect(getBaseRewardSkin('reward_orrery:cuphead')).toBe('reward_orrery')
    expect(getBaseRewardSkin('cuphead')).toBeNull()
  })

  it('preserves lamp lit/off state when switching skin pack and preserves skin pack when toggling light', () => {
    expect(isFloorLamp({ item_type: 'lamp', skin_id: 'cuphead:lit' })).toBe(true)
    expect(isFloorLamp({ item_type: 'lamp', skin_id: 'reward_orrery:cuphead' })).toBe(false)

    expect(isLampLit({ item_type: 'lamp', skin_id: 'cuphead:lit' })).toBe(true)
    expect(isLampLit({ item_type: 'lamp', skin_id: 'cuphead:off' })).toBe(false)

    expect(toggleLampSkinId('cuphead:lit')).toBe('cuphead:off')
    expect(toggleLampSkinId('cuphead:off')).toBe('cuphead:lit')
    expect(toggleLampSkinId('lit')).toBe('off')
    expect(toggleLampSkinId('off')).toBe('lit')

    expect(applySkinPackToItem({ item_type: 'lamp', skin_id: 'off' }, 'cuphead')).toBe('cuphead:off')
    expect(applySkinPackToItem({ item_type: 'lamp', skin_id: 'cuphead:off' }, 'classic')).toBe('off')
    expect(applySkinPackToItem({ item_type: 'lamp', skin_id: 'reward_orrery' }, 'cuphead')).toBe(
      'reward_orrery:cuphead'
    )
    expect(applySkinPackToItem({ item_type: 'lamp', skin_id: 'reward_orrery:cuphead' }, 'classic')).toBe(
      'reward_orrery'
    )
  })

  it('builds initial skin ids and defaults cuphead_parlor room to cuphead skin pack', () => {
    expect(defaultSkinPackForRoom('cuphead_parlor')).toBe('cuphead')
    expect(defaultSkinPackForRoom('library')).toBe('classic')
    expect(buildNewItemSkinId('bookshelf', 'cuphead')).toBe('cuphead')
    expect(buildNewItemSkinId('bookshelf', 'classic')).toBeUndefined()
    expect(buildNewItemSkinId('lamp', 'cuphead')).toBe('cuphead:lit')
    expect(buildNewItemSkinId('lamp', 'cuphead', 'reward_orrery')).toBe('reward_orrery:cuphead')
  })
})
