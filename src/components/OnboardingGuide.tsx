import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  Calculator,
  Check,
  Clock,
  KeyRound,
  Landmark,
  Sparkles,
  X,
} from 'lucide-react'
import type { NavKey } from './Sidebar'

export const ONBOARDING_STORAGE_KEY = 'karo_onboarding_completed_v1'

interface TourStep {
  id: string
  nav?: NavKey
  target?: string
  placement?: 'bottom' | 'right' | 'left' | 'top' | 'center'
  title: string
  description: string
  tips?: string[]
  icon: typeof Clock
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    placement: 'center',
    title: '欢迎来到 Karo 书斋',
    description: '为你打造的一方安静、趁手的私人学习空间。花一分钟，带你快速熟悉这里最常用的功能。',
    icon: Sparkles,
  },
  {
    id: 'timer-studio',
    nav: 'timer',
    target: '[data-tour="timer-studio"]',
    placement: 'bottom',
    title: '打造你的专属自习室',
    description:
      '这里可以切换喜欢的书房场景、自由搭配自然白噪音与纯音乐、一键静音微信等外部消息，或打开置顶悬浮小窗与沉浸全屏。',
    tips: ['多套书房场景', '白噪音 + 纯音乐', '专注勿扰', '按 Esc 退出全屏'],
    icon: Clock,
  },
  {
    id: 'timer-card',
    nav: 'timer',
    target: '[data-tour="timer-card"]',
    placement: 'right',
    title: '按自己的节奏开始专注',
    description:
      '番茄钟按净专注时长计算，暂停会顺延；目标倒计时到点准时结束，适合模考冲刺；自由正向记录连续专注时长，完成后自动计入打卡。',
    tips: ['番茄钟', '目标倒计时', '自由正向', '连续打卡'],
    icon: Clock,
  },
  {
    id: 'twin',
    nav: 'twin',
    target: '[data-tour="twin-portrait"]',
    placement: 'right',
    title: '你的专属二次元学伴',
    description:
      '内置 4 位性格鲜明的二次元伴学伙伴与自定义角色工坊。点击立绘可以戳一戳互动，还能一键切换「剧场模式」、设置专属称呼并用情景按钮随时求骂醒或求哄。',
    tips: ['4 位人设 + OC 工坊', '戳一戳互动', 'Galgame 剧场模式'],
    icon: Sparkles,
  },
  {
    id: 'brain',
    nav: 'brain',
    target: '[data-tour="brain-tabs"]',
    placement: 'bottom',
    title: '学习智脑 · 笔记、资料与闪卡',
    description:
      '写笔记支持实时排版预览与 Ctrl+S 保存；把讲义或文档拖进资料库就能直接带出处提问；易忘考点可以做成翻转闪卡定期复习。',
    tips: ['Ctrl+S 保存笔记', '资料带出处问答', '间隔复习闪卡'],
    icon: Brain,
  },
  {
    id: 'solve',
    nav: 'solve',
    target: '[data-tour="solve-input"]',
    placement: 'right',
    title: 'AI 解题室 · 截图即解',
    description:
      '遇到难题时，在这里直接按 Ctrl+V 粘贴题目截图或输入题干，即可获得清晰的分步解析，并一键收入错题本记录错因。',
    tips: ['Ctrl+V 贴图识题', '分步解析', '一键收进错题本'],
    icon: Calculator,
  },
  {
    id: 'palace',
    nav: 'palace',
    target: '[data-tour="palace-stage"]',
    placement: 'right',
    title: '记忆宫殿 · 空间记忆书房',
    description:
      '点击书房中的任意空位摆放家具，把常忘的笔记、资料或错题放进具体位置。随时点开对应物品即可唤起记忆并打卡复习。',
    tips: ['点击空位摆放', '关联笔记与错题', '空间回忆复习'],
    icon: Landmark,
  },
  {
    id: 'settings',
    nav: 'settings',
    target: '[data-tour="settings-ai"]',
    placement: 'right',
    title: '配置 AI 密钥，开启完整体验',
    description:
      '在这里填入你的大模型 API 密钥即可启用完整的 AI 对话、问答与解题能力。以后想再看一遍引导，随时点击左下角「新手引导」即可。',
    tips: ['本机加密保存', '随时重温引导'],
    icon: KeyRound,
  },
]

interface RectBox {
  top: number
  left: number
  width: number
  height: number
}

interface OnboardingGuideProps {
  open: boolean
  immersive: boolean
  onNavigate: (nav: NavKey) => void
  onFinish: (goTo?: NavKey) => void
}

const WELCOME_PILLS = [
  { icon: Clock, label: '沉浸自习室' },
  { icon: Sparkles, label: 'AI 学伴' },
  { icon: Brain, label: '笔记与闪卡' },
  { icon: Calculator, label: '贴图解题' },
  { icon: Landmark, label: '记忆宫殿' },
]

export function OnboardingGuide({ open, immersive, onNavigate, onFinish }: OnboardingGuideProps) {
  const [stepIndex, setStepIndex] = useState(0)
  const [spotRect, setSpotRect] = useState<RectBox | null>(null)
  const [cardPos, setCardPos] = useState<{ top: number; left: number } | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)

  const step = TOUR_STEPS[stepIndex]
  const isWelcome = stepIndex === 0
  const isLast = stepIndex === TOUR_STEPS.length - 1
  const totalTourSteps = TOUR_STEPS.length - 1

  useEffect(() => {
    if (open) {
      setStepIndex(0)
      setSpotRect(null)
    }
  }, [open])

  const measureTarget = useCallback(() => {
    if (!open || immersive || !step.target) {
      setSpotRect(null)
      return
    }
    const el = document.querySelector<HTMLElement>(step.target)
    if (!el) {
      setSpotRect(null)
      return
    }
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) {
      setSpotRect(null)
      return
    }
    const pad = 8
    setSpotRect({
      top: Math.max(8, rect.top - pad),
      left: Math.max(8, rect.left - pad),
      width: Math.min(window.innerWidth - 16, rect.width + pad * 2),
      height: Math.min(window.innerHeight - 16, rect.height + pad * 2),
    })
  }, [immersive, open, step.target])

  useEffect(() => {
    if (!open || immersive) return
    if (step.nav) {
      onNavigate(step.nav)
    }
    let rafId = 0
    const timer = setTimeout(() => {
      if (step.target) {
        const el = document.querySelector<HTMLElement>(step.target)
        el?.scrollIntoView({ behavior: 'auto', block: 'nearest' })
      }
      rafId = requestAnimationFrame(() => measureTarget())
    }, 60)

    const onResize = () => measureTarget()
    window.addEventListener('resize', onResize)
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', onResize)
    }
  }, [immersive, measureTarget, onNavigate, open, step.nav, step.target])

  useLayoutEffect(() => {
    if (!open || immersive || isWelcome) {
      setCardPos(null)
      return
    }
    const vw = window.innerWidth
    const vh = window.innerHeight
    const cardW = cardRef.current?.offsetWidth || 380
    const cardH = cardRef.current?.offsetHeight || 240
    const gap = 18
    const margin = 18

    if (!spotRect) {
      setCardPos({
        left: Math.round((vw - cardW) / 2),
        top: Math.round((vh - cardH) / 2),
      })
      return
    }

    const candidates: Array<{ side: 'right' | 'bottom' | 'left' | 'top'; fits: boolean; left: number; top: number }> = [
      {
        side: 'right',
        fits: vw - (spotRect.left + spotRect.width) >= cardW + gap + margin,
        left: spotRect.left + spotRect.width + gap,
        top: spotRect.top + Math.min(24, Math.max(0, (spotRect.height - cardH) / 2)),
      },
      {
        side: 'bottom',
        fits: vh - (spotRect.top + spotRect.height) >= cardH + gap + margin,
        left: spotRect.left + (spotRect.width - cardW) / 2,
        top: spotRect.top + spotRect.height + gap,
      },
      {
        side: 'left',
        fits: spotRect.left >= cardW + gap + margin,
        left: spotRect.left - cardW - gap,
        top: spotRect.top + Math.min(24, Math.max(0, (spotRect.height - cardH) / 2)),
      },
      {
        side: 'top',
        fits: spotRect.top >= cardH + gap + margin,
        left: spotRect.left + (spotRect.width - cardW) / 2,
        top: spotRect.top - cardH - gap,
      },
    ]

    const preferred = candidates.find((c) => c.side === step.placement && c.fits)
    const fallbackFit = candidates.find((c) => c.fits)
    const chosen = preferred || fallbackFit

    if (chosen) {
      setCardPos({
        left: Math.round(Math.max(margin, Math.min(vw - cardW - margin, chosen.left))),
        top: Math.round(Math.max(margin, Math.min(vh - cardH - margin, chosen.top))),
      })
    } else {
      // 目标占满视口时停靠右下角，不遮挡主要区域且绝不溢出
      setCardPos({
        left: Math.round(vw - cardW - 24),
        top: Math.round(vh - cardH - 24),
      })
    }
  }, [immersive, isWelcome, open, spotRect, step.placement, stepIndex])

  useEffect(() => {
    if (!open || immersive) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onFinish('timer')
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        if (isLast) {
          onFinish('timer')
        } else {
          setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1))
        }
      } else if (e.key === 'ArrowLeft' && stepIndex > 0) {
        e.preventDefault()
        e.stopPropagation()
        setStepIndex((i) => Math.max(0, i - 1))
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [immersive, isLast, onFinish, open, stepIndex])

  if (!open || immersive) return null

  const StepIcon = step.icon

  // ==================== Step 0：欢迎居中卡片 ====================
  if (isWelcome) {
    return (
      <div className="tour-overlay-center">
        <div className="tour-welcome-card">
          <button
            className="btn btn-ghost btn-sm tour-close-btn"
            title="跳过引导"
            onClick={() => onFinish('timer')}
          >
            <X size={16} />
          </button>

          <div className="brand-mark" style={{ width: 54, height: 54, fontSize: 26, borderRadius: 15 }}>
            K
          </div>

          <h2 className="tour-welcome-title">{step.title}</h2>
          <p className="tour-welcome-desc">{step.description}</p>

          <div className="tour-welcome-pills">
            {WELCOME_PILLS.map(({ icon: Icon, label }) => (
              <div key={label} className="tour-feature-pill">
                <Icon size={14} color="var(--accent)" />
                <span>{label}</span>
              </div>
            ))}
          </div>

          <div className="row" style={{ marginTop: 8, width: '100%', justifyContent: 'center', gap: 12 }}>
            <button className="btn" onClick={() => onFinish('timer')}>
              跳过，直接体验
            </button>
            <button
              className="btn btn-primary"
              style={{ padding: '9px 22px' }}
              onClick={() => setStepIndex(1)}
            >
              开始引导 <ArrowRight size={15} />
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ==================== Steps 1–7：实景高亮聚光灯引导 ====================
  return (
    <div className="tour-layer">
      {/* 透明交互屏蔽层，防止误点底部界面；点击空白处不意外关闭 */}
      <div className="tour-click-shield" />

      {spotRect ? (
        <div
          className="tour-spotlight"
          style={{
            top: spotRect.top,
            left: spotRect.left,
            width: spotRect.width,
            height: spotRect.height,
          }}
        />
      ) : (
        <div className="tour-dim-fallback" />
      )}

      <div
        ref={cardRef}
        className="tour-popover"
        style={
          cardPos
            ? { top: cardPos.top, left: cardPos.left }
            : { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }
        }
      >
        <div className="between" style={{ marginBottom: 10 }}>
          <div className="row" style={{ gap: 8 }}>
            <span className="tour-step-badge">
              <StepIcon size={13} />
              {stepIndex} / {totalTourSteps}
            </span>
          </div>
          <button
            className="btn btn-ghost btn-sm"
            style={{ padding: '3px 6px', fontSize: 12 }}
            onClick={() => onFinish('timer')}
          >
            跳过
          </button>
        </div>

        <h3 className="tour-popover-title">{step.title}</h3>
        <p className="tour-popover-desc">{step.description}</p>

        {step.tips && step.tips.length > 0 && (
          <div className="chips" style={{ marginTop: 10 }}>
            {step.tips.map((tip) => (
              <span key={tip} className="badge badge-gold" style={{ fontSize: 11 }}>
                {tip}
              </span>
            ))}
          </div>
        )}

        <div className="tour-progress-dots">
          {TOUR_STEPS.slice(1).map((s, idx) => (
            <button
              key={s.id}
              className={`tour-dot ${idx + 1 === stepIndex ? 'active' : idx + 1 < stepIndex ? 'done' : ''}`}
              title={s.title}
              onClick={() => setStepIndex(idx + 1)}
            />
          ))}
        </div>

        <div className="between" style={{ marginTop: 14 }}>
          <button
            className="btn btn-sm"
            disabled={stepIndex <= 1}
            onClick={() => setStepIndex((i) => Math.max(1, i - 1))}
          >
            <ArrowLeft size={13} /> 上一步
          </button>

          {isLast ? (
            <div className="row" style={{ gap: 8 }}>
              <button className="btn btn-sm" onClick={() => onFinish('settings')}>
                留在此页配置
              </button>
              <button className="btn btn-primary btn-sm" onClick={() => onFinish('timer')}>
                <Check size={13} /> 开始学习
              </button>
            </div>
          ) : (
            <button
              className="btn btn-primary btn-sm"
              onClick={() => setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1))}
            >
              下一步 <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
