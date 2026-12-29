const fs = require('node:fs')
const path = require('node:path')

const KEEP_LOCALES = new Set(['zh-CN.pak', 'en-US.pak'])

/**
 * electron-builder afterPack 钩子：
 * 裁剪 Electron/Chromium 多国语言包，仅保留简体中文 (zh-CN.pak) 与英文兜底 (en-US.pak)，
 * 约可减少 40 MB 解包体积并进一步压缩安装包体积。
 */
module.exports = async function afterPack(context) {
  const localesDir = path.join(context.appOutDir, 'locales')
  if (!fs.existsSync(localesDir)) return

  let removedCount = 0
  let removedBytes = 0
  for (const entry of fs.readdirSync(localesDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    if (KEEP_LOCALES.has(entry.name)) continue
    const fullPath = path.join(localesDir, entry.name)
    try {
      removedBytes += fs.statSync(fullPath).size
      fs.unlinkSync(fullPath)
      removedCount += 1
    } catch (err) {
      console.warn(`[afterPack] failed to remove locale ${entry.name}:`, err)
    }
  }

  const savedMb = (removedBytes / (1024 * 1024)).toFixed(2)
  console.log(
    `[afterPack] pruned ${removedCount} Electron locale files (${savedMb} MB saved), kept: ${Array.from(KEEP_LOCALES).join(', ')}`
  )
}
