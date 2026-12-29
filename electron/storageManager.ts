import fs from 'node:fs'
import path from 'node:path'

export const STORAGE_POINTER_FILENAME = 'storage-location.json'
export const LOCAL_STORAGE_IMPORT_FILENAME = 'local-storage-import.json'
export const DEFAULT_SUBFOLDER_NAME = 'XingyeData'

/** 业务数据目录与文件（排除 Chromium 运行期加锁的 Cache/GPUCache/DIPS/Local Storage） */
export const BUSINESS_DATA_DIRS = [
  'data',
  'uploads',
  'wallpapers',
  'sounds',
  'avatars',
  'companions',
  'exports',
] as const

export const BUSINESS_DATA_FILES = [
  'desktop-settings.json',
  'dnd-recovery.json',
] as const

export interface StoragePointer {
  dataDir: string
  updatedAt?: string
}

export interface StorageLocationInfo {
  currentDir: string
  defaultDir: string
  isCustom: boolean
  businessBytes: number
  dbExists: boolean
}

export interface TargetValidationResult {
  valid: boolean
  resolvedDir?: string
  appendedSubfolder?: boolean
  hasExistingDb?: boolean
  error?: string
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isDriveRoot(p: string): boolean {
  const resolved = path.resolve(p)
  const parsed = path.parse(resolved)
  return normalizePathForCompare(resolved) === normalizePathForCompare(parsed.root)
}

export function getPointerFilePath(defaultUserDataDir: string): string {
  return path.join(defaultUserDataDir, STORAGE_POINTER_FILENAME)
}

export function readStoragePointer(defaultUserDataDir: string): StoragePointer | null {
  const pointerPath = getPointerFilePath(defaultUserDataDir)
  try {
    if (!fs.existsSync(pointerPath)) return null
    const parsed = JSON.parse(fs.readFileSync(pointerPath, 'utf8')) as Partial<StoragePointer>
    if (typeof parsed?.dataDir === 'string' && parsed.dataDir.trim()) {
      return {
        dataDir: path.resolve(parsed.dataDir.trim()),
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
      }
    }
  } catch {
    // ignore malformed pointer file
  }
  return null
}

export function writeStoragePointer(defaultUserDataDir: string, targetDir: string): void {
  fs.mkdirSync(defaultUserDataDir, { recursive: true })
  const pointerPath = getPointerFilePath(defaultUserDataDir)
  const payload: StoragePointer = {
    dataDir: path.resolve(targetDir),
    updatedAt: new Date().toISOString(),
  }
  fs.writeFileSync(pointerPath, JSON.stringify(payload, null, 2), 'utf8')
}

export function probeDirectoryWritable(dir: string): { ok: boolean; error?: string } {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const probe = path.join(dir, `.xingye-write-probe-${process.pid}-${Date.now()}`)
    fs.writeFileSync(probe, 'ok', 'utf8')
    fs.unlinkSync(probe)
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '目录不可写入，请更换其他位置',
    }
  }
}

/**
 * 启动期解析最终 userData 目录：
 * - 若 C 盘指针文件指定了自定义目录且可读写，则使用自定义目录；
 * - 否则回退到 Electron 默认 userData 目录，确保磁盘未挂载或路径异常时仍可正常启动。
 */
export function resolveStartupUserDataDir(defaultUserDataDir: string): string {
  const pointer = readStoragePointer(defaultUserDataDir)
  if (!pointer) return defaultUserDataDir
  const probe = probeDirectoryWritable(pointer.dataDir)
  if (probe.ok) {
    return pointer.dataDir
  }
  return defaultUserDataDir
}

/**
 * 校验迁移目标目录：
 * - 自动为磁盘根目录（如 D:\）追加 XingyeData 子目录；
 * - 拦截相同目录、嵌套子目录、父目录；
 * - 探测目标目录是否已有 karo.db 以及是否可写。
 */
export function validateMigrationTarget(
  currentDir: string,
  rawTargetDir: string
): TargetValidationResult {
  const trimmed = (rawTargetDir || '').trim()
  if (!trimmed) {
    return { valid: false, error: '请选择有效的目标文件夹' }
  }

  let resolved = path.resolve(trimmed)
  let appendedSubfolder = false
  if (isDriveRoot(resolved)) {
    resolved = path.join(resolved, DEFAULT_SUBFOLDER_NAME)
    appendedSubfolder = true
  }

  const curNorm = normalizePathForCompare(currentDir)
  const tgtNorm = normalizePathForCompare(resolved)
  const sep = path.sep

  if (curNorm === tgtNorm) {
    return { valid: false, error: '目标目录与当前数据目录相同，无需迁移' }
  }
  if (tgtNorm.startsWith(curNorm + sep)) {
    return { valid: false, error: '不能将目标目录设在当前数据目录内部' }
  }
  if (curNorm.startsWith(tgtNorm + sep)) {
    return { valid: false, error: '目标目录不能是当前数据目录的上级目录' }
  }

  const probe = probeDirectoryWritable(resolved)
  if (!probe.ok) {
    return { valid: false, error: `目标目录无法写入：${probe.error}` }
  }

  const existingDb = fs.existsSync(path.join(resolved, 'data', 'karo.db'))
  return {
    valid: true,
    resolvedDir: resolved,
    appendedSubfolder,
    hasExistingDb: existingDb,
  }
}

function getDirBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0
  let total = 0
  const stack = [dirPath]
  while (stack.length > 0) {
    const cur = stack.pop()!
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(cur, entry.name)
      if (entry.isDirectory()) {
        stack.push(full)
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size
        } catch {
          // ignore
        }
      }
    }
  }
  return total
}

export function getStorageLocationInfo(currentDir: string, defaultDir: string): StorageLocationInfo {
  let bytes = 0
  for (const sub of BUSINESS_DATA_DIRS) {
    bytes += getDirBytes(path.join(currentDir, sub))
  }
  for (const f of BUSINESS_DATA_FILES) {
    const fp = path.join(currentDir, f)
    if (fs.existsSync(fp)) {
      try {
        bytes += fs.statSync(fp).size
      } catch {
        // ignore
      }
    }
  }
  return {
    currentDir: path.resolve(currentDir),
    defaultDir: path.resolve(defaultDir),
    isCustom: normalizePathForCompare(currentDir) !== normalizePathForCompare(defaultDir),
    businessBytes: bytes,
    dbExists: fs.existsSync(path.join(currentDir, 'data', 'karo.db')),
  }
}

/**
 * 安全拷贝全部业务数据到目标目录，并校验 karo.db 完整落盘。
 * - 若目标已有 karo.db 且允许覆盖，先为其创建带时间戳的 .bak 备份；
 * - 若传入 localStorageEntries，同步写入待导入文件，重启进入新目录后无缝还原。
 */
export function copyBusinessDataToTarget(
  sourceDir: string,
  targetDir: string,
  options?: {
    backupExistingTargetDb?: boolean
    localStorageEntries?: Array<[string, string]> | null
  }
): { copiedDb: boolean; backupPath?: string } {
  fs.mkdirSync(targetDir, { recursive: true })

  let backupPath: string | undefined
  const targetDbPath = path.join(targetDir, 'data', 'karo.db')
  if (options?.backupExistingTargetDb && fs.existsSync(targetDbPath)) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-')
    backupPath = path.join(targetDir, 'data', `karo.db.bak.${ts}`)
    fs.copyFileSync(targetDbPath, backupPath)
  }

  for (const sub of BUSINESS_DATA_DIRS) {
    const srcSub = path.join(sourceDir, sub)
    const dstSub = path.join(targetDir, sub)
    if (!fs.existsSync(srcSub)) continue
    fs.mkdirSync(dstSub, { recursive: true })
    fs.cpSync(srcSub, dstSub, { recursive: true, force: true })
  }

  for (const file of BUSINESS_DATA_FILES) {
    const srcFile = path.join(sourceDir, file)
    const dstFile = path.join(targetDir, file)
    if (!fs.existsSync(srcFile)) continue
    fs.copyFileSync(srcFile, dstFile)
  }

  if (options?.localStorageEntries && options.localStorageEntries.length > 0) {
    const lsFile = path.join(targetDir, LOCAL_STORAGE_IMPORT_FILENAME)
    fs.writeFileSync(lsFile, JSON.stringify(options.localStorageEntries), 'utf8')
  }

  const srcDbPath = path.join(sourceDir, 'data', 'karo.db')
  if (fs.existsSync(srcDbPath)) {
    const srcSize = fs.statSync(srcDbPath).size
    if (!fs.existsSync(targetDbPath)) {
      throw new Error('数据库文件未能成功复制到目标目录，已中止切换')
    }
    const dstSize = fs.statSync(targetDbPath).size
    if (dstSize !== srcSize) {
      throw new Error('目标目录数据库大小校验不一致，已中止切换')
    }
    return { copiedDb: true, backupPath }
  }

  return { copiedDb: false, backupPath }
}

/**
 * 读取并消费重启后的一次性 localStorage 导入快照。
 */
export function consumeLocalStorageImport(userDataDir: string): Array<[string, string]> | null {
  const lsFile = path.join(userDataDir, LOCAL_STORAGE_IMPORT_FILENAME)
  try {
    if (!fs.existsSync(lsFile)) return null
    const parsed: unknown = JSON.parse(fs.readFileSync(lsFile, 'utf8'))
    fs.unlinkSync(lsFile)
    if (!Array.isArray(parsed)) return null
    return parsed.filter(
      (entry): entry is [string, string] =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === 'string' &&
        typeof entry[1] === 'string'
    )
  } catch {
    return null
  }
}
