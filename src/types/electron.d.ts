import type { KaroDesktopBridge } from '../../electron/preload'

declare global {
  interface Window {
    karoDesktop?: KaroDesktopBridge
  }
}

export {}
