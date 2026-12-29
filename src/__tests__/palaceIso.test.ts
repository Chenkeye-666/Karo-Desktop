import { describe, expect, it } from 'vitest'
import type { PalaceItem } from '../types/api'
import {
  computeCameraViewBox,
  detectWallPlacement,
  isoSurfaceTextureMatrices,
  isoToScreen,
  resolveDragTile,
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

    // 拖拽贴墙边界吸附：无论拖到地板任意格还是拖上左右高墙，都准确落到目标格
    const wallEdgePt = isoToScreen(3, 0)
    expect(screenToIsoClamped(wallEdgePt.x, wallEdgePt.y - 18, 10, 10)).toEqual({ gx: 2, gy: 0 })
    expect(screenToIsoClamped(0, 0, 10, 10)).toBeNull()

    // resolveDragTile：拖到前排 (9,9)、拖上左墙高处、拖上右墙高处均精确命中
    const frontPt = isoToScreen(9, 9)
    expect(resolveDragTile(frontPt.x, frontPt.y, 10, 10, 290)).toEqual({ gx: 9, gy: 9 })
    const rightWallHighPt = isoToScreen(4, 0)
    expect(resolveDragTile(rightWallHighPt.x, rightWallHighPt.y - 120, 10, 10, 290)).toEqual({ gx: 4, gy: 0 })
    const leftWallHighPt = isoToScreen(0, 5)
    expect(resolveDragTile(leftWallHighPt.x, leftWallHighPt.y - 120, 10, 10, 290)).toEqual({ gx: 0, gy: 5 })

    // 镜头缩放与平移钳制
    const camReset = computeCameraViewBox(0, -122, 820, 690, 1.0, 200, -150)
    expect(camReset).toMatchObject({ x: 0, y: -122, w: 820, h: 690, zoom: 1, panX: 0, panY: 0 })
    const camZoomed = computeCameraViewBox(0, -122, 820, 690, 2.0, 9999, -9999)
    expect(camZoomed.w).toBeCloseTo(410, 3)
    expect(camZoomed.h).toBeCloseTo(345, 3)
    expect(camZoomed.panX).toBeLessThanOrEqual(261)
    expect(camZoomed.panY).toBeGreaterThanOrEqual(-229)
  })
})
