import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildZipBuffer,
  createBackupArchive,
  isSafeZipEntryPath,
  listBackups,
  MAX_AUTO_BACKUPS_TO_KEEP,
  parseZipBuffer,
  restoreBackupArchive,
  runWeeklyAutoBackupIfDue,
  validateBackupZip,
} from '../../electron/backupManager'

const tempDirs: string[] = []
const FAKE_SQLITE_BYTES = Buffer.concat([Buffer.from('SQLite format 3\0', 'ascii'), Buffer.from('xingye-db-payload-v1')])

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function seedUserData(dir: string, dbTag = 'v1') {
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'uploads'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'data', 'karo.db'),
    Buffer.concat([Buffer.from('SQLite format 3\0', 'ascii'), Buffer.from(`xingye-db-${dbTag}`)])
  )
  fs.writeFileSync(path.join(dir, 'uploads', '高数笔记.txt'), `内容-${dbTag}`, 'utf8')
  fs.writeFileSync(path.join(dir, 'desktop-settings.json'), JSON.stringify({ theme: 'espresso', tag: dbTag }), 'utf8')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('backupManager ZIP backup, weekly auto-backup & restore', () => {
  it('round-trips UTF-8 Chinese filenames and rejects Zip Slip paths', () => {
    const zip = buildZipBuffer([
      { name: 'uploads/考研高数笔记.txt', data: Buffer.from('泰勒展开公式', 'utf8') },
      { name: 'data/karo.db', data: FAKE_SQLITE_BYTES },
    ])
    const entries = parseZipBuffer(zip)
    expect(entries.map((e) => e.name)).toEqual(['uploads/考研高数笔记.txt', 'data/karo.db'])
    expect(entries[0].data.toString('utf8')).toBe('泰勒展开公式')

    expect(isSafeZipEntryPath('data/karo.db')).toBe(true)
    expect(isSafeZipEntryPath('../evil.txt')).toBe(false)
    expect(isSafeZipEntryPath('data/../../Windows/win.ini')).toBe(false)
    expect(isSafeZipEntryPath('C:/evil.txt')).toBe(false)
    expect(isSafeZipEntryPath('/etc/passwd')).toBe(false)
  })

  it('rejects corrupted ZIPs or backups missing a valid SQLite header', () => {
    const tmp = makeTempDir('xingye-bak-invalid-')
    const badZip = path.join(tmp, 'bad.zip')
    fs.writeFileSync(badZip, 'not a zip')
    expect(validateBackupZip(badZip).valid).toBe(false)

    const noDbZip = path.join(tmp, 'no-db.zip')
    fs.writeFileSync(noDbZip, buildZipBuffer([{ name: 'uploads/a.txt', data: Buffer.from('hi') }]))
    expect(validateBackupZip(noDbZip).valid).toBe(false)

    const fakeDbZip = path.join(tmp, 'fake-db.zip')
    fs.writeFileSync(fakeDbZip, buildZipBuffer([{ name: 'data/karo.db', data: Buffer.from('not-sqlite-header') }]))
    expect(validateBackupZip(fakeDbZip).valid).toBe(false)
  })

  it('runs weekly auto-backup once per 7 days and prunes old auto backups beyond limit', () => {
    const dir = makeTempDir('xingye-bak-auto-')
    // Empty dir without karo.db -> skipped
    expect(runWeeklyAutoBackupIfDue(dir, '0.3.0').reason).toBe('no-db')

    seedUserData(dir, 'auto')
    const baseTime = new Date('2026-10-01T10:00:00Z')
    const first = runWeeklyAutoBackupIfDue(dir, '0.3.0', baseTime)
    expect(first.created).toBe(true)

    // 3 days later -> skipped
    const soon = runWeeklyAutoBackupIfDue(dir, '0.3.0', new Date(baseTime.getTime() + 3 * 86400_000))
    expect(soon.created).toBe(false)
    expect(soon.reason).toBe('recent')

    // Create 6 more spaced weekly auto backups -> should prune down to MAX_AUTO_BACKUPS_TO_KEEP (5)
    for (let w = 1; w <= 6; w++) {
      const t = new Date(baseTime.getTime() + w * 8 * 86400_000)
      const res = runWeeklyAutoBackupIfDue(dir, '0.3.0', t)
      expect(res.created).toBe(true)
      // Align file mtime with simulated week so listBackups sorts chronologically
      if (res.record) fs.utimesSync(res.record.fullPath, t, t)
    }

    const listed = listBackups(dir)
    const autoCount = listed.backups.filter((b) => b.kind === 'auto').length
    expect(autoCount).toBe(MAX_AUTO_BACKUPS_TO_KEEP)
  })

  it('restores full data cleanly, clears stale WAL files, and creates pre-restore safety snapshot', () => {
    const dir = makeTempDir('xingye-bak-restore-')
    seedUserData(dir, 'original')
    const snap = createBackupArchive(dir, { kind: 'manual', appVersion: '0.3.0' })
    expect(validateBackupZip(snap.fullPath).valid).toBe(true)

    // Mutate current data and leave a stale WAL file
    seedUserData(dir, 'mutated-later')
    fs.writeFileSync(path.join(dir, 'data', 'karo.db-wal'), 'stale-wal-bytes')

    const res = restoreBackupArchive(dir, snap.fullPath, '0.3.0')
    expect(res.restoredFiles).toBeGreaterThanOrEqual(3)
    expect(res.preRestoreBackup?.kind).toBe('pre-restore')
    expect(fs.existsSync(path.join(dir, 'data', 'karo.db-wal'))).toBe(false)
    expect(fs.readFileSync(path.join(dir, 'uploads', '高数笔记.txt'), 'utf8')).toBe('内容-original')
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'desktop-settings.json'), 'utf8')).tag).toBe('original')
  })
})
