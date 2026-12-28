/**
 * 解析 GIF87a / GIF89a 二进制帧头，返回单轮完整循环的精确毫秒时长。
 * 遵循浏览器标准：帧延迟 <= 1cs (10ms) 时按 100ms 计算；非 GIF 或无有效帧返回 null。
 */
export function parseGifDurationMs(buf: Uint8Array): number | null {
  if (buf.length < 13) return null
  // 'GIF' signature
  if (buf[0] !== 0x47 || buf[1] !== 0x49 || buf[2] !== 0x46) return null

  let pos = 13
  const packedGct = buf[10]
  if ((packedGct & 0x80) !== 0) {
    const gctSize = 3 * (1 << ((packedGct & 0x07) + 1))
    pos += gctSize
  }

  let frames = 0
  let totalMs = 0
  let pendingDelayMs = 100

  while (pos < buf.length) {
    const blockId = buf[pos++]
    if (blockId === 0x3b) {
      // GIF Trailer
      break
    }

    if (blockId === 0x21) {
      // Extension Introducer
      if (pos >= buf.length) break
      const label = buf[pos++]
      if (label === 0xf9 && pos + 5 <= buf.length) {
        // Graphic Control Extension
        const blockSize = buf[pos++]
        if (blockSize >= 4 && pos + blockSize <= buf.length) {
          const delayCs = buf[pos + 1] | (buf[pos + 2] << 8)
          pendingDelayMs = delayCs <= 1 ? 100 : delayCs * 10
        }
        pos += blockSize
        // Skip any remaining sub-blocks until 0x00 terminator
        while (pos < buf.length && buf[pos] !== 0) {
          pos += buf[pos] + 1
        }
        if (pos < buf.length) pos++
      } else {
        // Other extension: skip sub-blocks
        while (pos < buf.length && buf[pos] !== 0) {
          pos += buf[pos] + 1
        }
        if (pos < buf.length) pos++
      }
    } else if (blockId === 0x2c) {
      // Image Descriptor
      if (pos + 9 > buf.length) break
      frames++
      totalMs += pendingDelayMs
      pendingDelayMs = 100

      const packedLct = buf[pos + 8]
      pos += 9
      if ((packedLct & 0x80) !== 0) {
        const lctSize = 3 * (1 << ((packedLct & 0x07) + 1))
        pos += lctSize
      }
      if (pos >= buf.length) break
      pos++ // LZW minimum code size
      while (pos < buf.length && buf[pos] !== 0) {
        pos += buf[pos] + 1
      }
      if (pos < buf.length) pos++
    } else {
      break
    }
  }

  if (frames === 0 || totalMs <= 0) return null
  return Math.max(200, Math.min(30_000, totalMs))
}
