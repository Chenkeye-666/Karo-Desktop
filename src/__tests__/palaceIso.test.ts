import { describe, expect, it } from 'vitest'
import type { PalaceItem } from '../types/api'
import {
  detectWallPlacement,
  isoSurfaceTextureMatrices,
  isoToScreen,
  resolvePalaceTheme,
  screenToIso,
  screenToIsoClamped,
  sortPalaceItemsByDepth,
} from '../utils/palaceIso'

describe('palaceIso 2.5D projection, depth sorting, and wall detection', () => {
  it('round-trips every tile in a 10x10 isometric room cleanly', () => {
    for (let gx = 0; gx < 10; gx++) {
      for (let gy = 0; gy < 10; gy++) {
        const pt = isoToScreen(gx, gy)
        expect(screenToIso(pt.x, pt.y, 10, 10)).toEqual({ gx, gy })
      }
    }
    expect(screenToIso(0, 0, 10, 10)).toBeNull()
  })

  it('sorts furniture strictly back-to-front by isometric depth (gx + gy)', () => {
    const make = (id: number, grid_x: number, grid_y: number): PalaceItem => ({
      id,
      room_id: 1,
      item_type: 'bookshelf',
      skin_id: '',
      grid_x,
      grid_y,
      z_index: 0,
      link_type: 'none',
      link_id: null,
      name: '',
      is_reward: false,
      review_count: 0,
      last_review_at: null,
    })

    const sorted = sortPalaceItemsByDepth([make(1, 5, 5), make(2, 0, 0), make(3, 2, 1), make(4, 0, 3)])
    expect(sorted.map((i) => i.id)).toEqual([2, 3, 4, 1])
  })

  it('detects left-wall, right-wall, and floor placements accurately', () => {
    expect(detectWallPlacement(3, 0)).toBe('right-wall')
    expect(detectWallPlacement(0, 0)).toBe('right-wall')
    expect(detectWallPlacement(0, 4)).toBe('left-wall')
    expect(detectWallPlacement(4, 4)).toBe('floor')
    expect(resolvePalaceTheme('unknown').id).toBe('library')
    expect(resolvePalaceTheme('snow_cabin').windowEffect).toBe('snow')
    expect(resolvePalaceTheme('cuphead_parlor').windowEffect).toBe('cuphead')
    expect(resolvePalaceTheme('cyber_lab').id).toBe('cuphead_parlor')
    const mats = isoSurfaceTextureMatrices(10, 10)
    expect(mats.leftWallMatrix).toContain('matrix(1 -0.5 0 1')
    expect(mats.rightWallMatrix).toContain('matrix(1 0.5 0 1')
    expect(mats.floorMatrix).toContain('matrix(1 0.5 -1 0.5')

    // 拖拽贴墙边界吸附：略微拖出后墙外（<= 1.6格）仍平滑吸附到贴墙格 (gx=0 / gy=0)
    const wallEdgePt = isoToScreen(3, 0)
    expect(screenToIsoClamped(wallEdgePt.x, wallEdgePt.y - 18, 10, 10)).toEqual({ gx: 2, gy: 0 })
    expect(screenToIsoClamped(0, 0, 10, 10)).toBeNull()
  })
})
