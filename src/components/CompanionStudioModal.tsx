import { useEffect, useRef, useState } from 'react'
import { Check, Film, Heart, Image as ImageIcon, ImagePlus, Lock, Play, RotateCcw, Save, Sparkles, Upload, UserCheck, X } from 'lucide-react'
import type { CompanionMediaSlots, CompanionSlot, CustomWallpaper } from '../../electron/media'
import type { CompanionCharacter, CustomOcProfile } from '../constants/companions'
import { BUILTIN_SCENES } from '../constants/focusScenes'
import {
  COMPANION_SLOT_META,
  type CompanionBackdropConfig,
  type CompanionMotionState,
  MAX_PLAYBACK_RATE,
  MIN_PLAYBACK_RATE,
  QUICK_PLAYBACK_RATES,
} from '../utils/companionMotion'

function SpeedPreviewVideo({ src, rate }: { src: string; rate: number }) {
  const ref = useRef<HTMLVideoElement | null>(null)
  useEffect(() => {
    if (ref.current) ref.current.playbackRate = rate
  }, [rate, src])
  return <video ref={ref} src={src} muted loop autoPlay playsInline />
}

interface CompanionStudioModalProps {
  open: boolean
  initialTab: 'bond' | 'motion' | 'oc'
  onClose: () => void
  character: CompanionCharacter
  posterUrl: string
  mediaSlots?: CompanionMediaSlots
  motionRates?: Partial<Record<CompanionMotionState, number>>
  backdropConfig: CompanionBackdropConfig
  customWallpapers: CustomWallpaper[]
  onChangeBackdrop: (partial: Partial<CompanionBackdropConfig>) => void
  onChangeMotionRate: (slot: CompanionMotionState, rate: number) => void
  onImportSlotMedia: (slot: CompanionSlot) => Promise<void>
  onRemoveSlotMedia: (slot: CompanionSlot) => Promise<void>
  onPreviewMotionState: (state: CompanionMotionState) => void
  level: number
  levelTitle: string
  intimacy: number
  callName: string
  onSaveCallName: (nextName: string) => void
  customOc: CustomOcProfile
  onSaveCustomOc: (oc: CustomOcProfile, switchToCustom: boolean) => void
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
}

const BOND_THRESHOLDS = [0, 20, 60, 120]

export function CompanionStudioModal({
  open,
  initialTab,
  onClose,
  character,
  posterUrl,
  mediaSlots,
  motionRates,
  backdropConfig,
  customWallpapers,
  onChangeBackdrop,
  onChangeMotionRate,
  onImportSlotMedia,
  onRemoveSlotMedia,
  onPreviewMotionState,
  level,
  levelTitle,
  intimacy,
  callName,
  onSaveCallName,
  customOc,
  onSaveCustomOc,
  onToast,
}: CompanionStudioModalProps) {
  const [tab, setTab] = useState<'bond' | 'motion' | 'oc'>(initialTab)
  const [busySlot, setBusySlot] = useState<CompanionSlot | null>(null)
  const [callDraft, setCallDraft] = useState(callName)
  const [ocDraft, setOcDraft] = useState<CustomOcProfile>(customOc)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (open) {
      setTab(initialTab)
      setCallDraft(callName)
      setOcDraft(customOc)
    }
  }, [open, initialTab, callName, customOc])

  if (!open) return null

  const nextThreshold = BOND_THRESHOLDS[level] ?? null
  const currentFloor = BOND_THRESHOLDS[level - 1] ?? 0
  const pct = nextThreshold
    ? Math.min(100, Math.round(((intimacy - currentFloor) / Math.max(1, nextThreshold - currentFloor)) * 100))
    : 100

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
    <div className="studio-drawer-backdrop" onClick={onClose}>
      <div className="studio-drawer" style={{ width: 500 }} onClick={(e) => e.stopPropagation()}>
        <div className="between" style={{ marginBottom: 14 }}>
          <div className="tabs">
            <button className={`tab ${tab === 'bond' ? 'active' : ''}`} onClick={() => setTab('bond')}>
              <Heart size={13} /> 羁绊档案
            </button>
            <button className={`tab ${tab === 'motion' ? 'active' : ''}`} onClick={() => setTab('motion')}>
              <Film size={13} /> 动态立绘
            </button>
            <button className={`tab ${tab === 'oc' ? 'active' : ''}`} onClick={() => setTab('oc')}>
              <Sparkles size={13} /> 自定义角色
            </button>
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
                    <span className="badge badge-gold">Lv.{level} · {levelTitle}</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                    {character.bio}
                  </div>
                  <div className="muted" style={{ fontSize: 11.5 }}>偏好：{character.likes}</div>
                </div>
              </div>

              {/* 羁绊进度 */}
              <div className="card-subtle col" style={{ gap: 8 }}>
                <div className="between" style={{ fontSize: 12.5 }}>
                  <strong>当前羁绊值：{intimacy}</strong>
                  <span className="muted">
                    {nextThreshold ? `距离 Lv.${level + 1} 还差 ${Math.max(0, nextThreshold - intimacy)} 点` : '已达成最高羁绊'}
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
                <div className="muted" style={{ fontSize: 11.5 }}>
                  每日报到、日常对话、完成专注打卡都会悄悄提升你们的羁绊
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

              {/* 羁绊小剧场（按等级解锁） */}
              <div className="col" style={{ gap: 8 }}>
                <strong style={{ fontSize: 13.5 }}>羁绊纪念片段</strong>
                {character.bondStories.map((story) => {
                  const unlocked = level >= story.level
                  return (
                    <div
                      key={story.level}
                      className="card-subtle"
                      style={{
                        opacity: unlocked ? 1 : 0.58,
                        borderColor: unlocked ? 'var(--border-strong)' : 'var(--border-subtle)',
                      }}
                    >
                      <div className="between" style={{ marginBottom: 4 }}>
                        <strong style={{ fontSize: 13 }}>{story.title}</strong>
                        {!unlocked && (
                          <span className="badge" style={{ fontSize: 10.5 }}>
                            <Lock size={10} /> Lv.{story.level} 解锁
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                        {unlocked ? story.content : '继续一起专注与对话，解锁这段专属回忆…'}
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {tab === 'motion' && (
            <>
              <div className="card-subtle col" style={{ gap: 10 }}>
                <div className="between">
                  <strong className="row" style={{ fontSize: 14 }}>
                    <ImageIcon size={15} color="var(--teal)" /> 白底智能抠图 & 自由换背景
                  </strong>
                  <label className="row" style={{ gap: 6, cursor: 'pointer', fontSize: 12.5 }}>
                    <input
                      type="checkbox"
                      checked={backdropConfig.whiteBgKeying}
                      onChange={(e) => onChangeBackdrop({ whiteBgKeying: e.target.checked })}
                    />
                    <strong>{backdropConfig.whiteBgKeying ? '已开启' : '未开启'}</strong>
                  </label>
                </div>
                <div className="muted" style={{ fontSize: 12, lineHeight: 1.55 }}>
                  专为 Muse 纯白底立绘/视频打造：自动抠除纯白外背景并保护白色衣物与高光，实时叠加任意书房场景（剧场模式自动全屏铺景）。
                </div>

                {backdropConfig.whiteBgKeying && (
                  <div className="col" style={{ gap: 10, paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
                    <div className="chips">
                      <button
                        className={`chip ${backdropConfig.sceneId === 'follow-focus' ? 'selected' : ''}`}
                        onClick={() => onChangeBackdrop({ sceneId: 'follow-focus' })}
                      >
                        {backdropConfig.sceneId === 'follow-focus' && <Check size={11} style={{ marginRight: 4, verticalAlign: -1 }} />}
                        跟随专注圣殿场景
                      </button>
                      {BUILTIN_SCENES.map((sc) => (
                        <button
                          key={sc.id}
                          className={`chip ${backdropConfig.sceneId === sc.id ? 'selected' : ''}`}
                          onClick={() => onChangeBackdrop({ sceneId: sc.id })}
                        >
                          {sc.name}
                        </button>
                      ))}
                      {customWallpapers.map((wp) => (
                        <button
                          key={wp.id}
                          className={`chip ${backdropConfig.sceneId === wp.id ? 'selected' : ''}`}
                          onClick={() => onChangeBackdrop({ sceneId: wp.id })}
                        >
                          {wp.name}
                        </button>
                      ))}
                    </div>

                    <div className="between" style={{ gap: 12, fontSize: 12 }}>
                      <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={backdropConfig.particles}
                          onChange={(e) => onChangeBackdrop({ particles: e.target.checked })}
                        />
                        叠加落雪 / 樱瓣 / 星尘氛围
                      </label>
                      <div className="row" style={{ gap: 6, width: 170 }}>
                        <span className="muted">虚化</span>
                        <input
                          type="range"
                          min={0}
                          max={10}
                          step={1}
                          value={backdropConfig.bgBlur}
                          onChange={(e) => onChangeBackdrop({ bgBlur: Number(e.target.value) })}
                          style={{ flex: 1 }}
                        />
                        <span className="muted" style={{ width: 28, textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
                          {backdropConfig.bgBlur}px
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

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
                  const isVideoSlot = meta.slot !== 'poster' && item?.kind === 'video'
                  const slotRate =
                    meta.slot !== 'poster' ? (motionRates?.[meta.slot as CompanionMotionState] ?? 1) : 1
                  return (
                    <div key={meta.slot} className="card-subtle col" style={{ gap: 8 }}>
                      <div className="row" style={{ gap: 12, alignItems: 'center' }}>
                        <div className="motion-slot-thumb">
                          {item ? (
                            item.kind === 'video' ? (
                              <SpeedPreviewVideo src={item.url} rate={slotRate} />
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

                      {isVideoSlot && (
                        <div
                          className="col"
                          style={{
                            gap: 6,
                            paddingTop: 8,
                            borderTop: '1px solid var(--border-subtle)',
                          }}
                        >
                          <div className="between" style={{ fontSize: 12 }}>
                            <span className="muted">播放倍速</span>
                            <div className="row" style={{ gap: 5 }}>
                              {QUICK_PLAYBACK_RATES.map((r) => (
                                <button
                                  key={r}
                                  className={`chip ${Math.abs(slotRate - r) < 0.01 ? 'selected' : ''}`}
                                  style={{ padding: '2px 8px', fontSize: 11 }}
                                  onClick={() => onChangeMotionRate(meta.slot as CompanionMotionState, r)}
                                >
                                  {r}×
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="row" style={{ gap: 8 }}>
                            <input
                              type="range"
                              min={MIN_PLAYBACK_RATE}
                              max={MAX_PLAYBACK_RATE}
                              step={0.05}
                              value={slotRate}
                              onChange={(e) =>
                                onChangeMotionRate(meta.slot as CompanionMotionState, Number(e.target.value))
                              }
                              style={{ flex: 1 }}
                            />
                            <span
                              style={{
                                width: 42,
                                textAlign: 'right',
                                fontFamily: 'var(--font-mono)',
                                fontSize: 12,
                                fontWeight: 700,
                                color: 'var(--accent)',
                              }}
                            >
                              {slotRate.toFixed(2)}×
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {tab === 'oc' && (
            <>
              <div className="muted" style={{ fontSize: 12.5 }}>
                导入你喜欢的二次元角色立绘，写下名字、性格与口癖，即可把专属本命请进书斋陪你学习。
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
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>角色立绘</div>
                  <div className="muted" style={{ fontSize: 11.5 }}>推荐竖版 3:4 半身二次元立绘（PNG / JPG / WEBP）</div>
                  <div className="row">
                    <button className="btn btn-sm btn-primary" onClick={() => void handlePickAvatar()}>
                      <ImagePlus size={13} /> 选择本地图片
                    </button>
                    {ocDraft.portraitUrl && (
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() => setOcDraft((prev) => ({ ...prev, portraitUrl: '' }))}
                      >
                        恢复默认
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

              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
                <button
                  className="btn"
                  onClick={() => {
                    onSaveCustomOc(ocDraft, false)
                    onToast('自定义角色已保存', 'success')
                  }}
                >
                  仅保存设定
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    onSaveCustomOc(ocDraft, true)
                    onClose()
                  }}
                >
                  <Sparkles size={14} /> 保存并切换为 TA
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
