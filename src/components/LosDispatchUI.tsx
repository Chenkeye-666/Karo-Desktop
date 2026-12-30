import {
  ArrowRight,
  Brain,
  Calculator,
  Clock,
  HeartHandshake,
  Landmark,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TimerReset,
  X,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { formatSuppressionHint, LOS_MODULE_META } from '../constants/losDispatch'
import { SPRING_POP, TRANSITION_COLLAPSE } from '../constants/motion'
import type {
  LosAdoptionStats,
  LosFeedbackAction,
  LosGuardrailState,
  LosPreferenceProfile,
  LosSignal,
  LosSignalModule,
} from '../types/api'

function renderModuleIcon(mod: LosSignalModule, size = 12) {
  switch (mod) {
    case 'timer':
      return <Clock size={size} />
    case 'brain':
      return <Brain size={size} />
    case 'solve':
      return <Calculator size={size} />
    case 'palace':
      return <Landmark size={size} />
    case 'twin':
      return <Sparkles size={size} />
  }
}

export interface CompanionBrief {
  name: string
  portrait: string
  /** 小尺寸圆形头像优先源（256×256 脸部近景） */
  avatar?: string
  accent: string
  style?: string
}

interface LosDispatchCardProps {
  signals: LosSignal[]
  guardrail: LosGuardrailState | null
  adoption: LosAdoptionStats | null
  preference?: LosPreferenceProfile | null
  busy: boolean
  companion: CompanionBrief
  onRefresh: () => void
  onExecute: (signal: LosSignal) => void
  onFeedback: (signal: LosSignal, action: Exclude<LosFeedbackAction, 'accepted'>) => void
  onOpenSettings?: () => void
  /** 嵌入到外部标签容器时隐藏外层卡片框与重复刷新按钮 */
  embedded?: boolean
}

/**
 * 专注圣殿右侧主调度卡：展示 LOS-03/04/05/06/07 跨模块智能建议、情绪护栏、偏好权重自学习与一键直达执行。
 */
export function LosDispatchCard({
  signals,
  guardrail,
  adoption,
  preference = null,
  busy,
  companion,
  onRefresh,
  onExecute,
  onFeedback,
  onOpenSettings,
  embedded = false,
}: LosDispatchCardProps) {
  const pushDisabled = guardrail?.push_enabled === false
  const emotionGuard = Boolean(guardrail?.emotion_guard_active)
  const hasAiSignal = signals.some((s) => s.ai_enhanced)
  const hasEnoughAdoptionSample = Boolean(adoption && adoption.total_feedback >= 3)
  const dailyUsed = guardrail?.daily_generated ?? 0
  const dailyLimit = guardrail?.daily_limit ?? 10
  const suppressHint = formatSuppressionHint(guardrail?.suppressed_reason, dailyLimit)

  return (
    <div
      className={embedded ? 'los-dispatch-card is-embedded' : 'card los-dispatch-card'}
      style={embedded ? undefined : { padding: '16px 18px' }}
    >
      <div className="between" style={{ gap: 8, marginBottom: 10 }}>
        <div className="row" style={{ gap: 9, minWidth: 0 }}>
          <img
            src={companion.avatar || companion.portrait}
            alt={companion.name}
            className="los-companion-avatar"
            style={{ borderColor: companion.accent }}
          />
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 13.5 }}>{embedded ? `${companion.name} · 智能调度` : '今日学习建议'}</strong>
              {emotionGuard ? (
                <span className="badge badge-success" style={{ fontSize: 10.5, padding: '1.5px 7px' }}>
                  <HeartHandshake size={11} /> 轻柔保护
                </span>
              ) : hasAiSignal ? (
                <span className="badge badge-gold" style={{ fontSize: 10.5, padding: '1.5px 7px' }}>
                  <Sparkles size={10} /> AI 规划
                </span>
              ) : null}
            </div>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 1 }}>
              {embedded ? '联动全站 5 大空间' : `${companion.name} · 联动全站 5 大空间`}
              {hasEnoughAdoptionSample && adoption
                ? ` · 采纳率 ${Math.round(adoption.acceptance_rate * 100)}%`
                : ` · 今日 ${dailyUsed}/${dailyLimit}`}
            </div>
          </div>
        </div>

        {!embedded && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={onRefresh}
            title="重新结合 5 大模块进度与当前心境评估建议"
          >
            <RefreshCw size={12} className={busy ? 'spin' : undefined} />
            {busy ? '评估中…' : '刷新'}
          </button>
        )}
      </div>

      {emotionGuard && !pushDisabled && (
        <div className="los-guard-banner">
          <ShieldCheck size={14} color="var(--teal)" style={{ flexShrink: 0 }} />
          <span>检测到近期有些疲惫，已自动收起高压催题提醒，只保留轻松的陪伴与热身选项。</span>
        </div>
      )}

      {!pushDisabled && preference?.active && preference.summary && (
        <div className="los-pref-strip" title="已根据你的近 30 天采纳/忽略反馈与番茄完成率自动调节建议优先级">
          <Sparkles size={11} color="var(--accent)" style={{ flexShrink: 0 }} />
          <span>偏好自学习：{preference.summary}</span>
        </div>
      )}

      {pushDisabled ? (
        <div className="los-empty-row">
          <span className="muted" style={{ fontSize: 12 }}>
            智能建议已在「隐私与数据」中关闭
          </span>
          {onOpenSettings && (
            <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
              去开启
            </button>
          )}
        </div>
      ) : signals.length === 0 ? (
        <div className="los-empty-row">
          <span className="muted" style={{ fontSize: 12, lineHeight: 1.55 }}>
            {suppressHint || '当前学习节奏很稳，暂无积压待办；专注、刷卡或解题后可随时点刷新重估。'}
          </span>
        </div>
      ) : (
        <div className="col" style={{ gap: 9 }}>
          <AnimatePresence initial={false} mode="popLayout">
            {signals.map((sig) => {
              const modMeta = LOS_MODULE_META[sig.target_module] || LOS_MODULE_META.timer
              const isGentle = Boolean(sig.action_payload?.gentle)
              return (
                <motion.div
                  key={sig.id}
                  layout
                  initial={{ opacity: 0, y: 8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, x: 18, scale: 0.96 }}
                  transition={SPRING_POP}
                  className={`los-signal-item ${isGentle ? 'is-gentle' : ''}`}
                >
                  <div className="between" style={{ gap: 6, marginBottom: 4 }}>
                    <span
                      className="los-module-tag"
                      style={{ color: modMeta.accentVar }}
                    >
                      {renderModuleIcon(sig.target_module, 11)}
                      {modMeta.shortLabel}
                    </span>
                    <div className="row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="los-icon-action"
                        title="延后 2 小时再提醒"
                        onClick={() => onFeedback(sig, 'snoozed')}
                      >
                        <TimerReset size={11} /> 稍后
                      </button>
                      <button
                        type="button"
                        className="los-icon-action"
                        title="12 小时内不再重复此类建议"
                        onClick={() => onFeedback(sig, 'dismissed')}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>

                  <div className="los-signal-title">{sig.title}</div>
                  <div className="los-signal-reason">{sig.reason}</div>

                  <div className="between" style={{ marginTop: 8, gap: 8 }}>
                    <span className="muted" style={{ fontSize: 11 }}>
                      {sig.ai_enhanced ? `${companion.name} 为你定制` : `联动 · ${modMeta.label}`}
                    </span>
                    <button
                      type="button"
                      className={`btn btn-sm ${isGentle ? 'btn-teal' : 'btn-primary'}`}
                      onClick={() => onExecute(sig)}
                    >
                      {sig.action_label || '立刻前往'}
                      <ArrowRight size={12} />
                    </button>
                  </div>
                </motion.div>
              )
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}

interface LosModuleBannerProps {
  signal: LosSignal | null
  companion: CompanionBrief
  onExecute: (signal: LosSignal) => void
  onFeedback: (signal: LosSignal, action: Exclude<LosFeedbackAction, 'accepted'>) => void
}

/**
 * 各子空间（智脑 / 解题室 / 记忆宫殿 / AI 学伴）顶部轻提示联动条：
 * 仅在存在指向本模块的待处理 LOS 建议时优雅滑入，零多余占位。
 */
export function LosModuleBanner({
  signal,
  companion,
  onExecute,
  onFeedback,
}: LosModuleBannerProps) {
  return (
    <AnimatePresence initial={false}>
      {signal && (
        <motion.div
          key={`los-banner-${signal.id}`}
          initial={{ opacity: 0, height: 0, marginBottom: 0 }}
          animate={{ opacity: 1, height: 'auto', marginBottom: 12 }}
          exit={{ opacity: 0, height: 0, marginBottom: 0 }}
          transition={TRANSITION_COLLAPSE}
          style={{ overflow: 'hidden', flexShrink: 0 }}
        >
          <div className={`los-module-banner ${signal.action_payload?.gentle ? 'is-gentle' : ''}`}>
            <img
              src={companion.avatar || companion.portrait}
              alt={companion.name}
              className="los-companion-avatar sm"
              style={{ borderColor: companion.accent }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="badge badge-gold" style={{ fontSize: 10.5, padding: '1px 6px' }}>
                  <Sparkles size={10} /> {companion.name}的小建议
                </span>
                <strong style={{ fontSize: 13 }}>{signal.title}</strong>
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 2, lineHeight: 1.45 }}>
                {signal.reason}
              </div>
            </div>
            <div className="row" style={{ gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className={`btn btn-sm ${signal.action_payload?.gentle ? 'btn-teal' : 'btn-primary'}`}
                onClick={() => onExecute(signal)}
              >
                {signal.action_label || '立刻去做'} <ArrowRight size={12} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ padding: '4px 7px', fontSize: 11.5 }}
                title="延后 2 小时提醒"
                onClick={() => onFeedback(signal, 'snoozed')}
              >
                稍后
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ padding: '4px 6px' }}
                title="12 小时内不再提醒"
                onClick={() => onFeedback(signal, 'dismissed')}
              >
                <X size={13} />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
