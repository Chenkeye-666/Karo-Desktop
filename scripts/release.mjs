import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/

export function computeNextVersion(currentVersion, bumpOrExplicit) {
  const cur = String(currentVersion || '').trim()
  const curMatch = cur.match(SEMVER_RE)
  if (!curMatch) {
    throw new Error(`Invalid current version in package.json: "${cur}"`)
  }
  const [major, minor, patch] = curMatch.slice(1).map(Number)
  const arg = String(bumpOrExplicit || '').trim()
  if (!arg) {
    throw new Error('Specify version bump: patch | minor | major | X.Y.Z')
  }
  if (arg === 'patch') return `${major}.${minor}.${patch + 1}`
  if (arg === 'minor') return `${major}.${minor + 1}.0`
  if (arg === 'major') return `${major + 1}.0.0`

  const explicit = arg.replace(/^v/i, '')
  if (!SEMVER_RE.test(explicit)) {
    throw new Error(`Invalid target version "${arg}". Use patch, minor, major, or X.Y.Z`)
  }
  return explicit
}

function run(cmd, args, cwd) {
  execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' && cmd === 'pnpm' })
}

function capture(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32' && cmd === 'pnpm',
  }).trim()
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isMain) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const rawArgs = process.argv.slice(2).filter((a) => a !== '--')
  const shouldPush = rawArgs.includes('--push')
  const skipTests = rawArgs.includes('--skip-tests')
  const positional = rawArgs.filter((a) => !a.startsWith('--'))
  const targetArg = positional[0]

  if (!targetArg) {
    console.error('Usage: pnpm run release:prepare -- <patch|minor|major|X.Y.Z> [--push] [--skip-tests]')
    process.exit(1)
  }

  const dirty = capture('git', ['status', '--porcelain'], rootDir)
  if (dirty) {
    console.error('[release] Working tree is not clean. Commit or stash changes first:\n' + dirty)
    process.exit(1)
  }

  const pkgPath = path.join(rootDir, 'package.json')
  const pkgRaw = fs.readFileSync(pkgPath, 'utf8')
  const pkg = JSON.parse(pkgRaw)
  const nextVersion = computeNextVersion(pkg.version, targetArg)
  const tagName = `v${nextVersion}`

  const existingTag = capture('git', ['tag', '-l', tagName], rootDir)
  if (existingTag === tagName) {
    console.error(`[release] Tag ${tagName} already exists locally.`)
    process.exit(1)
  }

  const updatedRaw = pkgRaw.replace(
    /("version"\s*:\s*")([^"]+)(")/,
    `$1${nextVersion}$3`
  )
  fs.writeFileSync(pkgPath, updatedRaw, 'utf8')
  console.log(`[release] Bumped package.json version: ${pkg.version} -> ${nextVersion}`)

  if (!skipTests) {
    console.log('[release] Running full test suite (pnpm run test)...')
    run('pnpm', ['run', 'test'], rootDir)
  }

  run('git', ['add', 'package.json'], rootDir)
  run('git', ['commit', '-m', `chore(release): ${tagName}`], rootDir)
  run('git', ['tag', '-a', tagName, '-m', `Release ${tagName}`], rootDir)

  console.log(`\n[release] Created release commit and tag ${tagName}.`)
  if (shouldPush) {
    run('git', ['push', 'origin', 'HEAD', '--follow-tags'], rootDir)
    console.log(`[release] Pushed ${tagName} to origin — GitHub Actions will build and publish the Release.`)
  } else {
    console.log(`[release] Run to publish via GitHub Actions:\n  git push origin main --follow-tags`)
  }
}
