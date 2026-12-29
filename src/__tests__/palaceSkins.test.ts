import { describe, expect, it } from 'vitest'
import {
  applySkinPackToItem,
  buildNewItemSkinId,
  defaultSkinPackForRoom,
  getBaseRewardSkin,
  getFurnitureSkinPack,
  isFloorLamp,
  isLampLit,
  nextSkinPack,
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

  it('supports the 3rd clay miniature skin pack across furniture, lamps, rewards, and cycling', () => {
    expect(getFurnitureSkinPack('clay')).toBe('clay')
    expect(getFurnitureSkinPack('clay:lit')).toBe('clay')
    expect(getFurnitureSkinPack('clay:off')).toBe('clay')
    expect(getFurnitureSkinPack('reward_seal:clay')).toBe('clay')
    expect(getBaseRewardSkin('reward_seal:clay')).toBe('reward_seal')

    expect(isFloorLamp({ item_type: 'lamp', skin_id: 'clay:lit' })).toBe(true)
    expect(isLampLit({ item_type: 'lamp', skin_id: 'clay:lit' })).toBe(true)
    expect(isLampLit({ item_type: 'lamp', skin_id: 'clay:off' })).toBe(false)
    expect(toggleLampSkinId('clay:lit')).toBe('clay:off')
    expect(toggleLampSkinId('clay:off')).toBe('clay:lit')

    expect(applySkinPackToItem({ item_type: 'lamp', skin_id: 'off' }, 'clay')).toBe('clay:off')
    expect(applySkinPackToItem({ item_type: 'bookshelf', skin_id: 'cuphead' }, 'clay')).toBe('clay')
    expect(applySkinPackToItem({ item_type: 'lamp', skin_id: 'reward_gramophone:cuphead' }, 'clay')).toBe(
      'reward_gramophone:clay'
    )
    expect(buildNewItemSkinId('bookshelf', 'clay')).toBe('clay')
    expect(buildNewItemSkinId('lamp', 'clay')).toBe('clay:lit')
    expect(buildNewItemSkinId('lamp', 'clay', 'reward_trophy')).toBe('reward_trophy:clay')

    expect(nextSkinPack('classic')).toBe('cuphead')
    expect(nextSkinPack('cuphead')).toBe('clay')
    expect(nextSkinPack('clay')).toBe('classic')
  })
})
