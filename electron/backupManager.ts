import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { BUSINESS_DATA_DIRS, BUSINESS_DATA_FILES } from './storageManager'

export const BACKUPS_SUBDIR = 'backups'
export const WEEKLY_BACKUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000
export const MAX_AUTO_BACKUPS_TO_KEEP = 5
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii')

export type BackupKind = 'manual' | 'auto' | 'pre-restore'

export interface BackupRecord {
  filename: string
  fullPath: string
  kind: BackupKind
  sizeBytes: number
  createdAt: string
}

export interface BackupListInfo {
  backupDir: string
  backups: BackupRecord[]
  lastAutoBackupAt: string | null
  weeklyIntervalDays: number
  maxAutoKeep: number
}

export interface BackupManifest {
  format: 'xingye-backup-v1'
  appVersion: string
  kind: BackupKind
  createdAt: string
  fileCount: number
  dbBytes: number
}

export interface ZipEntryInput {
  name: string
  data: Buffer
  mtime?: Date
}

export interface ZipEntryOutput {
  name: string
  data: Buffer
}

// Precomputed standard IEEE 802.3 CRC32 table
const CRC32_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC32_TABLE[i] = c >>> 0
}

export function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()))
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hours = date.getHours()
  const minutes = date.getMinutes()
  const seconds = Math.floor(date.getSeconds() / 2)
  const dosTime = (hours << 11) | (minutes << 5) | seconds
  const dosDate = ((year - 1980) << 9) | (month << 5) | day
  return { dosTime, dosDate }
}

/**
 * 纯 Node.js ZIP 打包器（UTF-8 文件名标志 0x0800 + Deflate 压缩），
 * 零外部二进制依赖，完全兼容 Windows 资源管理器、7-Zip 与中文文件名。
 */
export function buildZipBuffer(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '')
    const nameBuf = Buffer.from(cleanName, 'utf8')
    const raw = entry.data
    const sum = crc32(raw)
    const deflated = zlib.deflateRawSync(raw, { level: 6 })
    // 如果压缩后反而变大（如已压缩的 .webp/.mp3/.mp4），用 STORE(0) 避免膨胀并提速
    const useDeflate = deflated.length < raw.length
    const method = useDeflate ? 8 : 0
    const body = useDeflate ? deflated : raw
    const { dosTime, dosDate } = toDosTimeDate(entry.mtime || new Date())

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0) // local file header sig
    localHeader.writeUInt16LE(20, 4) // version needed
    localHeader.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(sum, 14)
    localHeader.writeUInt32LE(body.length, 18)
    localHeader.writeUInt32LE(raw.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, nameBuf, body)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0) // central dir header sig
    centralHeader.writeUInt16LE(20, 4) // version made by
    centralHeader.writeUInt16LE(20, 6) // version needed
    centralHeader.writeUInt16LE(0x0800, 8) // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(sum, 16)
    centralHeader.writeUInt32LE(body.length, 20)
    centralHeader.writeUInt32LE(raw.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30) // extra len
    centralHeader.writeUInt16LE(0, 32) // comment len
    centralHeader.writeUInt16LE(0, 34) // disk start
    centralHeader.writeUInt16LE(0, 36) // internal attrs
    centralHeader.writeUInt32LE(0, 38) // external attrs
    centralHeader.writeUInt32LE(offset, 42) // local header offset

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + body.length
  }

  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralBuf, eocd])
}

/**
 * 安全校验 ZIP 内路径，彻底拦截 Zip Slip 路径穿越（../、绝对路径、盘符、空字符）。
 */
export function isSafeZipEntryPath(entryName: string): boolean {
  if (!entryName || entryName.includes('\0')) return false
  const normalized = entryName.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false
  const parts = normalized.split('/')
  for (const part of parts) {
    if (part === '..') return false
  }
  return true
}

/**
 * 纯 Node.js ZIP 读取器，带 CRC32 校验与路径穿越拦截。
 */
export function parseZipBuffer(buf: Buffer): ZipEntryOutput[] {
  if (buf.length < 22) {
    throw new Error('备份文件损坏或不是有效的 ZIP 压缩包')
  }

  // 从末尾向前查找 End of Central Directory (0x06054b50)
  const minPos = Math.max(0, buf.length - 65557)
  let eocdOffset = -1
  for (let pos = buf.length - 22; pos >= minPos; pos--) {
    if (buf.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos
      break
    }
  }
  if (eocdOffset < 0) {
    throw new Error('备份文件缺少 ZIP 目录结构，无法解析')
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const centralSize = buf.readUInt32LE(eocdOffset + 12)
  const centralOffset = buf.readUInt32LE(eocdOffset + 16)
  if (centralOffset + centralSize > eocdOffset) {
    throw new Error('备份文件目录偏移异常，文件可能已损坏')
  }

  const out: ZipEntryOutput[] = []
  let ptr = centralOffset
  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > centralOffset + centralSize || buf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error('备份文件中央目录条目损坏')
    }
    const method = buf.readUInt16LE(ptr + 10)
    const expectedCrc = buf.readUInt32LE(ptr + 16)
    const compressedSize = buf.readUInt32LE(ptr + 20)
    const uncompressedSize = buf.readUInt32LE(ptr + 24)
    const nameLen = buf.readUInt16LE(ptr + 28)
    const extraLen = buf.readUInt16LE(ptr + 30)
    const commentLen = buf.readUInt16LE(ptr + 32)
    const localOffset = buf.readUInt32LE(ptr + 42)
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8').replace(/\\/g, '/')
    ptr += 46 + nameLen + extraLen + commentLen

    if (!isSafeZipEntryPath(name)) {
      throw new Error(`备份文件包含非法路径：${name}`)
    }
    if (name.endsWith('/')) continue

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`备份条目头损坏：${name}`)
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26)
    const localExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > buf.length) {
      throw new Error(`备份条目数据截断：${name}`)
    }

    const compressed = buf.subarray(dataStart, dataEnd)
    let data: Buffer
    if (method === 0) {
      data = Buffer.from(compressed)
    } else if (method === 8) {
      data = zlib.inflateRawSync(compressed)
    } else {
      throw new Error(`不支持的 ZIP 压缩方式 (${method})：${name}`)
    }

    if (data.length !== uncompressedSize || crc32(data) !== expectedCrc) {
      throw new Error(`备份条目完整性校验失败：${name}`)
    }
    out.push({ name, data })
  }

  return out
}

function formatStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

export function getBackupsDir(userDataDir: string): string {
  const dir = path.join(userDataDir, BACKUPS_SUBDIR)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function detectKindFromFilename(filename: string): BackupKind {
  const lower = filename.toLowerCase()
  if (lower.startsWith('xingye-auto-')) return 'auto'
  if (lower.startsWith('xingye-pre-restore-')) return 'pre-restore'
  return 'manual'
}

export function listBackups(userDataDir: string): BackupListInfo {
  const backupDir = getBackupsDir(userDataDir)
  const backups: BackupRecord[] = []
  let lastAutoMs = 0

  for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.zip')) continue
    const fullPath = path.join(backupDir, entry.name)
    try {
      const stat = fs.statSync(fullPath)
      const kind = detectKindFromFilename(entry.name)
      if (kind === 'auto' && stat.mtimeMs > lastAutoMs) {
        lastAutoMs = stat.mtimeMs
      }
      backups.push({
        filename: entry.name,
        fullPath,
        kind,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      })
    } catch {
      // ignore unreadable entry
    }
  }

  backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return {
    backupDir,
    backups,
    lastAutoBackupAt: lastAutoMs > 0 ? new Date(lastAutoMs).toISOString() : null,
    weeklyIntervalDays: 7,
    maxAutoKeep: MAX_AUTO_BACKUPS_TO_KEEP,
  }
}

function collectBusinessEntries(userDataDir: string): { entries: ZipEntryInput[]; dbBytes: number } {
  const entries: ZipEntryInput[] = []
  let dbBytes = 0

  const walk = (absDir: string, relPrefix: string) => {
    if (!fs.existsSync(absDir)) return
    for (const item of fs.readdirSync(absDir, { withFileTypes: true })) {
      const full = path.join(absDir, item.name)
      const rel = `${relPrefix}/${item.name}`
      if (item.isDirectory()) {
        walk(full, rel)
      } else if (item.isFile()) {
        try {
          const stat = fs.statSync(full)
          const data = fs.readFileSync(full)
          if (rel === 'data/karo.db') {
            dbBytes = data.length
          }
          entries.push({ name: rel, data, mtime: stat.mtime })
        } catch {
          // skip transient unreadable files
        }
      }
    }
  }

  for (const dir of BUSINESS_DATA_DIRS) {
    walk(path.join(userDataDir, dir), dir)
  }
  for (const file of BUSINESS_DATA_FILES) {
    const full = path.join(userDataDir, file)
    if (!fs.existsSync(full)) continue
    try {
      const stat = fs.statSync(full)
      entries.push({ name: file, data: fs.readFileSync(full), mtime: stat.mtime })
    } catch {
      // ignore
    }
  }

  return { entries, dbBytes }
}

/**
 * 将当前全部星页业务数据打包为独立 .zip 备份文件（先写临时文件再原子重命名）。
 */
export function createBackupArchive(
  userDataDir: string,
  options?: {
    kind?: BackupKind
    appVersion?: string
    targetZipPath?: string
    now?: Date
  }
): BackupRecord {
  const kind: BackupKind = options?.kind ?? 'manual'
  const now = options?.now ?? new Date()
  const appVersion = options?.appVersion ?? '0.3.0'

  const backupDir = getBackupsDir(userDataDir)
  const prefix =
    kind === 'auto' ? 'xingye-auto' : kind === 'pre-restore' ? 'xingye-pre-restore' : 'xingye-backup'
  const defaultName = `${prefix}-${formatStamp(now)}.zip`
  const targetPath = options?.targetZipPath ? path.resolve(options.targetZipPath) : path.join(backupDir, defaultName)
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })

  const { entries, dbBytes } = collectBusinessEntries(userDataDir)
  const manifest: BackupManifest = {
    format: 'xingye-backup-v1',
    appVersion,
    kind,
    createdAt: now.toISOString(),
    fileCount: entries.length,
    dbBytes,
  }
  entries.unshift({
    name: 'backup-manifest.json',
    data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
    mtime: now,
  })

  const zipBuf = buildZipBuffer(entries)
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmpPath, zipBuf)
  fs.renameSync(tmpPath, targetPath)
  if (options?.now) {
    fs.utimesSync(targetPath, now, now)
  }

  return {
    filename: path.basename(targetPath),
    fullPath: targetPath,
    kind,
    sizeBytes: zipBuf.length,
    createdAt: now.toISOString(),
  }
}

/**
 * 每周自动备份：应在启动期 FlaskSidecar 打开 SQLite 前执行，确保零文件锁与完整一致快照。
 * - 若尚无 karo.db（首次空启动）则跳过；
 * - 若距上次自动备份不足 7 天则跳过；
 * - 创建后自动清理超出保留上限（默认 5 份）的旧自动备份。
 */
export function runWeeklyAutoBackupIfDue(
  userDataDir: string,
  appVersion: string,
  now = new Date()
): { created: boolean; record?: BackupRecord; prunedCount: number; reason?: string } {
  const dbPath = path.join(userDataDir, 'data', 'karo.db')
  if (!fs.existsSync(dbPath)) {
    return { created: false, prunedCount: 0, reason: 'no-db' }
  }

  const info = listBackups(userDataDir)
  if (info.lastAutoBackupAt) {
    const elapsed = now.getTime() - new Date(info.lastAutoBackupAt).getTime()
    if (elapsed >= 0 && elapsed < WEEKLY_BACKUP_INTERVAL_MS) {
      return { created: false, prunedCount: 0, reason: 'recent' }
    }
  }

  const record = createBackupArchive(userDataDir, { kind: 'auto', appVersion, now })
  const updated = listBackups(userDataDir)
  const autoBackups = updated.backups.filter((b) => b.kind === 'auto')
  let prunedCount = 0
  for (const stale of autoBackups.slice(MAX_AUTO_BACKUPS_TO_KEEP)) {
    try {
      fs.unlinkSync(stale.fullPath)
      prunedCount += 1
    } catch {
      // ignore
    }
  }

  return { created: true, record, prunedCount }
}

const ALLOWED_TOP_DIRS = new Set<string>(BUSINESS_DATA_DIRS)
const ALLOWED_TOP_FILES = new Set<string>(BUSINESS_DATA_FILES)

export interface ValidatedBackupResult {
  valid: boolean
  entries?: ZipEntryOutput[]
  manifest?: BackupManifest | null
  dbBytes?: number
  fileCount?: number
  error?: string
}

/**
 * 校验待恢复的备份 .zip 文件合法性（包含真实 SQLite 数据库头、无路径穿越、CRC32 完整）。
 */
export function validateBackupZip(zipPath: string): ValidatedBackupResult {
  if (!zipPath || !fs.existsSync(zipPath)) {
    return { valid: false, error: '找不到指定的备份文件' }
  }
  try {
    const raw = fs.readFileSync(zipPath)
    const entries = parseZipBuffer(raw)
    const dbEntry = entries.find((e) => e.name === 'data/karo.db')
    if (!dbEntry) {
      return { valid: false, error: '该压缩包内缺少星页数据库 (data/karo.db)，无法恢复' }
    }
    if (dbEntry.data.length < SQLITE_MAGIC.length || !dbEntry.data.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC)) {
      return { valid: false, error: '压缩包内的 data/karo.db 不是有效的 SQLite 数据库文件' }
    }

    let manifest: BackupManifest | null = null
    const mfEntry = entries.find((e) => e.name === 'backup-manifest.json')
    if (mfEntry) {
      try {
        manifest = JSON.parse(mfEntry.data.toString('utf8')) as BackupManifest
      } catch {
        manifest = null
      }
    }

    return {
      valid: true,
      entries,
      manifest,
      dbBytes: dbEntry.data.length,
      fileCount: entries.filter((e) => e.name !== 'backup-manifest.json').length,
    }
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : '备份文件解析失败',
    }
  }
}

/**
 * 从备份 .zip 恢复全部业务数据（调用前须先停止 FlaskSidecar 释放数据库锁）：
 * 1. 先完整校验压缩包与 SQLite 文件头；
 * 2. 如当前已有数据，先自动留存一份 pre-restore 安全快照；
 * 3. 先落盘到临时目录，再清理旧 WAL/SHM 并覆盖目标业务目录。
 */
export function restoreBackupArchive(
  userDataDir: string,
  zipPath: string,
  appVersion = '0.3.0'
): { restoredFiles: number; preRestoreBackup?: BackupRecord } {
  const check = validateBackupZip(zipPath)
  if (!check.valid || !check.entries) {
    throw new Error(check.error || '备份文件校验未通过')
  }

  let preRestoreBackup: BackupRecord | undefined
  if (fs.existsSync(path.join(userDataDir, 'data', 'karo.db'))) {
    preRestoreBackup = createBackupArchive(userDataDir, { kind: 'pre-restore', appVersion })
  }

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingye-restore-'))
  try {
    const allowedEntries = check.entries.filter((entry) => {
      if (entry.name === 'backup-manifest.json') return false
      const firstSeg = entry.name.split('/')[0]
      return ALLOWED_TOP_DIRS.has(firstSeg) || ALLOWED_TOP_FILES.has(entry.name)
    })

    for (const entry of allowedEntries) {
      const dest = path.resolve(stageDir, entry.name)
      if (!dest.startsWith(path.resolve(stageDir) + path.sep)) {
        throw new Error(`非法恢复路径：${entry.name}`)
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, entry.data)
    }

    // 清理目标目录残留 WAL/SHM，防止旧 WAL 污染恢复后的主库
    for (const walFile of ['karo.db-wal', 'karo.db-shm']) {
      const targetWal = path.join(userDataDir, 'data', walFile)
      if (fs.existsSync(targetWal)) {
        fs.unlinkSync(targetWal)
      }
    }

    for (const dir of BUSINESS_DATA_DIRS) {
      const stagedSub = path.join(stageDir, dir)
      if (!fs.existsSync(stagedSub)) continue
      const targetSub = path.join(userDataDir, dir)
      fs.mkdirSync(targetSub, { recursive: true })
      fs.cpSync(stagedSub, targetSub, { recursive: true, force: true })
    }

    for (const file of BUSINESS_DATA_FILES) {
      const stagedFile = path.join(stageDir, file)
      if (!fs.existsSync(stagedFile)) continue
      fs.mkdirSync(userDataDir, { recursive: true })
      fs.copyFileSync(stagedFile, path.join(userDataDir, file))
    }

    const restoredDb = path.join(userDataDir, 'data', 'karo.db')
    if (!fs.existsSync(restoredDb) || fs.statSync(restoredDb).size !== check.dbBytes) {
      throw new Error('数据库恢复完整性校验失败')
    }

    return {
      restoredFiles: allowedEntries.length,
      preRestoreBackup,
    }
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true })
  }
}
