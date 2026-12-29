import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import { FlaskSidecar } from '../../electron/sidecar'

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
})
