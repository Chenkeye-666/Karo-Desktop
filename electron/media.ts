import fs from 'node:fs'
import path from 'node:path'
import { dialog, ipcMain, net, protocol } from 'electron'
import { pathToFileURL } from 'node:url'

export interface CustomWallpaper {
  id: string
  name: string
  filename: string
  kind: 'video' | 'image'
  url: string
  sizeBytes: number
}

export interface CustomAudioTrack {
  id: string
  name: string
  filename: string
  url: string
  sizeBytes: number
}

const VIDEO_EXTS = new Set(['.mp4', '.webm'])
const IMAGE_EXTS = new Set(['.gif', '.png', '.jpg', '.jpeg', '.webp'])
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a'])

function sanitizeName(raw: string): string {
  const cleaned = raw.replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_').trim()
  return cleaned.slice(0, 80) || 'media'
}

function safeResolve(baseDir: string, filename: string): string {
  const clean = path.basename(filename)
  const resolved = path.resolve(baseDir, clean)
  if (!resolved.startsWith(path.resolve(baseDir) + path.sep)) {
    throw new Error('Invalid media path')
  }
  return resolved
}

function getWallpapersDir(userDataDir: string): string {
  const dir = path.join(userDataDir, 'wallpapers')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function getSoundsDir(userDataDir: string): string {
  const dir = path.join(userDataDir, 'sounds')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function getAvatarsDir(userDataDir: string): string {
  const dir = path.join(userDataDir, 'avatars')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function buildWallpaper(dir: string, filename: string): CustomWallpaper | null {
  const ext = path.extname(filename).toLowerCase()
  const isVideo = VIDEO_EXTS.has(ext)
  const isImage = IMAGE_EXTS.has(ext)
  if (!isVideo && !isImage) return null
  const full = path.join(dir, filename)
  if (!fs.existsSync(full)) return null
  const stat = fs.statSync(full)
  return {
    id: `custom:${filename}`,
    name: path.basename(filename, ext),
    filename,
    kind: isVideo ? 'video' : 'image',
    url: `karo-media://wallpapers/${encodeURIComponent(filename)}`,
    sizeBytes: stat.size,
  }
}

function buildSound(dir: string, filename: string): CustomAudioTrack | null {
  const ext = path.extname(filename).toLowerCase()
  if (!AUDIO_EXTS.has(ext)) return null
  const full = path.join(dir, filename)
  if (!fs.existsSync(full)) return null
  const stat = fs.statSync(full)
  return {
    id: `custom:${filename}`,
    name: path.basename(filename, ext),
    filename,
    url: `karo-media://sounds/${encodeURIComponent(filename)}`,
    sizeBytes: stat.size,
  }
}

function detectWallpaperEngineDir(): string | undefined {
  const candidates = [
    'C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960',
    'D:\\Steam\\steamapps\\workshop\\content\\431960',
    'E:\\Steam\\steamapps\\workshop\\content\\431960',
    'F:\\Steam\\steamapps\\workshop\\content\\431960',
    'D:\\SteamLibrary\\steamapps\\workshop\\content\\431960',
    'E:\\SteamLibrary\\steamapps\\workshop\\content\\431960',
    'F:\\SteamLibrary\\steamapps\\workshop\\content\\431960',
  ]
  return candidates.find((p) => fs.existsSync(p))
}

function copyWallpaper(userDataDir: string, srcPath: string) {
  const ext = path.extname(srcPath).toLowerCase()
  if (!VIDEO_EXTS.has(ext) && !IMAGE_EXTS.has(ext)) {
    return { error: '仅支持 mp4 / webm / gif / png / jpg / webp 格式' }
  }
  const dir = getWallpapersDir(userDataDir)
  const base = sanitizeName(path.basename(srcPath, ext))
  let targetName = `${base}${ext}`
  if (fs.existsSync(path.join(dir, targetName))) {
    targetName = `${base}-${Date.now().toString(36)}${ext}`
  }
  const dest = safeResolve(dir, targetName)
  fs.copyFileSync(srcPath, dest)
  const wallpaper = buildWallpaper(dir, targetName)
  return wallpaper ? { wallpaper } : { error: '导入壁纸失败' }
}

export function registerMediaProtocol(projectRoot: string, userDataDir: string): void {
  const builtinRoot = path.resolve(projectRoot, 'resources', 'media')

  protocol.handle('karo-media', async (request) => {
    try {
      const parsed = new URL(request.url)
      const bucket = parsed.hostname
      const rawPath = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))

      let fullPath: string
      if (bucket === 'builtin') {
        const parts = rawPath.split('/').filter(Boolean)
        if (parts.length !== 2 || !['wallpapers', 'sounds', 'music'].includes(parts[0])) {
          return new Response('Forbidden', { status: 403 })
        }
        fullPath = safeResolve(path.join(builtinRoot, parts[0]), parts[1])
      } else if (bucket === 'wallpapers' || bucket === 'sounds' || bucket === 'avatars') {
        const baseDir =
          bucket === 'wallpapers'
            ? getWallpapersDir(userDataDir)
            : bucket === 'sounds'
              ? getSoundsDir(userDataDir)
              : getAvatarsDir(userDataDir)
        fullPath = safeResolve(baseDir, rawPath)
      } else {
        return new Response('Forbidden', { status: 403 })
      }

      if (!fs.existsSync(fullPath)) {
        return new Response('Not Found', { status: 404 })
      }
      // net.fetch(file://...) 原生支持 HTTP Range 分段流式读取，确保 4K mp4 视频与音频无卡顿拖动循环
      return net.fetch(pathToFileURL(fullPath).toString(), { headers: request.headers })
    } catch {
      return new Response('Bad Request', { status: 400 })
    }
  })
}

export function registerMediaIpc(userDataDir: string): void {
  ipcMain.handle('karo:media-list-wallpapers', () => {
    const dir = getWallpapersDir(userDataDir)
    const items: CustomWallpaper[] = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue
      const item = buildWallpaper(dir, entry.name)
      if (item) items.push(item)
    }
    return items.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  })

  ipcMain.handle('karo:media-import-wallpaper', async () => {
    const res = await dialog.showOpenDialog({
      title: '导入自定义专注壁纸 / 动态视频',
      properties: ['openFile'],
      filters: [{ name: '壁纸与动态视频', extensions: ['mp4', 'webm', 'gif', 'png', 'jpg', 'jpeg', 'webp'] }],
    })
    if (res.canceled || !res.filePaths.length) return { canceled: true }
    return copyWallpaper(userDataDir, res.filePaths[0])
  })

  ipcMain.handle('karo:media-import-wallpaper-engine', async () => {
    const defaultPath = detectWallpaperEngineDir()
    const res = await dialog.showOpenDialog({
      title: '从 Wallpaper Engine 创意工坊选择动态视频 (.mp4 / .webm)',
      defaultPath,
      properties: ['openFile'],
      filters: [{ name: 'Wallpaper Engine 视频壁纸', extensions: ['mp4', 'webm'] }],
    })
    if (res.canceled || !res.filePaths.length) return { canceled: true }
    return copyWallpaper(userDataDir, res.filePaths[0])
  })

  ipcMain.handle('karo:media-remove-wallpaper', (_e, filename: string) => {
    const dir = getWallpapersDir(userDataDir)
    const target = safeResolve(dir, filename)
    if (fs.existsSync(target)) fs.unlinkSync(target)
    return true
  })

  ipcMain.handle('karo:media-list-sounds', () => {
    const dir = getSoundsDir(userDataDir)
    const items: CustomAudioTrack[] = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue
      const item = buildSound(dir, entry.name)
      if (item) items.push(item)
    }
    return items.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  })

  ipcMain.handle('karo:media-import-sounds', async () => {
    const res = await dialog.showOpenDialog({
      title: '导入本地专注纯音乐 / 轻音乐（可多选）',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '音频文件', extensions: ['mp3', 'wav', 'ogg', 'flac', 'm4a'] }],
    })
    if (res.canceled || !res.filePaths.length) return { canceled: true }

    const dir = getSoundsDir(userDataDir)
    const sounds: CustomAudioTrack[] = []
    for (const srcPath of res.filePaths) {
      const ext = path.extname(srcPath).toLowerCase()
      if (!AUDIO_EXTS.has(ext)) continue
      const base = sanitizeName(path.basename(srcPath, ext))
      let targetName = `${base}${ext}`
      if (fs.existsSync(path.join(dir, targetName))) {
        targetName = `${base}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}${ext}`
      }
      const dest = safeResolve(dir, targetName)
      fs.copyFileSync(srcPath, dest)
      const item = buildSound(dir, targetName)
      if (item) sounds.push(item)
    }
    if (!sounds.length) return { error: '仅支持 mp3 / wav / ogg / flac / m4a 格式' }
    return { sounds }
  })

  ipcMain.handle('karo:media-remove-sound', (_e, filename: string) => {
    const dir = getSoundsDir(userDataDir)
    const target = safeResolve(dir, filename)
    if (fs.existsSync(target)) fs.unlinkSync(target)
    return true
  })

  ipcMain.handle('karo:media-import-avatar', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择自定义学伴立绘图片',
      properties: ['openFile'],
      filters: [{ name: '立绘图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    })
    if (res.canceled || !res.filePaths.length) return { canceled: true }
    const srcPath = res.filePaths[0]
    const ext = path.extname(srcPath).toLowerCase()
    if (!IMAGE_EXTS.has(ext)) {
      return { error: '仅支持 png / jpg / webp / gif 格式图片' }
    }
    const dir = getAvatarsDir(userDataDir)
    const base = sanitizeName(path.basename(srcPath, ext))
    const targetName = `${base}-${Date.now().toString(36)}${ext}`
    const dest = safeResolve(dir, targetName)
    fs.copyFileSync(srcPath, dest)
    return {
      avatar: {
        filename: targetName,
        url: `karo-media://avatars/${encodeURIComponent(targetName)}`,
      },
    }
  })
}
