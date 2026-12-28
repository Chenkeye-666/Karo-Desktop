import { describe, expect, it } from 'vitest'
import { parseGifDurationMs } from '../../electron/gifDuration'

/** 构造极简合法 GIF89a 二进制字节流（含指定各帧 centisecond 延迟） */
function buildSyntheticGif(delaysCs: number[]): Uint8Array {
  const bytes: number[] = [
    // Header: GIF89a
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
    // Logical Screen Descriptor: 1x1, no GCT
    0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
  ]
  for (const cs of delaysCs) {
    // Graphic Control Extension (0x21 0xF9, size 4)
    bytes.push(0x21, 0xf9, 0x04, 0x00, cs & 0xff, (cs >> 8) & 0xff, 0x00, 0x00)
    // Image Descriptor (0x2C, 1x1, no LCT)
    bytes.push(0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00)
    // LZW min code size + 1 tiny data sub-block + terminator
    bytes.push(0x02, 0x01, 0x00, 0x00)
  }
  // Trailer
  bytes.push(0x3b)
  return new Uint8Array(bytes)
}

describe('parseGifDurationMs', () => {
  it('sums multi-frame delays accurately (30 frames @ 10cs = 3000ms)', () => {
    const gif = buildSyntheticGif(Array.from({ length: 30 }, () => 10))
    expect(parseGifDurationMs(gif)).toBe(3000)
  })

  it('applies browser clamping for 0cs/1cs delays (treated as 100ms each)', () => {
    const gif = buildSyntheticGif([0, 1, 25])
    expect(parseGifDurationMs(gif)).toBe(100 + 100 + 250)
  })

  it('returns null for non-GIF or empty buffers', () => {
    expect(parseGifDurationMs(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
    expect(parseGifDurationMs(new Uint8Array([]))).toBeNull()
  })
})
