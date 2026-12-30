import { useEffect, useRef, useState } from 'react'
import { Film, Heart, ImagePlus, Lock, Play, Plus, RotateCcw, Save, Sparkles, Trash2, Upload, UserCheck, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { CompanionMediaMap, CompanionMediaSlots, CompanionSlot } from '../../electron/media'
import {
  BOND_LEVELS,
  BOND_MAX_LEVEL,
  type CompanionCharacter,
  createBlankCustomOc,
  type CustomOcProfile,
  getBondProgress,
  isCustomAvatarId,
} from '../constants/companions'
import { SPRING_DRAWER, SPRING_SNAPPY, TRANSITION_FADE } from '../constants/motion'
import type { TwinAvatarId } from '../types/api'
import {
  COMPANION_SLOT_META,
  type CompanionMotionState,
} from '../utils/companionMotion'
import { NumberTicker } from './MagicEffects'

interface CompanionStudioModalProps {
  open: boolean
  initialTab: 'bond' | 'motion' | 'oc'
  initialOcCreate?: boolean
  onClose: () => void
  character: CompanionCharacter
  activeAvatarId: TwinAvatarId
  posterUrl: string
  mediaSlots?: CompanionMediaSlots
  mediaMap: CompanionMediaMap
  onImportSlotMedia: (slot: CompanionSlot) => Promise<void>
  onRemoveSlotMedia: (slot: CompanionSlot) => Promise<void>
  onPreviewMotionState: (state: CompanionMotionState) => void
  level: number
  levelTitle: string
  intimacy: number
  callName: string
  onSaveCallName: (nextName: string) => void
  customOcs: CustomOcProfile[]
  onSaveCustomOc: (oc: CustomOcProfile, switchToOc: boolean) => void
  onDeleteCustomOc: (id: TwinAvatarId) => Promise<void>
  onSwitchAvatar: (id: TwinAvatarId) => Promise<void>
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
}

export function CompanionStudioModal({
  open,
  initialTab,
  initialOcCreate = false,
  onClose,
  character,
  activeAvatarId,
  posterUrl,
  mediaSlots,
  mediaMap,
  onImportSlotMedia,
  onRemoveSlotMedia,
  onPreviewMotionState,
  level,
  levelTitle,
  intimacy,
  callName,
  onSaveCallName,
  customOcs,
  onSaveCustomOc,
  onDeleteCustomOc,
  onSwitchAvatar,
  onToast,
}: CompanionStudioModalProps) {
  const [tab, setTab] = useState<'bond' | 'motion' | 'oc'>(initialTab)
  const [busySlot, setBusySlot] = useState<CompanionSlot | null>(null)
  const [callDraft, setCallDraft] = useState(callName)
  const [editingOcId, setEditingOcId] = useState<TwinAvatarId | 'new'>('new')
  const [ocDraft, setOcDraft] = useState<CustomOcProfile>(() => createBlankCustomOc())
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    setTab(initialTab)
    setCallDraft(callName)
    if (initialOcCreate || customOcs.length === 0) {
      setEditingOcId('new')
      setOcDraft(createBlankCustomOc())
    } else if (isCustomAvatarId(activeAvatarId)) {
      const current = customOcs.find((c) => c.id === activeAvatarId) || customOcs[0]
      setEditingOcId(current.id)
      setOcDraft({ ...current })
    } else {
      const first = customOcs[0]
      setEditingOcId(first.id)
      setOcDraft({ ...first })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab, initialOcCreate])

  useEffect(() => {
    if (open) setCallDraft(callName)
  }, [callName, open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  function selectOcForEdit(oc: CustomOcProfile) {
    setEditingOcId(oc.id)
    setOcDraft({ ...oc })
  }

  function startCreateNewOc() {
    setEditingOcId('new')
    setOcDraft(createBlankCustomOc())
  }

  const isEditingExisting = editingOcId !== 'new' && customOcs.some((c) => c.id === editingOcId)

  const bondProg = getBondProgress(intimacy, level)
  const nextThreshold = bondProg.nextThreshold
  const pct = bondProg.pct
  const unlockedStoryCount = character.bondStories.filter((s) => bondProg.level >= s.level).length

  async function handlePickAvatar() {
    if (window.karoDesktop) {
      const res = await window.karoDesktop.importCompanionAvatar()
      if (res.canceled) return
      if (res.error) {
        onToast(res.error, 'error')
        return
      }
      if (res.avatar) {
        setOcDraft((prev) => ({ ...prev, portraitUrl: res.avatar!.url }))
        onToast('立绘已导入', 'success')
      }
      return
    }
    fileInputRef.current?.click()
  }

  function handleWebAvatarFile(file: File | undefined) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setOcDraft((prev) => ({ ...prev, portraitUrl: reader.result as string }))
      }
    }
    reader.readAsDataURL(file)
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="studio-drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={TRANSITION_FADE}
          onClick={onClose}
        >
          <motion.div
            className="studio-drawer"
            style={{ width: 500 }}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={SPRING_DRAWER}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="between" style={{ marginBottom: 14 }}>
              <div className="tabs">
                {(
                  [
                    ['bond', '羁绊档案', Heart],
                    ['motion', '动态立绘', Film],
                    ['oc', '自定义角色', Sparkles],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    className={`tab tab-motion ${tab === key ? 'active' : ''}`}
                    onClick={() => setTab(key)}
                  >
                    {tab === key && (
                      <motion.span
                        layoutId="companion-studio-tab"
                        className="tab-active-bg"
                        transition={SPRING_SNAPPY}
                        aria-hidden="true"
                      />
                    )}
                    <Icon size={13} className="tab-content" />
                    <span className="tab-content">{label}</span>
                  </button>
                ))}
              </div>
              <button className="btn btn-ghost btn-sm" onClick={onClose}>
                <X size={16} />
              </button>
            </div>

        <div className="studio-drawer-scroll col" style={{ gap: 16 }}>
          {tab === 'bond' && (
            <>
              <div className="card-subtle row" style={{ gap: 14, alignItems: 'stretch' }}>
                <img
                  src={posterUrl}
                  alt={character.name}
                  style={{
                    width: 92,
                    height: 122,
                    borderRadius: 12,
                    objectFit: 'cover',
                    objectPosition: 'center top',
                    flexShrink: 0,
                    border: `1.5px solid ${character.accent}`,
                  }}
                />
                <div className="col" style={{ gap: 6, flex: 1, minWidth: 0 }}>
                  <div className="between">
                    <div>
                      <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, fontWeight: 700 }}>
                        {character.name}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>{character.roleTitle}</div>
                    </div>
                    <span className="badge badge-gold">Lv.{bondProg.level}/{BOND_MAX_LEVEL} · {levelTitle}</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                    {character.bio}
                  </div>
                  <div className="muted" style={{ fontSize: 11.5 }}>偏好：{character.likes}</div>
                </div>
              </div>

              {/* 羁绊进度与 10 级阶梯 */}
              <div className="card-subtle col" style={{ gap: 10 }}>
                <div className="between" style={{ fontSize: 12.5 }}>
                  <strong>当前羁绊值：<NumberTicker value={intimacy} /></strong>
                  <span className="muted">
                    {nextThreshold
                      ? `距离 Lv.${bondProg.level + 1} 还差 ${bondProg.remaining} 点`
                      : `已达成满级羁绊 Lv.${BOND_MAX_LEVEL}`}
                  </span>
                </div>
                <div style={{ height: 6, borderRadius: 99, background: 'var(--bg-input)', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${pct}%`,
                      height: '100%',
                      background: `linear-gradient(90deg, ${character.accent}, var(--accent))`,
                      transition: 'width 0.3s ease',
                    }}
                  />
                </div>
                <div className="bond-tier-strip" aria-label="10 级羁绊里程碑">
                  {BOND_LEVELS.map((spec) => {
                    const reached = bondProg.level >= spec.level
                    const isCurrent = bondProg.level === spec.level
                    return (
                      <div
                        key={spec.level}
                        className={`bond-tier-node ${reached ? 'is-reached' : ''} ${isCurrent ? 'is-current' : ''}`}
                        title={`Lv.${spec.level} · ${spec.title}（需 ${spec.threshold} 羁绊）`}
                      >
                        <span>{spec.level}</span>
                      </div>
                    )
                  })}
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  每日报到 (+3)、日常对话 (+2)、回信小纸条 (+5)、完成 5 分钟以上专注 (+6) 都会提升羁绊
                </div>
              </div>

              {/* 自定义称呼 */}
              <div className="card-subtle col" style={{ gap: 8 }}>
                <strong className="row" style={{ fontSize: 13.5 }}>
                  <UserCheck size={14} color="var(--accent)" /> 她对你的专属称呼
                </strong>
                <div className="row">
                  <input
                    className="input"
                    maxLength={24}
                    placeholder={`默认：${character.defaultCallName}`}
                    value={callDraft}
                    onChange={(e) => setCallDraft(e.target.value)}
                  />
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      onSaveCallName(callDraft)
                      onToast(`称呼已更新为「${callDraft.trim() || character.defaultCallName}」`, 'success')
                    }}
                  >
                    <Save size={13} /> 保存
                  </button>
                </div>
              </div>

              {/* 羁绊小剧场（按 10 级阶梯解锁） */}
              <div className="col" style={{ gap: 8 }}>
                <div className="between">
                  <strong style={{ fontSize: 13.5 }}>羁绊纪念片段</strong>
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    已解锁 {unlockedStoryCount} / {character.bondStories.length}
                  </span>
                </div>
                {character.bondStories.map((story) => {
                  const unlocked = bondProg.level >= story.level
                  const reqPoints = BOND_LEVELS[story.level - 1]?.threshold ?? 0
                  return (
                    <div
                      key={story.level}
                      className="card-subtle"
                      style={{
                        opacity: unlocked ? 1 : 0.62,
                        borderColor: unlocked ? 'var(--border-strong)' : 'var(--border-subtle)',
                      }}
                    >
                      <div className="between" style={{ marginBottom: 4, gap: 8 }}>
                        <strong style={{ fontSize: 13 }}>{story.title}</strong>
                        {!unlocked && (
                          <span className="badge" style={{ fontSize: 10.5, flexShrink: 0 }}>
                            <Lock size={10} /> Lv.{story.level} · {reqPoints} 点解锁
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                        {unlocked ? story.content : '继续一起专注、对话与互递纸条，解锁这段专属回忆…'}
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {tab === 'motion' && (
            <>
              {/* 暂缓启用：白底智能抠图 & 自由换背景（保留在 utils/whiteBgMatte.ts 与 CompanionMediaStage.tsx 注释中，后续按需开启） */}

              <div className="card-subtle col" style={{ gap: 6 }}>
                <div className="between">
                  <strong style={{ fontSize: 14 }}>「{character.name}」多状态循环立绘</strong>
                  <span className="badge badge-gold">3:4 竖版推荐</span>
                </div>
                <div className="muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
                  支持为当前角色分别配置「待机 / 思考 / 戳一戳 / 开心」循环视频（MP4 / WebM / GIF）。切镜自动 320ms 双缓冲淡入，切到其他页面自动暂停省电。
                </div>
              </div>

              <div className="col" style={{ gap: 10 }}>
                {COMPANION_SLOT_META.map((meta) => {
                  const item = mediaSlots?.[meta.slot]
                  const isBusy = busySlot === meta.slot
                  const canPreview = meta.slot !== 'poster' && Boolean(item)
                  return (
                    <div key={meta.slot} className="card-subtle row" style={{ gap: 12, alignItems: 'center' }}>
                      <div className="motion-slot-thumb">
                        {item ? (
                          item.kind === 'video' ? (
                            <video src={item.url} muted loop autoPlay playsInline />
                          ) : (
                            <img src={item.url} alt={meta.label} />
                          )
                        ) : meta.slot === 'poster' ? (
                          <img src={posterUrl} alt={meta.label} />
                        ) : (
                          <Film size={18} color="var(--text-muted)" />
                        )}
                      </div>

                      <div className="col" style={{ flex: 1, minWidth: 0, gap: 4 }}>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 13 }}>{meta.label}</strong>
                          {item ? (
                            <span className="badge badge-success" style={{ fontSize: 10.5 }}>
                              {item.source === 'custom' ? '已自定义' : '内置动态'}
                            </span>
                          ) : (
                            <span className="muted" style={{ fontSize: 11 }}>
                              {meta.slot === 'poster' ? '默认立绘' : '未配置'}
                            </span>
                          )}
                        </div>
                        <div className="muted" style={{ fontSize: 11.5 }}>{meta.hint}</div>
                        <div className="row" style={{ gap: 6, marginTop: 2, flexWrap: 'wrap' }}>
                          <button
                            className="btn btn-sm btn-primary"
                            disabled={isBusy}
                            onClick={async () => {
                              setBusySlot(meta.slot)
                              try {
                                await onImportSlotMedia(meta.slot)
                              } finally {
                                setBusySlot(null)
                              }
                            }}
                          >
                            <Upload size={12} /> {item ? '替换素材' : '导入素材'}
                          </button>
                          {canPreview && (
                            <button
                              className="btn btn-sm"
                              onClick={() => {
                                onPreviewMotionState(meta.slot as CompanionMotionState)
                                onClose()
                              }}
                            >
                              <Play size={12} /> 试播
                            </button>
                          )}
                          {item?.source === 'custom' && (
                            <button
                              className="btn btn-sm btn-ghost"
                              disabled={isBusy}
                              onClick={async () => {
                                setBusySlot(meta.slot)
                                try {
                                  await onRemoveSlotMedia(meta.slot)
                                } finally {
                                  setBusySlot(null)
                                }
                              }}
                            >
                              <RotateCcw size={12} /> 恢复默认
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {tab === 'oc' && (
            <>
              {/* 顶部：多自定义角色列表 + 新建按钮 */}
              <div className="card-subtle col" style={{ gap: 10 }}>
                <div className="between">
                  <strong style={{ fontSize: 13.5 }}>我的自定义角色（{customOcs.length}）</strong>
                  <button
                    className={`btn btn-sm ${!isEditingExisting ? 'btn-primary' : ''}`}
                    onClick={startCreateNewOc}
                  >
                    <Plus size={13} /> 新建角色
                  </button>
                </div>

                {customOcs.length === 0 ? (
                  <div className="muted" style={{ fontSize: 12 }}>
                    还没有自定义角色，在下方填写设定即可创建你的第一位专属伙伴（支持创建多个）。
                  </div>
                ) : (
                  <div className="chips" style={{ gap: 8 }}>
                    {customOcs.map((oc) => {
                      const isSelected = editingOcId === oc.id
                      const isActive = activeAvatarId === oc.id
                      const thumb = mediaMap[oc.id]?.poster?.url || oc.portraitUrl
                      return (
                        <button
                          key={oc.id}
                          className={`chip row ${isSelected ? 'selected' : ''}`}
                          style={{ gap: 6, padding: '4px 10px 4px 5px' }}
                          onClick={() => selectOcForEdit(oc)}
                        >
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={oc.name}
                              style={{
                                width: 20,
                                height: 20,
                                borderRadius: 99,
                                objectFit: 'cover',
                                objectPosition: 'center top',
                              }}
                            />
                          ) : (
                            <Sparkles size={12} />
                          )}
                          <span>{oc.name}</span>
                          {isActive && (
                            <span
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: 99,
                                background: isSelected ? 'var(--accent-ink)' : 'var(--teal)',
                              }}
                              title="当前使用中"
                            />
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="between">
                <strong style={{ fontSize: 13.5, color: 'var(--accent)' }}>
                  {isEditingExisting ? `正在编辑「${ocDraft.name || '未命名角色'}」` : '创建新自定义角色'}
                </strong>
                {isEditingExisting && (
                  <button
                    className="btn btn-sm btn-ghost"
                    onClick={async () => {
                      if (activeAvatarId !== ocDraft.id) {
                        await onSwitchAvatar(ocDraft.id)
                      }
                      setTab('motion')
                    }}
                  >
                    <Film size={12} color="var(--teal)" /> 配置 TA 的动态立绘
                  </button>
                )}
              </div>

              <div className="card-subtle row" style={{ gap: 14, alignItems: 'center' }}>
                <div
                  style={{
                    width: 84,
                    height: 112,
                    borderRadius: 12,
                    overflow: 'hidden',
                    background: 'var(--bg-input)',
                    border: '1px dashed var(--border-strong)',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  {ocDraft.portraitUrl ? (
                    <img
                      src={ocDraft.portraitUrl}
                      alt={ocDraft.name}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center top' }}
                    />
                  ) : (
                    <ImagePlus size={22} color="var(--text-muted)" />
                  )}
                </div>
                <div className="col" style={{ gap: 8, flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>角色静态立绘</div>
                  <div className="muted" style={{ fontSize: 11.5 }}>推荐竖版 3:4 半身二次元立绘（保存后也可在「动态立绘」中为 TA 单独导入循环视频）</div>
                  <div className="row">
                    <button className="btn btn-sm btn-primary" onClick={() => void handlePickAvatar()}>
                      <ImagePlus size={13} /> 选择本地图片
                    </button>
                    {ocDraft.portraitUrl && (
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() => setOcDraft((prev) => ({ ...prev, portraitUrl: '' }))}
                      >
                        清除图片
                      </button>
                    )}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={(e) => handleWebAvatarFile(e.target.files?.[0])}
                  />
                </div>
              </div>

              <div className="grid-2">
                <label>
                  <div className="muted" style={{ marginBottom: 4 }}>角色名称</div>
                  <input
                    className="input"
                    maxLength={24}
                    placeholder="如：星野 绘里"
                    value={ocDraft.name}
                    onChange={(e) => setOcDraft({ ...ocDraft, name: e.target.value })}
                  />
                </label>
                <label>
                  <div className="muted" style={{ marginBottom: 4 }}>头衔 / 属性</div>
                  <input
                    className="input"
                    maxLength={32}
                    placeholder="如：毒舌天才少女 / 温柔学姐"
                    value={ocDraft.title}
                    onChange={(e) => setOcDraft({ ...ocDraft, title: e.target.value })}
                  />
                </label>
              </div>

              <label>
                <div className="muted" style={{ marginBottom: 4 }}>性格与说话风格</div>
                <textarea
                  className="textarea"
                  style={{ minHeight: 86 }}
                  maxLength={300}
                  placeholder="描述角色的性格特点、和你相处的氛围、擅长怎样鼓励或督促你…"
                  value={ocDraft.style}
                  onChange={(e) => setOcDraft({ ...ocDraft, style: e.target.value })}
                />
              </label>

              <label>
                <div className="muted" style={{ marginBottom: 4 }}>标志口头禅</div>
                <input
                  className="input"
                  maxLength={120}
                  placeholder="例如：今天也要一起稳步前进哦。"
                  value={ocDraft.catchphrase}
                  onChange={(e) => setOcDraft({ ...ocDraft, catchphrase: e.target.value })}
                />
              </label>

              <label>
                <div className="muted" style={{ marginBottom: 4 }}>戳一戳互动台词</div>
                <input
                  className="input"
                  maxLength={120}
                  placeholder="点击立绘时弹出的俏皮台词…"
                  value={ocDraft.pokeLine}
                  onChange={(e) => setOcDraft({ ...ocDraft, pokeLine: e.target.value })}
                />
              </label>

              <div className="between" style={{ marginTop: 4, flexWrap: 'wrap', gap: 8 }}>
                <div>
                  {isEditingExisting && (
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={async () => {
                        if (!window.confirm(`确定删除自定义角色「${ocDraft.name}」及其专属动态素材吗？`)) return
                        await onDeleteCustomOc(ocDraft.id)
                        const remaining = customOcs.filter((c) => c.id !== ocDraft.id)
                        if (remaining.length > 0) {
                          selectOcForEdit(remaining[0])
                        } else {
                          startCreateNewOc()
                        }
                      }}
                    >
                      <Trash2 size={13} /> 删除角色
                    </button>
                  )}
                </div>

                <div className="row" style={{ gap: 8 }}>
                  <button
                    className="btn"
                    onClick={() => {
                      if (!ocDraft.name.trim()) {
                        onToast('请先填写角色名称', 'error')
                        return
                      }
                      onSaveCustomOc(ocDraft, false)
                      setEditingOcId(ocDraft.id)
                      onToast(isEditingExisting ? `已更新「${ocDraft.name.trim()}」` : `已创建「${ocDraft.name.trim()}」`, 'success')
                    }}
                  >
                    <Save size={13} /> {isEditingExisting ? '保存修改' : '仅创建'}
                  </button>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      if (!ocDraft.name.trim()) {
                        onToast('请先填写角色名称', 'error')
                        return
                      }
                      onSaveCustomOc(ocDraft, true)
                      setEditingOcId(ocDraft.id)
                      onClose()
                    }}
                  >
                    <Sparkles size={14} /> {isEditingExisting ? '保存并切换为 TA' : '创建并切换为 TA'}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
