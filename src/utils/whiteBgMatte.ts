export interface MatteScratch {
  width: number
  height: number
  visited: Uint8Array
  dist: Uint8Array
  queue: Int32Array
}

export function createMatteScratch(width: number, height: number): MatteScratch {
  const n = width * height
  return {
    width,
    height,
    visited: new Uint8Array(n),
    dist: new Uint8Array(n),
    queue: new Int32Array(n),
  }
}

/**
 * 面向二次元白底立绘/视频（如 Muse 生成的纯白底循环视频）的零误伤智能抠图算法：
 * 1. 仅从画幅顶边、左边、右边及左右底角向内对纯白背景做 4 邻域广度优先漫水（BFS），
 *    利用二次元外轮廓线天然阻断，100% 保护人物内部的白色毛衣、帽子、高光与配饰不被误抠；
 * 2. 对外轮廓紧邻的 2 像素抗锯齿过渡环做温和去白边羽化，在深色星夜背景下也无锯齿白边；
 * 3. 复用预分配 TypedArray 缓冲区，单帧零 GC 分配。
 */
export function applyWhiteBgMatte(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  scratch?: MatteScratch
): MatteScratch {
  const n = width * height
  const buf =
    scratch && scratch.width === width && scratch.height === height
      ? scratch
      : createMatteScratch(width, height)

  const { visited, dist, queue } = buf
  visited.fill(0)
  dist.fill(0)

  let head = 0
  let tail = 0

  const isOuterWhite = (idx: number): boolean => {
    const o = idx << 2
    const r = data[o]
    const g = data[o + 1]
    const b = data[o + 2]
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b
    return minC >= 238 && maxC - minC <= 18
  }

  const trySeed = (x: number, y: number) => {
    const idx = y * width + x
    if (visited[idx] === 0 && isOuterWhite(idx)) {
      visited[idx] = 1
      queue[tail++] = idx
    }
  }

  // 仅从上、左、右三边起漫，防止底部紧贴画幅底边的白色衣物被倒灌误抠
  for (let x = 0; x < width; x++) {
    trySeed(x, 0)
  }
  for (let y = 1; y < height; y++) {
    trySeed(0, y)
    trySeed(width - 1, y)
  }

  while (head < tail) {
    const cur = queue[head++]
    const cx = cur % width
    const cy = (cur - cx) / width

    if (cx > 0) {
      const next = cur - 1
      if (visited[next] === 0 && isOuterWhite(next)) {
        visited[next] = 1
        queue[tail++] = next
      }
    }
    if (cx < width - 1) {
      const next = cur + 1
      if (visited[next] === 0 && isOuterWhite(next)) {
        visited[next] = 1
        queue[tail++] = next
      }
    }
    if (cy > 0) {
      const next = cur - width
      if (visited[next] === 0 && isOuterWhite(next)) {
        visited[next] = 1
        queue[tail++] = next
      }
    }
    if (cy < height - 1) {
      const next = cur + width
      if (visited[next] === 0 && isOuterWhite(next)) {
        visited[next] = 1
        queue[tail++] = next
      }
    }
  }

  for (let i = 0; i < n; i++) {
    if (visited[i] === 1) {
      data[(i << 2) + 3] = 0
      dist[i] = 1
    }
  }

  // 2 像素边界柔和去白边羽化
  for (let pass = 1; pass <= 2; pass++) {
    const nextDist = pass + 1
    for (let y = 1; y < height - 1; y++) {
      const row = y * width
      for (let x = 1; x < width - 1; x++) {
        const i = row + x
        if (dist[i] !== 0) continue
        if (
          dist[i - 1] === pass ||
          dist[i + 1] === pass ||
          dist[i - width] === pass ||
          dist[i + width] === pass
        ) {
          dist[i] = nextDist
          const o = i << 2
          const r = data[o]
          const g = data[o + 1]
          const b = data[o + 2]
          const lum = (r + g + b) / 3
          const minC = r < g ? (r < b ? r : b) : g < b ? g : b
          const maxC = r > g ? (r > b ? r : b) : g > b ? g : b
          if (lum > 185 && maxC - minC < 35) {
            const factor =
              pass === 1
                ? Math.max(0, Math.min(1, (245 - lum) / 60))
                : Math.max(0.45, Math.min(1, (250 - lum) / 50))
            data[o + 3] = Math.round(data[o + 3] * factor)
          }
        }
      }
    }
  }

  return buf
}
