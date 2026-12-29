import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  consumeLocalStorageImport,
  copyBusinessDataToTarget,
  getStorageLocationInfo,
  isDriveRoot,
  readStoragePointer,
  resolveStartupUserDataDir,
  validateMigrationTarget,
  writeStoragePointer,
} from '../../electron/storageManager'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore cleanup errors on windows
    }
  }
})

describe('electron storageManager', () => {
  it('reads/writes storage pointer and resolves startup userData safely', () => {
    const defaultDir = makeTempDir('xingye-default-')
    const customDir = makeTempDir('xingye-custom-')

    expect(readStoragePointer(defaultDir)).toBeNull()
    expect(resolveStartupUserDataDir(defaultDir)).toBe(defaultDir)

    writeStoragePointer(defaultDir, customDir)
    expect(readStoragePointer(defaultDir)?.dataDir).toBe(path.resolve(customDir))
    expect(resolveStartupUserDataDir(defaultDir)).toBe(path.resolve(customDir))
  })

  it('rejects same, child, and parent migration targets while detecting existing DB', () => {
    const parent = makeTempDir('xingye-parent-')
    const current = path.join(parent, 'current')
    const child = path.join(current, 'nested')
    const sibling = path.join(parent, 'sibling')
    fs.mkdirSync(child, { recursive: true })
    fs.mkdirSync(path.join(sibling, 'data'), { recursive: true })
    fs.writeFileSync(path.join(sibling, 'data', 'karo.db'), 'sqlite-dummy')

    expect(validateMigrationTarget(current, current).valid).toBe(false)
    expect(validateMigrationTarget(current, child).valid).toBe(false)
    expect(validateMigrationTarget(current, parent).valid).toBe(false)

    const ok = validateMigrationTarget(current, sibling)
    expect(ok.valid).toBe(true)
    expect(ok.hasExistingDb).toBe(true)
    expect(isDriveRoot(path.parse(current).root)).toBe(true)
    expect(isDriveRoot(current)).toBe(false)
  })

  it('copies business data safely, backs up overwritten DB, and consumes localStorage snapshot once', () => {
    const src = makeTempDir('xingye-src-')
    const dst = makeTempDir('xingye-dst-')

    fs.mkdirSync(path.join(src, 'data'), { recursive: true })
    fs.mkdirSync(path.join(src, 'avatars'), { recursive: true })
    fs.writeFileSync(path.join(src, 'data', 'karo.db'), 'REAL-SQLITE-CONTENT-12345')
    fs.writeFileSync(path.join(src, 'avatars', 'oc.png'), 'PNGDATA')
    fs.writeFileSync(path.join(src, 'desktop-settings.json'), '{"theme":"cuphead"}')
    // Locked Chromium cache should NOT be copied by business data migrator
    fs.mkdirSync(path.join(src, 'Cache'), { recursive: true })
    fs.writeFileSync(path.join(src, 'Cache', 'junk.bin'), 'IGNORED')

    // Pre-existing DB in target to verify automatic .bak backup
    fs.mkdirSync(path.join(dst, 'data'), { recursive: true })
    fs.writeFileSync(path.join(dst, 'data', 'karo.db'), 'OLD-TARGET-DB')

    const res = copyBusinessDataToTarget(src, dst, {
      backupExistingTargetDb: true,
      localStorageEntries: [
        ['xingye_onboarding_done_v1', '1'],
        ['xingye_custom_ocs_v1', '[]'],
      ],
    })

    expect(res.copiedDb).toBe(true)
    expect(res.backupPath && fs.existsSync(res.backupPath)).toBe(true)
    expect(fs.readFileSync(path.join(dst, 'data', 'karo.db'), 'utf8')).toBe('REAL-SQLITE-CONTENT-12345')
    expect(fs.readFileSync(path.join(dst, 'avatars', 'oc.png'), 'utf8')).toBe('PNGDATA')
    expect(fs.readFileSync(path.join(dst, 'desktop-settings.json'), 'utf8')).toBe('{"theme":"cuphead"}')
    expect(fs.existsSync(path.join(dst, 'Cache'))).toBe(false)

    const info = getStorageLocationInfo(dst, src)
    expect(info.isCustom).toBe(true)
    expect(info.dbExists).toBe(true)
    expect(info.businessBytes).toBeGreaterThan(20)

    const imported = consumeLocalStorageImport(dst)
    expect(imported).toEqual([
      ['xingye_onboarding_done_v1', '1'],
      ['xingye_custom_ocs_v1', '[]'],
    ])
    // Second consumption returns null (one-time file removed)
    expect(consumeLocalStorageImport(dst)).toBeNull()
  })
})
