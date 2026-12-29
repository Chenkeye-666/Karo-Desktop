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
  Palette,
  Sparkles,
  X,
} from 'lucide-react'
import { XingyeAppIcon } from './BrandLogo'
import type { NavKey } from './Sidebar'

export const ONBOARDING_STORAGE_KEY = 'karo_onboarding_completed_v1'

export interface TourStep {
  id: string
  module: NavKey | 'welcome'
  moduleLabel: string
  nav?: NavKey
  target?: string
  fallbackTarget?: string
  placement?: 'bottom' | 'right' | 'left' | 'top' | 'center'
  title: string
  description: string
  tips?: string[]
  icon: typeof Clock
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    module: 'welcome',
    moduleLabel: '总览',
    placement: 'center',
    title: '欢迎来到星页',
    description:
      '为你打造的一方安静、趁手的私人学习空间。你可以从头逛完全站 6 大空间，或直接点击下方任意模块直达查看。',
    icon: Sparkles,
  },
  // ==================== 1. 专注圣殿 ====================
  {
    id: 'timer-studio',
    module: 'timer',
    moduleLabel: '专注圣殿',
    nav: 'timer',
    target: '[data-tour="timer-studio"]',
    fallbackTarget: '[data-tour="nav-timer"]',
    placement: 'bottom',
    title: '打造你的专属自习室',
    description:
      '这里可以切换喜欢的静态/动态书房场景、自由混搭自然白噪音与纯音乐、一键静音微信等外部消息，或打开置顶悬浮小窗与沉浸全屏。',
    tips: ['多套书房场景', '白噪音 + 纯音乐', '专注勿扰', '按 Esc 退出全屏'],
    icon: Clock,
  },
  {
    id: 'timer-card',
    module: 'timer',
    moduleLabel: '专注圣殿',
    nav: 'timer',
    target: '[data-tour="timer-card"]',
    fallbackTarget: '[data-tour="timer-studio"]',
    placement: 'right',
    title: '按自己的节奏开始专注',
    description:
      '番茄钟按净专注时长计算，暂停会顺延；目标倒计时到点准时结束，适合模考冲刺；自由正向记录连续专注时长，完成后自动累计足迹与连签打卡。',
    tips: ['番茄钟', '目标倒计时', '自由正向', '连续打卡'],
    icon: Clock,
  },
  // ==================== 2. AI 学伴 ====================
  {
    id: 'twin-portrait',
    module: 'twin',
    moduleLabel: 'AI 学伴',
    nav: 'twin',
    target: '[data-tour="twin-portrait"]',
    fallbackTarget: '[data-tour="nav-twin"]',
    placement: 'right',
    title: '动态二次元学伴与多角色工坊',
    description:
      '内置 4 位性格鲜明的动态循环立绘学伴（支持 MP4/GIF），也可自由创建并随时修改多个自定义角色。点击立绘即可戳一戳互动，每位学伴拥有完全独立的羁绊值与聊天记录。',
    tips: ['4 位动态立绘学伴', '多自定义 OC 工坊', '戳一戳互动', '独立羁绊不串人设'],
    icon: Sparkles,
  },
  {
    id: 'twin-chat',
    module: 'twin',
    moduleLabel: 'AI 学伴',
    nav: 'twin',
    target: '[data-tour="twin-chat"]',
    fallbackTarget: '[data-tour="twin-portrait"]',
    placement: 'left',
    title: '剧场模式、情绪状态与跨角色学习记忆',
    description:
      '右上角可一键切入全屏「Galgame 剧场模式」或自定义专属称呼；用下方情景按钮随时求骂醒或求安慰（点情绪徽章即可清除状态），左侧长期记忆会跨学伴共享你的学习进度与薄弱点。',
    tips: ['Galgame 剧场模式', '情景快捷词', '情绪徽章可清除', '共享学习记忆'],
    icon: Sparkles,
  },
  // ==================== 3. 学习智脑 ====================
  {
    id: 'brain-tabs',
    module: 'brain',
    moduleLabel: '学习智脑',
    nav: 'brain',
    target: '[data-tour="brain-tabs"]',
    fallbackTarget: '[data-tour="nav-brain"]',
    placement: 'bottom',
    title: '六合一知识库 · 笔记、资料、闪卡与星图',
    description:
      '顶部一键切换 6 大视图：笔记工坊、PDF/文档资料库、学伴带出处陪读（RAG）、SM-2 间隔重复 3D 翻转闪卡、知识星图与学习日记，沉淀你所有的学习资产。',
    tips: ['资料带出处问答', 'SM-2 间隔闪卡', '知识星图', 'AI 学习日记复盘'],
    icon: Brain,
  },
  {
    id: 'brain-editor',
    module: 'brain',
    moduleLabel: '学习智脑',
    nav: 'brain',
    target: '[data-tour="brain-editor"]',
    fallbackTarget: '[data-tour="brain-tabs"]',
    placement: 'left',
    title: '划词秒出闪卡与 AI 费曼复盘',
    description:
      '写笔记支持 Markdown 与公式双栏实时预览（Ctrl+S 保存）；在预览区用鼠标直接划选重点，即可一键「生成闪卡」或「让学伴讲透」，还能让 AI 一键总结今日学习日记。',
    tips: ['Ctrl+S 快捷保存', '划词生成闪卡', '划词问学伴', 'AI 一键复盘'],
    icon: Brain,
  },
  // ==================== 4. AI 解题室 ====================
  {
    id: 'solve-input',
    module: 'solve',
    moduleLabel: 'AI 解题室',
    nav: 'solve',
    target: '[data-tour="solve-input"]',
    fallbackTarget: '[data-tour="solve-header"]',
    placement: 'right',
    title: '全局截屏识题与贴图即解',
    description:
      '无论你在看网页、PDF 还是写代码，随时按全局快捷键 Ctrl+Shift+Q 直接框选题目或报错栈自动识题；也可以在输入区按 Ctrl+V 粘贴截图或手打题干。',
    tips: ['Ctrl+Shift+Q 全局截屏', 'Ctrl+V 贴图识题', '支持数学公式与代码报错'],
    icon: Calculator,
  },
  {
    id: 'solve-stage',
    module: 'solve',
    moduleLabel: 'AI 解题室',
    nav: 'solve',
    target: '[data-tour="solve-stage"]',
    fallbackTarget: '[data-tour="solve-header"]',
    placement: 'left',
    title: '苏格拉底引导与错题变式验收',
    description:
      '不想直接看剧透？切「引导模式」让学伴分 3 步给破题线索，也能随时切「完整推导」看分步全解。收入错题本后支持 AI 生成同类变式题训练，还能一键转存闪卡。',
    tips: ['3 步苏格拉底线索', '完整分步推导', '错题同类变式题', '一键转存闪卡'],
    icon: Calculator,
  },
  // ==================== 5. 记忆宫殿 ====================
  {
    id: 'palace-rooms',
    module: 'palace',
    moduleLabel: '记忆宫殿',
    nav: 'palace',
    target: '[data-tour="palace-rooms"]',
    fallbackTarget: '[data-tour="nav-palace"]',
    placement: 'bottom',
    title: '4 间独立 2.5D 手绘主题书房',
    description:
      '星夜藏书室、午后宣纸书斋、雪夜暖木屋、茶杯绘本屋各自是独立房间，每间可摆 20 件家具（总计 80 件）。可自定义每间房的学科别名，选中家具还能连同柜内藏书一键跨房搬家。',
    tips: ['4 间独立房间', '自定义房间别名', '带书一键跨房搬家', '全宫殿唯一成就摆件'],
    icon: Landmark,
  },
  {
    id: 'palace-stage',
    module: 'palace',
    moduleLabel: '记忆宫殿',
    nav: 'palace',
    target: '[data-tour="palace-stage"]',
    fallbackTarget: '[data-tour="palace-rooms"]',
    placement: 'right',
    title: '真书入真柜 · 沉浸入室与全宫殿漫步',
    description:
      '点空地摆放家具、按住直接拖拽挪位；双击书架放入最多 12 本笔记/资料/错题并翻开实木双页阅读器；双击落地灯实体开关灯。支持滚轮 260% 推拉镜头、全屏「沉浸进入书房」与「全宫殿漫步」跨房复习！',
    tips: ['双击书架放真书', '双击台灯开关灯', '滚轮推拉 / 沉浸入室', '全宫殿跨房漫步'],
    icon: Landmark,
  },
  // ==================== 6. 主题色盘与设置 ====================
  {
    id: 'sidebar-theme',
    module: 'settings',
    moduleLabel: '外观与设置',
    nav: 'settings',
    target: '[data-tour="sidebar-theme"]',
    fallbackTarget: '[data-tour="nav-settings"]',
    placement: 'right',
    title: '6 套精选外观主题色盘',
    description:
      '随时点击左下角主题按钮展开色盘实时换肤：2 套日间绘本（浅色宣纸 / 茶杯复古绘本）+ 4 套夜间氛围（暖咖书斋夜 / 暮紫星穹 / 墨松夜林 / 极简曜石磨砂），挑你最舒服的书房光感。',
    tips: ['浅色宣纸', '茶杯复古绘本', '4 套精选夜间主题', '即时预览'],
    icon: Palette,
  },
  {
    id: 'settings-ai',
    module: 'settings',
    moduleLabel: '外观与设置',
    nav: 'settings',
    target: '[data-tour="settings-ai"]',
    fallbackTarget: '[data-tour="nav-settings"]',
    placement: 'right',
    title: '配置 AI 密钥与个性化学习画像',
    description:
      '在此填入本机加密保存的 API 密钥即可解锁全部 AI 对话、陪读与解题能力；顶部还能进入「学习画像」填问卷定制你的学习档案。以后想复习某页玩法，随时点左下角「新手引导」即可！',
    tips: ['本机加密保存', '学习画像问卷', '支持分模块重温引导'],
    icon: KeyRound,
  },
]

export const TOUR_MODULES: Array<{
  nav: NavKey
  label: string
  subtitle: string
  icon: typeof Clock
  firstStepIndex: number
}> = [
  { nav: 'timer', label: '专注圣殿', subtitle: '场景 · 白噪音 · 番茄钟', icon: Clock, firstStepIndex: 1 },
  { nav: 'twin', label: 'AI 学伴', subtitle: '动态立绘 · 剧场 · 独立羁绊', icon: Sparkles, firstStepIndex: 3 },
  { nav: 'brain', label: '学习智脑', subtitle: '笔记 · 划词闪卡 · 陪读', icon: Brain, firstStepIndex: 5 },
  { nav: 'solve', label: 'AI 解题室', subtitle: '截屏识题 · 引导 · 变式题', icon: Calculator, firstStepIndex: 7 },
  { nav: 'palace', label: '记忆宫殿', subtitle: '4 间 2.5D 房 · 真书入柜', icon: Landmark, firstStepIndex: 9 },
  { nav: 'settings', label: '外观与设置', subtitle: '6 套主题 · 密钥 · 画像', icon: Palette, firstStepIndex: 11 },
]

export function getFirstTourStepForNav(nav: NavKey): number {
  const found = TOUR_MODULES.find((m) => m.nav === nav)
  return found ? found.firstStepIndex : 1
}

interface RectBox {
  top: number
  left: number
  width: number
  height: number
}

interface OnboardingGuideProps {
  open: boolean
  immersive: boolean
  currentNav: NavKey
  onNavigate: (nav: NavKey) => void
  onFinish: (goTo?: NavKey) => void
}

function queryVisibleRect(selector?: string): RectBox | null {
  if (!selector) return null
  const el = document.querySelector<HTMLElement>(selector)
  if (!el) return null
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  const pad = 8
  return {
    top: Math.max(8, rect.top - pad),
    left: Math.max(8, rect.left - pad),
    width: Math.min(window.innerWidth - 16, rect.width + pad * 2),
    height: Math.min(window.innerHeight - 16, rect.height + pad * 2),
  }
}

export function OnboardingGuide({
  open,
  immersive,
  currentNav,
  onNavigate,
  onFinish,
}: OnboardingGuideProps) {
  const [stepIndex, setStepIndex] = useState(0)
  const [spotRect, setSpotRect] = useState<RectBox | null>(null)
  const [cardPos, setCardPos] = useState<{ top: number; left: number } | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)

  const step = TOUR_STEPS[stepIndex]
  const isWelcome = stepIndex === 0
  const isLast = stepIndex === TOUR_STEPS.length - 1
  const totalTourSteps = TOUR_STEPS.length - 1

  const currentNavMeta = TOUR_MODULES.find((m) => m.nav === currentNav)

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
    const primary = queryVisibleRect(step.target)
    if (primary) {
      setSpotRect(primary)
      return
    }
    const fallback = queryVisibleRect(step.fallbackTarget)
    setSpotRect(fallback)
  }, [immersive, open, step.fallbackTarget, step.target])

  useEffect(() => {
    if (!open || immersive) return
    if (step.nav) {
      onNavigate(step.nav)
      window.dispatchEvent(
        new CustomEvent('xingye:tour-step', { detail: { nav: step.nav, stepId: step.id } })
      )
    }

    let rafId = 0
    let observer: ResizeObserver | null = null

    const runMeasure = () => {
      const targetEl =
        (step.target ? document.querySelector<HTMLElement>(step.target) : null) ||
        (step.fallbackTarget ? document.querySelector<HTMLElement>(step.fallbackTarget) : null)
      targetEl?.scrollIntoView({ behavior: 'auto', block: 'nearest' })
      rafId = requestAnimationFrame(() => {
        measureTarget()
        if (targetEl && typeof ResizeObserver !== 'undefined') {
          observer?.disconnect()
          observer = new ResizeObserver(() => measureTarget())
          observer.observe(targetEl)
        }
      })
    }

    // 双阶段稳定测量：覆盖主页面切显 + 子 Tab 异步归位渲染
    const t1 = window.setTimeout(runMeasure, 65)
    const t2 = window.setTimeout(runMeasure, 210)

    const onResize = () => measureTarget()
    window.addEventListener('resize', onResize)
    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      cancelAnimationFrame(rafId)
      observer?.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [immersive, measureTarget, onNavigate, open, step.fallbackTarget, step.id, step.nav, step.target])

  useLayoutEffect(() => {
    if (!open || immersive || isWelcome) {
      setCardPos(null)
      return
    }
    const vw = window.innerWidth
    const vh = window.innerHeight
    const cardW = cardRef.current?.offsetWidth || 400
    const cardH = cardRef.current?.offsetHeight || 276
    const gap = 18
    const margin = 18

    if (!spotRect) {
      setCardPos({
        left: Math.round((vw - cardW) / 2),
        top: Math.round((vh - cardH) / 2),
      })
      return
    }

    const candidates: Array<{
      side: 'right' | 'bottom' | 'left' | 'top'
      fits: boolean
      left: number
      top: number
    }> = [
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
        onFinish(currentNav)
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
  }, [currentNav, immersive, isLast, onFinish, open, stepIndex])

  if (!open || immersive) return null

  const StepIcon = step.icon

  // ==================== Step 0：欢迎总览卡片（支持一键全站导览或点任意模块直达） ====================
  if (isWelcome) {
    return (
      <div className="tour-overlay-center">
        <div className="tour-welcome-card tour-welcome-card-wide">
          <button
            className="btn btn-ghost btn-sm tour-close-btn"
            title="跳过引导"
            onClick={() => onFinish(currentNav)}
          >
            <X size={16} />
          </button>

          <XingyeAppIcon size={68} glow />

          <h2 className="tour-welcome-title">{step.title}</h2>
          <p className="tour-welcome-desc">{step.description}</p>

          <div className="tour-module-grid">
            {TOUR_MODULES.map((m) => {
              const Icon = m.icon
              const isHere = m.nav === currentNav
              return (
                <button
                  key={m.nav}
                  type="button"
                  className={`tour-module-tile ${isHere ? 'is-current' : ''}`}
                  onClick={() => setStepIndex(m.firstStepIndex)}
                >
                  <span className="tour-module-tile-icon">
                    <Icon size={16} color="var(--accent)" />
                  </span>
                  <span className="tour-module-tile-body">
                    <span className="tour-module-tile-title">
                      {m.label}
                      {isHere && <span className="tour-module-here-tag">当前</span>}
                    </span>
                    <span className="tour-module-tile-sub">{m.subtitle}</span>
                  </span>
                </button>
              )
            })}
          </div>

          <div className="row" style={{ marginTop: 8, width: '100%', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => onFinish(currentNav)}>
              跳过，直接体验
            </button>
            {currentNavMeta && currentNav !== 'timer' && (
              <button
                className="btn"
                onClick={() => setStepIndex(currentNavMeta.firstStepIndex)}
              >
                看当前页（{currentNavMeta.label}）
              </button>
            )}
            <button
              className="btn btn-primary"
              style={{ padding: '9px 22px' }}
              onClick={() => setStepIndex(1)}
            >
              全站引导（共 {totalTourSteps} 步） <ArrowRight size={15} />
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ==================== Steps 1–12：全站 6 模块实景聚光灯引导 ====================
  return (
    <div className="tour-layer">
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
              {step.moduleLabel} · {stepIndex} / {totalTourSteps}
            </span>
          </div>
          <div className="row" style={{ gap: 4 }}>
            <button
              className="btn btn-ghost btn-sm"
              style={{ padding: '3px 7px', fontSize: 11.5 }}
              onClick={() => setStepIndex(0)}
            >
              目录
            </button>
            <button
              className="btn btn-ghost btn-sm"
              style={{ padding: '3px 7px', fontSize: 11.5 }}
              onClick={() => onFinish(step.nav || currentNav)}
            >
              结束
            </button>
          </div>
        </div>

        {/* 章节直达小条：随时在 6 大空间之间秒切引导 */}
        <div className="tour-chapter-strip">
          {TOUR_MODULES.map((m) => {
            const active = step.module === m.nav
            return (
              <button
                key={m.nav}
                type="button"
                className={`tour-chapter-pill ${active ? 'active' : ''}`}
                onClick={() => setStepIndex(m.firstStepIndex)}
              >
                {m.label}
              </button>
            )
          })}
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
              title={`${s.moduleLabel} · ${s.title}`}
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
