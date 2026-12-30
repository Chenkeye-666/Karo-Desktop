import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ASCII_FILENAME_RE = /^[A-Za-z0-9._-]+$/

export function parseLatestYml(content) {
  const lines = String(content || '').split(/\r?\n/)
  let version = ''
  let topPath = ''
  let topSha512 = ''
  const files = []
  let currentFile = null

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    if (!line.trim() || line.trim().startsWith('#')) continue

    const topVersion = line.match(/^version:\s*['"]?([^'"]+)['"]?\s*$/)
    if (topVersion) {
      version = topVersion[1].trim()
      currentFile = null
      continue
    }

    const topPathMatch = line.match(/^path:\s*['"]?([^'"]+)['"]?\s*$/)
    if (topPathMatch) {
      topPath = topPathMatch[1].trim()
      currentFile = null
      continue
    }

    const topShaMatch = line.match(/^sha512:\s*['"]?([^'"]+)['"]?\s*$/)
    if (topShaMatch) {
      topSha512 = topShaMatch[1].trim()
      currentFile = null
      continue
    }

    const fileUrlMatch = line.match(/^\s+-\s+url:\s*['"]?([^'"]+)['"]?\s*$/)
    if (fileUrlMatch) {
      currentFile = { url: fileUrlMatch[1].trim(), sha512: '' }
      files.push(currentFile)
      continue
    }

    const fileShaMatch = line.match(/^\s+sha512:\s*['"]?([^'"]+)['"]?\s*$/)
    if (fileShaMatch && currentFile) {
      currentFile.sha512 = fileShaMatch[1].trim()
      continue
    }
  }

  return { version, path: topPath, sha512: topSha512, files }
}

function sha512Base64(filePath) {
  const hash = crypto.createHash('sha512')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('base64')
}

export function verifyReleaseDir(releaseDir, expectedVersion) {
  const latestPath = path.join(releaseDir, 'latest.yml')
  if (!fs.existsSync(latestPath)) {
    throw new Error(`Missing latest.yml in ${releaseDir}`)
  }

  const parsed = parseLatestYml(fs.readFileSync(latestPath, 'utf8'))
  if (!parsed.version) {
    throw new Error('latest.yml is missing version field')
  }
  if (expectedVersion && parsed.version !== expectedVersion) {
    throw new Error(`latest.yml version (${parsed.version}) does not match package.json (${expectedVersion})`)
  }

  const targets = []
  if (parsed.path) {
    targets.push({ name: parsed.path, expectedSha512: parsed.sha512 })
  }
  for (const item of parsed.files) {
    if (!targets.some((t) => t.name === item.url)) {
      targets.push({ name: item.url, expectedSha512: item.sha512 })
    }
  }

  if (targets.length === 0) {
    throw new Error('latest.yml contains no installer file references')
  }

  const verifiedFiles = []
  for (const target of targets) {
    if (!ASCII_FILENAME_RE.test(target.name)) {
      throw new Error(
        `Installer filename "${target.name}" contains non-ASCII or unsafe characters that GitHub Releases will rewrite, breaking electron-updater`
      )
    }
    const fullPath = path.join(releaseDir, target.name)
    if (!fs.existsSync(fullPath)) {
      const present = fs
        .readdirSync(releaseDir)
        .filter((f) => f.endsWith('.exe'))
        .join(', ')
      throw new Error(
        `latest.yml references "${target.name}" but that file does not exist in ${releaseDir} (found .exe: ${present || 'none'})`
      )
    }
    if (target.expectedSha512) {
      const actualSha = sha512Base64(fullPath)
      if (actualSha !== target.expectedSha512) {
        throw new Error(`SHA-512 mismatch for ${target.name}`)
      }
    }
    const stat = fs.statSync(fullPath)
    verifiedFiles.push({ name: target.name, sizeBytes: stat.size })
  }

  return {
    version: parsed.version,
    files: verifiedFiles,
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isMain) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
  const releaseDir = path.resolve(rootDir, process.argv[2] || 'release')
  const result = verifyReleaseDir(releaseDir, pkg.version)
  console.log(`[verify-release] PASSED v${result.version}`)
  for (const f of result.files) {
    console.log(`  - ${f.name} (${(f.sizeBytes / (1024 * 1024)).toFixed(2)} MB) [SHA-512 verified]`)
  }
}
