import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import { FlaskSidecar } from '../../electron/sidecar'
// @ts-expect-error ESM helper script without .d.ts
import { computeNextVersion } from '../../scripts/release.mjs'
// @ts-expect-error ESM helper script without .d.ts
import { parseLatestYml, verifyReleaseDir } from '../../scripts/verify-release-artifacts.mjs'

const require = createRequire(import.meta.url)
const afterPack = require('../../scripts/afterPack.cjs') as (ctx: { appOutDir: string }) => Promise<void>

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('packaging hooks & sidecar resolution', () => {
  it('afterPack keeps only zh-CN.pak and en-US.pak and prunes other locales', async () => {
    const appOutDir = makeTempDir('xingye-afterpack-')
    const localesDir = path.join(appOutDir, 'locales')
    fs.mkdirSync(localesDir, { recursive: true })
    for (const name of ['zh-CN.pak', 'en-US.pak', 'fr.pak', 'de.pak', 'ja.pak', 'es.pak']) {
      fs.writeFileSync(path.join(localesDir, name), Buffer.alloc(128))
    }

    await afterPack({ appOutDir })

    const remaining = fs.readdirSync(localesDir).sort()
    expect(remaining).toEqual(['en-US.pak', 'zh-CN.pak'])
  })

  it('afterPack safely skips when locales directory is absent', async () => {
    const appOutDir = makeTempDir('xingye-afterpack-empty-')
    await expect(afterPack({ appOutDir })).resolves.toBeUndefined()
  })

  it('FlaskSidecar selects bundled xingye-backend executable in packaged mode', () => {
    const projectRoot = makeTempDir('xingye-proj-')
    const resourcesRoot = makeTempDir('xingye-res-')
    const userDataDir = makeTempDir('xingye-data-')
    const exeName = process.platform === 'win32' ? 'xingye-backend.exe' : 'xingye-backend'
    const expectedExe = path.join(resourcesRoot, 'backend', exeName)

    const sidecar = new FlaskSidecar(projectRoot, userDataDir, {
      isPackaged: true,
      resourcesRoot,
    })

    expect(sidecar.getStatus().pythonPath).toBe(expectedExe)
  })

  it('FlaskSidecar falls back to backend/.venv Python in dev mode when no bundled exe exists', () => {
    const projectRoot = makeTempDir('xingye-dev-proj-')
    const userDataDir = makeTempDir('xingye-dev-data-')
    const venvPy =
      process.platform === 'win32'
        ? path.join(projectRoot, 'backend', '.venv', 'Scripts', 'python.exe')
        : path.join(projectRoot, 'backend', '.venv', 'bin', 'python')
    fs.mkdirSync(path.dirname(venvPy), { recursive: true })
    fs.writeFileSync(venvPy, '')

    const sidecar = new FlaskSidecar(projectRoot, userDataDir, {
      isPackaged: false,
      resourcesRoot: projectRoot,
    })

    expect(sidecar.getStatus().pythonPath).toBe(venvPy)
  })

  it('computeNextVersion handles patch/minor/major and explicit versions', () => {
    expect(computeNextVersion('0.3.0', 'patch')).toBe('0.3.1')
    expect(computeNextVersion('0.3.0', 'minor')).toBe('0.4.0')
    expect(computeNextVersion('0.3.0', 'major')).toBe('1.0.0')
    expect(computeNextVersion('0.3.0', 'v0.3.5')).toBe('0.3.5')
    expect(() => computeNextVersion('0.3.0', 'invalid')).toThrow()
  })

  it('verifyReleaseDir validates latest.yml filename, ASCII safety, version, and SHA-512', () => {
    const dir = makeTempDir('xingye-release-ok-')
    const exeName = 'Xingye-0.3.0-win-x64-Setup.exe'
    const payload = Buffer.from('mock-nsis-installer-payload')
    fs.writeFileSync(path.join(dir, exeName), payload)
    const sha = crypto.createHash('sha512').update(payload).digest('base64')
    fs.writeFileSync(
      path.join(dir, 'latest.yml'),
      `version: 0.3.0\nfiles:\n  - url: ${exeName}\n    sha512: ${sha}\npath: ${exeName}\nsha512: ${sha}\n`
    )

    const parsed = parseLatestYml(fs.readFileSync(path.join(dir, 'latest.yml'), 'utf8'))
    expect(parsed.version).toBe('0.3.0')
    expect(parsed.path).toBe(exeName)

    const res = verifyReleaseDir(dir, '0.3.0')
    expect(res.version).toBe('0.3.0')
    expect(res.files[0].name).toBe(exeName)

    // Mismatched version fails
    expect(() => verifyReleaseDir(dir, '0.3.1')).toThrow(/does not match/)

    // Non-ASCII filename fails
    fs.writeFileSync(
      path.join(dir, 'latest.yml'),
      `version: 0.3.0\nfiles:\n  - url: 星页-0.3.0-Setup.exe\n    sha512: ${sha}\npath: 星页-0.3.0-Setup.exe\n`
    )
    expect(() => verifyReleaseDir(dir, '0.3.0')).toThrow(/non-ASCII/)
  })
})
