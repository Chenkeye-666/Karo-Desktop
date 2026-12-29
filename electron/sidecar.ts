import { execFile, spawn, ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'

export type DesktopTheme = 'light' | 'cuphead' | 'espresso' | 'twilight' | 'matcha' | 'obsidian' | 'dark'

export interface DesktopSettings {
  llmApiKey: string
  llmBaseUrl: string
  llmModel: string
  visionApiKey: string
  visionBaseUrl: string
  visionModel: string
  aiDailyQuota: number
  ocrDailyQuota: number
  autoLoginPhone: string
  theme: DesktopTheme
  closeToTray: boolean
  focusSceneId: string
  focusAutoImmersive: boolean
  focusAutoDnd: boolean
  focusAmbientId: string
  focusAmbientVolume: number
  focusMusicVolume: number
  subjects: string[]
}

export const DEFAULT_SUBJECTS: string[] = [
  '数学',
  '英语',
  '政治',
  '专业课',
  '物理',
  '化学',
  '编程',
]

export const DEFAULT_SETTINGS: DesktopSettings = {
  llmApiKey: '',
  llmBaseUrl: 'https://api.deepseek.com/v1',
  llmModel: 'deepseek-chat',
  visionApiKey: '',
  visionBaseUrl: '',
  visionModel: '',
  aiDailyQuota: 200,
  ocrDailyQuota: 50,
  autoLoginPhone: '13800000001',
  theme: 'espresso',
  closeToTray: false,
  focusSceneId: 'sanctuary',
  focusAutoImmersive: false,
  focusAutoDnd: false,
  focusAmbientId: 'none',
  focusAmbientVolume: 0.45,
  focusMusicVolume: 0.5,
  subjects: [...DEFAULT_SUBJECTS],
}

export interface SidecarStatus {
  running: boolean
  port: number
  apiBaseUrl: string
  healthUrl: string
  dbPath: string
  uploadDir: string
  pythonPath: string
  lastError: string | null
  logs: string[]
}

function findFreePort(preferredPort = 15080): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', () => {
      const fallback = net.createServer()
      fallback.unref()
      fallback.on('error', reject)
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address()
        const port = typeof addr === 'object' && addr ? addr.port : 15081
        fallback.close(() => resolve(port))
      })
    })
    server.listen(preferredPort, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : preferredPort
      server.close(() => resolve(port))
    })
  })
}

function httpGetOk(url: string, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
  })
}

function killProcessTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      // Windows venv python.exe 是 launcher stub，会再派生真实 python 子进程；必须用 taskkill /T /F 杀整棵树
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {
        resolve()
      })
      return
    }
    try {
      process.kill(-pid, 'SIGTERM')
    } catch {
      try {
        process.kill(pid, 'SIGTERM')
      } catch {
        // ignore
      }
    }
    resolve()
  })
}

export interface FlaskSidecarOptions {
  isPackaged?: boolean
  resourcesRoot?: string
}

export class FlaskSidecar {
  private proc: ChildProcess | null = null
  private port = 15080
  private lastError: string | null = null
  private logs: string[] = []
  private readonly isPackaged: boolean
  private readonly backendDir: string
  private readonly launchCwd: string
  private readonly launchArgs: string[]
  private readonly dataDir: string
  private readonly dbPath: string
  private readonly uploadDir: string
  private readonly pythonPath: string

  constructor(projectRoot: string, userDataDir: string, options?: FlaskSidecarOptions) {
    this.isPackaged = Boolean(options?.isPackaged)
    this.backendDir = path.join(projectRoot, 'backend')
    this.dataDir = path.join(userDataDir, 'data')
    this.dbPath = path.join(this.dataDir, 'karo.db')
    this.uploadDir = path.join(userDataDir, 'uploads')

    const resourcesRoot = options?.resourcesRoot ?? projectRoot
    const bundledExeName = process.platform === 'win32' ? 'xingye-backend.exe' : 'xingye-backend'
    const bundledExe = path.join(resourcesRoot, 'backend', bundledExeName)

    if (this.isPackaged || fs.existsSync(bundledExe)) {
      this.pythonPath = bundledExe
      this.launchArgs = []
      this.launchCwd = path.dirname(bundledExe)
    } else {
      const winVenv = path.join(this.backendDir, '.venv', 'Scripts', 'python.exe')
      const nixVenv = path.join(this.backendDir, '.venv', 'bin', 'python')
      if (fs.existsSync(winVenv)) {
        this.pythonPath = winVenv
      } else if (fs.existsSync(nixVenv)) {
        this.pythonPath = nixVenv
      } else {
        this.pythonPath = process.platform === 'win32' ? 'python' : 'python3'
      }
      this.launchArgs = ['run.py']
      this.launchCwd = this.backendDir
    }
  }

  private pushLog(line: string) {
    const trimmed = line.trimEnd()
    if (!trimmed) return
    this.logs.push(trimmed)
    if (this.logs.length > 200) {
      this.logs.splice(0, this.logs.length - 200)
    }
  }

  public getStatus(): SidecarStatus {
    return {
      running: Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null),
      port: this.port,
      apiBaseUrl: `http://127.0.0.1:${this.port}/api/v1`,
      healthUrl: `http://127.0.0.1:${this.port}/healthz`,
      dbPath: this.dbPath,
      uploadDir: this.uploadDir,
      pythonPath: this.pythonPath,
      lastError: this.lastError,
      logs: [...this.logs.slice(-60)],
    }
  }

  public async start(settings: DesktopSettings): Promise<SidecarStatus> {
    await this.stop()
    fs.mkdirSync(this.dataDir, { recursive: true })
    fs.mkdirSync(this.uploadDir, { recursive: true })

    this.port = await findFreePort(15080)
    this.lastError = null
    this.pushLog(`[sidecar] starting Flask on 127.0.0.1:${this.port}`)

    const sqliteUri = `sqlite:///${this.dbPath.replace(/\\/g, '/')}`
    const hasVision = Boolean(settings.visionModel.trim() || settings.visionApiKey.trim())
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      APP_ENV: 'development',
      CREATE_ALL: '1',
      HOST: '127.0.0.1',
      PORT: String(this.port),
      FLASK_DEBUG: '0',
      PYTHONUNBUFFERED: '1',
      PYTHONIOENCODING: 'utf-8',
      DATABASE_URL: sqliteUri,
      UPLOAD_DIR: this.uploadDir,
      LLM_API_KEY: settings.llmApiKey.trim(),
      LLM_BASE_URL: (settings.llmBaseUrl || DEFAULT_SETTINGS.llmBaseUrl).trim(),
      LLM_MODEL: (settings.llmModel || DEFAULT_SETTINGS.llmModel).trim(),
      VISION_API_KEY: settings.visionApiKey.trim(),
      VISION_BASE_URL: settings.visionBaseUrl.trim(),
      VISION_MODEL: settings.visionModel.trim(),
      OCR_PROVIDER: hasVision ? 'vision' : 'mock',
      AI_DAILY_QUOTA_PER_USER: String(Math.max(10, settings.aiDailyQuota || 200)),
      OCR_DAILY_QUOTA_PER_USER: String(Math.max(5, settings.ocrDailyQuota || 50)),
    }

    if (this.isPackaged && !fs.existsSync(this.pythonPath)) {
      this.lastError = `未找到内置后端服务文件：${this.pythonPath}`
      this.pushLog(`[error] ${this.lastError}`)
      return this.getStatus()
    }

    const child = spawn(this.pythonPath, this.launchArgs, {
      cwd: this.launchCwd,
      env,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    this.proc = child

    child.stdout?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        this.pushLog(`[stdout] ${line}`)
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        this.pushLog(`[stderr] ${line}`)
      }
    })
    child.on('error', (err) => {
      this.lastError = `启动后端进程失败: ${err.message}`
      this.pushLog(`[error] ${this.lastError}`)
    })
    child.on('exit', (code, signal) => {
      this.pushLog(`[sidecar] exited (code=${code}, signal=${signal})`)
      if (this.proc === child) {
        this.proc = null
      }
    })

    const healthUrl = `http://127.0.0.1:${this.port}/healthz`
    const deadline = Date.now() + 25_000
    while (Date.now() < deadline) {
      if (!this.proc || this.proc.exitCode !== null) {
        this.lastError = this.lastError || '内置 Flask 后端意外退出，请查看后端日志'
        break
      }
      if (await httpGetOk(healthUrl)) {
        this.pushLog(`[sidecar] healthy at ${healthUrl}`)
        return this.getStatus()
      }
      await new Promise((r) => setTimeout(r, 250))
    }

    if (!this.lastError) {
      this.lastError = '等待内置后端 /healthz 超时（25 秒）'
    }
    return this.getStatus()
  }

  public async stop(): Promise<void> {
    const child = this.proc
    this.proc = null
    if (!child || child.exitCode !== null || !child.pid) return

    const pid = child.pid
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => resolve(), 3500)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      void killProcessTree(pid)
    })
  }
}
