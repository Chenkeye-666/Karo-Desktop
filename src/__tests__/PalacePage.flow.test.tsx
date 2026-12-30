// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PalaceItem, PalaceRoom } from '../types/api'

const mockApi = vi.hoisted(() => ({
  getPalaceRoom: vi.fn(),
  getPalaceRewards: vi.fn(),
  listBrainNotes: vi.fn(),
  listBrainFiles: vi.fn(),
  listWrongs: vi.fn(),
  getTwinProfile: vi.fn(),
  createPalaceItem: vi.fn(),
  updatePalaceItem: vi.fn(),
  deletePalaceItem: vi.fn(),
  updatePalaceRoom: vi.fn(),
  linkPalaceItem: vi.fn(),
  addPalaceShelfBook: vi.fn(),
  removePalaceShelfBook: vi.fn(),
  reviewPalaceShelfBook: vi.fn(),
  reviewPalaceItem: vi.fn(),
}))

vi.mock('../api/client', () => ({
  api: mockApi,
}))

vi.mock('../components/PalaceIsoStage', () => ({
  PalaceIsoStage: ({
    items,
    onPlaceAtTile,
  }: {
    items: PalaceItem[]
    onPlaceAtTile: (gx: number, gy: number) => void
  }) => (
    <div data-testid="mock-iso-stage">
      <span data-testid="stage-item-count">{items.length}</span>
      {items.map((it) => (
        <span key={it.id} data-testid={`item-${it.id}`}>
          {it.name || it.item_type}:{it.skin_id}
        </span>
      ))}
      <button type="button" onClick={() => onPlaceAtTile(2, 3)}>
        放置到测试空位
      </button>
    </div>
  ),
}))

import { PalacePage } from '../pages/PalacePage'

const BASE_ROOM: PalaceRoom = {
  id: 1,
  theme: 'library',
  name: '星夜藏书室',
  is_active: true,
  grid_w: 10,
  grid_h: 10,
}

const EXISTING_SHELF: PalaceItem = {
  id: 11,
  room_id: 1,
  room_theme: 'library',
  item_type: 'bookshelf',
  skin_id: 'classic',
  grid_x: 0,
  grid_y: 2,
  z_index: 0,
  link_type: 'none',
  link_id: null,
  name: '高数书架',
  is_reward: false,
  review_count: 0,
  last_review_at: null,
  books: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  mockApi.getPalaceRoom.mockResolvedValue({
    room: BASE_ROOM,
    items: [EXISTING_SHELF],
    rooms: [
      {
        id: 1,
        theme: 'library',
        name: '星夜藏书室',
        is_active: true,
        unlocked: true,
        item_count: 1,
        book_count: 0,
        grid_w: 10,
        grid_h: 10,
      },
    ],
  })
  mockApi.getPalaceRewards.mockResolvedValue({ rewards: [], total_focus_hours: 10, streak: 5 })
  mockApi.listBrainNotes.mockResolvedValue({ items: [], total: 0, page: 1 })
  mockApi.listBrainFiles.mockResolvedValue({ items: [], total: 0, page: 1 })
  mockApi.listWrongs.mockResolvedValue({ items: [] })
  mockApi.getTwinProfile.mockResolvedValue({ avatar_id: 'a1', intimacy: 20 })
})

afterEach(() => {
  cleanup()
})

describe('PalacePage core furniture placement & skin switching flow', () => {
  it('places a named handmade-clay desk onto the grid and applies whole-room skin switch', async () => {
    const onToast = vi.fn()
    const createdDesk: PalaceItem = {
      ...EXISTING_SHELF,
      id: 12,
      item_type: 'desk',
      skin_id: 'clay',
      grid_x: 2,
      grid_y: 3,
      name: '黏土复习桌',
    }
    mockApi.createPalaceItem.mockResolvedValue(createdDesk)
    mockApi.updatePalaceItem.mockResolvedValue({ ...EXISTING_SHELF, skin_id: 'clay' })

    render(<PalacePage onToast={onToast} isActive />)

    // 等待初始房间和既有书架加载
    await waitFor(() => {
      expect(screen.getByTestId('stage-item-count').textContent).toBe('1')
    })

    // 切换家具类型到「书桌」，切换皮肤到「手作黏土」，并填写名称
    fireEvent.click(screen.getByRole('button', { name: /书桌/ }))
    fireEvent.click(screen.getByRole('button', { name: /手作黏土/ }))
    fireEvent.change(screen.getByPlaceholderText('摆放前命名（选填）'), {
      target: { value: '黏土复习桌' },
    })

    // 点击地板空位摆放
    fireEvent.click(screen.getByRole('button', { name: '放置到测试空位' }))

    await waitFor(() => {
      expect(mockApi.createPalaceItem).toHaveBeenCalledWith(
        expect.objectContaining({
          item_type: 'desk',
          grid_x: 2,
          grid_y: 3,
          name: '黏土复习桌',
          skin_id: 'clay',
          room_theme: 'library',
        })
      )
    })

    await waitFor(() => {
      expect(screen.getByTestId('stage-item-count').textContent).toBe('2')
      expect(screen.getByTestId('item-12').textContent).toBe('黏土复习桌:clay')
    })

    // 一键「全房换肤」把房间内仍为 classic 的书架切到 clay
    const applyAllBtn = await screen.findByRole('button', { name: '全房换肤' })
    fireEvent.click(applyAllBtn)

    await waitFor(() => {
      expect(mockApi.updatePalaceItem).toHaveBeenCalledWith(11, { skin_id: 'clay' })
    })
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining('手作黏土'), 'success')
  })
})
