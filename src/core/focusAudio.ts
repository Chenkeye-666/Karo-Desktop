/**
 * 真实自然白噪音 & 专注纯音乐双轨平滑淡入淡出播放器（参考 MIT 开源项目 DeskSill）。
 * 两轨独立控制音量，互不干扰，支持自然环境音与纯音乐叠加混音。
 */
export class SmoothAudioChannel {
  private audio: HTMLAudioElement | null = null
  private currentUrl: string | null = null
  private targetVolume = 0.5
  private fadeTimer: ReturnType<typeof setInterval> | null = null
  private playToken = 0
  private readonly loop: boolean
  private onEnded?: () => void
  private onError?: (msg: string) => void

  constructor(options?: { loop?: boolean; onEnded?: () => void; onError?: (msg: string) => void }) {
    this.loop = options?.loop ?? true
    this.onEnded = options?.onEnded
    this.onError = options?.onError
  }

  public setCallbacks(cbs: { onEnded?: () => void; onError?: (msg: string) => void }) {
    this.onEnded = cbs.onEnded
    this.onError = cbs.onError
  }

  private cancelFade() {
    if (this.fadeTimer !== null) {
      clearInterval(this.fadeTimer)
      this.fadeTimer = null
    }
  }

  private fadeTo(audio: HTMLAudioElement, toVol: number, ms: number, onDone?: () => void) {
    this.cancelFade()
    const from = audio.volume
    const target = Math.max(0, Math.min(1, toVol))
    if (ms <= 0 || Math.abs(target - from) < 0.005) {
      audio.volume = target
      onDone?.()
      return
    }
    const start = Date.now()
    this.fadeTimer = setInterval(() => {
      const p = Math.min(1, (Date.now() - start) / ms)
      audio.volume = Math.max(0, Math.min(1, from + (target - from) * p))
      if (p >= 1) {
        this.cancelFade()
        onDone?.()
      }
    }, 25)
  }

  public play(url: string | null, volume?: number) {
    if (typeof volume === 'number') {
      this.targetVolume = Math.max(0, Math.min(1, volume))
    }
    if (!url) {
      this.stop(220)
      return
    }

    if (this.audio && this.currentUrl === url) {
      if (this.audio.paused) {
        const audio = this.audio
        const token = ++this.playToken
        audio.volume = 0
        void audio
          .play()
          .then(() => {
            if (this.audio === audio && this.playToken === token) {
              this.fadeTo(audio, this.targetVolume, 400)
            }
          })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : '音频播放失败'
            if ((err as { name?: string })?.name !== 'AbortError') this.onError?.(msg)
          })
      } else {
        this.fadeTo(this.audio, this.targetVolume, 160)
      }
      return
    }

    this.stopImmediate()
    const token = ++this.playToken
    const audio = new Audio(url)
    audio.loop = this.loop
    audio.preload = 'auto'
    audio.volume = 0
    audio.addEventListener('ended', () => {
      if (this.audio === audio && !this.loop) {
        this.onEnded?.()
      }
    })
    audio.addEventListener('error', () => {
      if (this.audio === audio && this.playToken === token) {
        this.onError?.('音频文件加载失败，请检查本地资源')
      }
    })

    this.audio = audio
    this.currentUrl = url
    void audio
      .play()
      .then(() => {
        if (this.audio !== audio || this.playToken !== token) {
          audio.pause()
          audio.src = ''
          return
        }
        this.fadeTo(audio, this.targetVolume, 450)
      })
      .catch((err: unknown) => {
        if (this.audio !== audio || this.playToken !== token) return
        if ((err as { name?: string })?.name === 'AbortError') return
        this.onError?.(err instanceof Error ? err.message : '音频无法播放')
      })
  }

  public pause() {
    if (!this.audio || this.audio.paused) return
    const audio = this.audio
    this.fadeTo(audio, 0, 180, () => {
      audio.pause()
    })
  }

  public setVolume(volume: number) {
    this.targetVolume = Math.max(0, Math.min(1, volume))
    if (this.audio && !this.audio.paused) {
      this.fadeTo(this.audio, this.targetVolume, 120)
    }
  }

  public stop(fadeMs = 220) {
    this.playToken++
    const audio = this.audio
    this.audio = null
    this.currentUrl = null
    this.cancelFade()
    if (!audio) return
    if (fadeMs <= 0 || audio.volume < 0.005) {
      audio.pause()
      audio.src = ''
      return
    }
    const from = audio.volume
    const start = Date.now()
    const t = setInterval(() => {
      const p = Math.min(1, (Date.now() - start) / fadeMs)
      audio.volume = Math.max(0, from * (1 - p))
      if (p >= 1) {
        clearInterval(t)
        audio.pause()
        audio.src = ''
      }
    }, 25)
  }

  public stopImmediate() {
    this.playToken++
    this.cancelFade()
    if (this.audio) {
      this.audio.pause()
      this.audio.src = ''
      this.audio = null
    }
    this.currentUrl = null
  }
}

export const ambientAudio = new SmoothAudioChannel({ loop: true })
export const musicAudio = new SmoothAudioChannel({ loop: false })
