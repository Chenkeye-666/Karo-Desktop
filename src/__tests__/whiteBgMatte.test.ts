import { describe, expect, it } from 'vitest'
import { applyWhiteBgMatte } from '../utils/whiteBgMatte'

describe('whiteBgMatte (border flood-fill keying)', () => {
  it('removes outer pure-white background while keeping interior white clothing intact', () => {
    // 12x12 synthetic image:
    // - outer white background (255,255,255)
    // - dark anime outline box at x in [3..8], y in [3..11] (touching bottom edge!)
    // - interior white sweater at x in [4..7], y in [4..11]
    const w = 12
    const h = 12
    const data = new Uint8ClampedArray(w * h * 4)

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4
        const isOutline =
          (y === 3 && x >= 3 && x <= 8) ||
          (y >= 3 && (x === 3 || x === 8))
        if (isOutline) {
          data[o] = 60
          data[o + 1] = 45
          data[o + 2] = 55
          data[o + 3] = 255
        } else {
          data[o] = 255
          data[o + 1] = 255
          data[o + 2] = 255
          data[o + 3] = 255
        }
      }
    }

    applyWhiteBgMatte(data, w, h)

    // Exterior pure-white corners & side margins must become fully transparent
    expect(data[(0 * w + 0) * 4 + 3]).toBe(0)
    expect(data[(2 * w + 5) * 4 + 3]).toBe(0)
    expect(data[(8 * w + 1) * 4 + 3]).toBe(0)
    expect(data[(11 * w + 10) * 4 + 3]).toBe(0)

    // Dark outline must remain opaque
    expect(data[(3 * w + 5) * 4 + 3]).toBe(255)

    // Interior white sweater pixels (even touching bottom edge y=11!) must stay 100% opaque
    expect(data[(6 * w + 5) * 4 + 3]).toBe(255)
    expect(data[(11 * w + 5) * 4 + 3]).toBe(255)
    expect(data[(11 * w + 6) * 4 + 3]).toBe(255)
  })
})
