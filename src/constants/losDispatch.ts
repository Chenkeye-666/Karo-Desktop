import type { LosSignal, LosSignalModule } from '../types/api'

export const LOS_DISPATCH_EVENT = 'xingye:los-dispatch'
export const LOS_REFRESH_EVENT = 'xingye:los-refresh-request'

export interface LosDispatchDetail {
  signal: LosSignal
  targetModule: LosSignalModule
}

export function emitLosDispatch(signal: LosSignal) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<LosDispatchDetail>(LOS_DISPATCH_EVENT, {
      detail: {
        signal,
        targetModule: signal.target_module,
      },
    })
  )
}

export function requestLosRefresh(options?: { useAi?: boolean; silent?: boolean }) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<{ useAi?: boolean; silent?: boolean }>(LOS_REFRESH_EVENT, {
      detail: options || {},
    })
  )
}

export const LOS_MODULE_META: Record<
  LosSignalModule,
  { label: string; shortLabel: string; accentVar: string }
> = {
  timer: { label: '专注圣殿', shortLabel: '专注', accentVar: 'var(--accent)' },
  brain: { label: '学习智脑', shortLabel: '闪卡', accentVar: 'var(--teal)' },
  solve: { label: 'AI 解题室', shortLabel: '错题', accentVar: 'var(--warning)' },
  palace: { label: '记忆宫殿', shortLabel: '宫殿', accentVar: 'var(--indigo)' },
  twin: { label: 'AI 学伴', shortLabel: '陪伴', accentVar: 'var(--accent)' },
}

export function formatSuppressionHint(reason: string | null | undefined, dailyLimit = 10): string {
  switch (reason) {
    case 'push_disabled':
      return '智能学习建议已在「设置 → 隐私与数据」中暂停'
    case 'emotion_crushed':
      return '检测到你最近有些疲惫，已自动收起高压催题提醒，先缓一缓再出发'
    case 'daily_limit':
      return `今日 ${dailyLimit} 条建议配额已送达完毕，专心推进手头内容就好`
    case 'cooldown':
      return '近期已收起或延后的建议正在冷却中，稍后再来帮你巡检'
    default:
      return ''
  }
}
