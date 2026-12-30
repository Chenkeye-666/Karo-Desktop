import { useEffect } from 'react'
import {
  Check,
  FolderPlus,
  Image as ImageIcon,
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Wind,
  X,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { CustomAudioTrack, CustomWallpaper } from '../../electron/media'
import { AMBIENT_SOUNDS, BUILTIN_MUSIC, BUILTIN_SCENES } from '../constants/focusScenes'
import { SPRING_DRAWER, TRANSITION_FADE } from '../constants/motion'

export type PlayMode = 'list' | 'single' | 'shuffle'

interface SceneDrawerProps {
  open: boolean
  onClose: () => void
  selectedSceneId: string
  customWallpapers: CustomWallpaper[]
  onSelectScene: (sceneId: string) => void
  onImportWallpaper: () => void
  onImportWallpaperEngine: () => void
  onRemoveWallpaper: (filename: string) => void
}

export function FocusSceneDrawer({
  open,
  onClose,
  selectedSceneId,
  customWallpapers,
  onSelectScene,
  onImportWallpaper,
  onImportWallpaperEngine,
  onRemoveWallpaper,
}: SceneDrawerProps) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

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
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={SPRING_DRAWER}
            onClick={(e) => e.stopPropagation()}
          >
        <div className="between" style={{ marginBottom: 14 }}>
          <div>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, fontWeight: 700 }}>
              自习室场景
            </div>
            <div className="muted">选择喜欢的书房背景，或导入本地图片与视频</div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="row" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
          <button className="btn btn-primary btn-sm" onClick={onImportWallpaper}>
            <FolderPlus size={14} /> 导入图片 / 视频
          </button>
          <button className="btn btn-sm" onClick={onImportWallpaperEngine}>
            <Sparkles size={14} /> 从 Wallpaper Engine 导入
          </button>
        </div>

        <div className="studio-drawer-scroll">
          <div className="muted" style={{ marginBottom: 8, fontWeight: 600 }}>精选场景</div>
            <div className="scene-grid">
              {BUILTIN_SCENES.map((scene) => {
                const active = selectedSceneId === scene.id
                return (
                  <motion.button
                    key={scene.id}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.985 }}
                    className={`scene-tile ${active ? 'active' : ''}`}
                    onClick={() => onSelectScene(scene.id)}
                  >
                    <img src={scene.url} alt={scene.name} />
                    <div className="scene-tile-overlay">
                      <div className="between">
                        <strong>{scene.name}</strong>
                        {active && <span className="scene-check"><Check size={12} /></span>}
                      </div>
                      <span className="scene-tile-sub">{scene.subtitle}</span>
                    </div>
                  </motion.button>
                )
              })}
            </div>

          {customWallpapers.length > 0 && (
            <>
              <div className="muted" style={{ margin: '16px 0 8px', fontWeight: 600 }}>
                我的背景（{customWallpapers.length}）
              </div>
              <div className="scene-grid">
                {customWallpapers.map((wp) => {
                  const active = selectedSceneId === wp.id
                  return (
                    <div key={wp.id} className={`scene-tile ${active ? 'active' : ''}`} onClick={() => onSelectScene(wp.id)}>
                      {wp.kind === 'video' ? (
                        <video src={wp.url} muted playsInline preload="metadata" />
                      ) : (
                        <img src={wp.url} alt={wp.name} />
                      )}
                      <div className="scene-tile-overlay">
                        <div className="between">
                          <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {wp.name}
                          </strong>
                          <button
                            className="btn btn-ghost btn-sm"
                            style={{ padding: 3, color: '#ffb4b4' }}
                            title="删除该自定义壁纸"
                            onClick={(e) => {
                              e.stopPropagation()
                              onRemoveWallpaper(wp.filename)
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                        <span className="scene-tile-sub">
                          <ImageIcon size={10} style={{ marginRight: 4, verticalAlign: -1 }} />
                          {wp.kind === 'video' ? '动态视频壁纸' : '自定义图片'} · {(wp.sizeBytes / 1024 / 1024).toFixed(1)} MB
                        </span>
                      </div>
                    </div>
                  )
                })}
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

interface AudioDrawerProps {
  open: boolean
  onClose: () => void
  ambientId: string
  ambientVolume: number
  onSelectAmbient: (id: string) => void
  onAmbientVolumeChange: (v: number) => void

  customTracks: CustomAudioTrack[]
  activeTrackId: string | null
  musicPlaying: boolean
  musicVolume: number
  playMode: PlayMode
  onToggleMusicTrack: (trackId: string) => void
  onMusicPlayPause: () => void
  onMusicPrev: () => void
  onMusicNext: () => void
  onCyclePlayMode: () => void
  onMusicVolumeChange: (v: number) => void
  onImportMusic: () => void
  onRemoveCustomTrack: (filename: string) => void
}

export function FocusAudioDrawer({
  open,
  onClose,
  ambientId,
  ambientVolume,
  onSelectAmbient,
  onAmbientVolumeChange,
  customTracks,
  activeTrackId,
  musicPlaying,
  musicVolume,
  playMode,
  onToggleMusicTrack,
  onMusicPlayPause,
  onMusicPrev,
  onMusicNext,
  onCyclePlayMode,
  onMusicVolumeChange,
  onImportMusic,
  onRemoveCustomTrack,
}: AudioDrawerProps) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const allTracks = [
    ...BUILTIN_MUSIC.map((t) => ({ ...t, custom: false, filename: '' })),
    ...customTracks.map((t) => ({ id: t.id, name: t.name, tag: '本地导入', url: t.url, custom: true, filename: t.filename })),
  ]
  const activeTrack = allTracks.find((t) => t.id === activeTrackId) || allTracks[0]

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
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={SPRING_DRAWER}
            onClick={(e) => e.stopPropagation()}
          >
        <div className="between" style={{ marginBottom: 14 }}>
          <div>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, fontWeight: 700 }}>
              声景与音乐
            </div>
            <div className="muted">自由搭配自然白噪音与专注纯音乐</div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="studio-drawer-scroll col" style={{ gap: 18 }}>
          {/* 轨道 1：自然环境白噪音 */}
          <div className="card-subtle col" style={{ gap: 10 }}>
            <div className="between">
              <strong className="row" style={{ fontSize: 14 }}>
                <Wind size={15} color="var(--teal)" /> 自然白噪音
              </strong>
              <div className="row" style={{ gap: 6, width: 150 }}>
                {ambientId === 'none' ? <VolumeX size={14} color="var(--text-muted)" /> : <Volume2 size={14} color="var(--teal)" />}
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={ambientVolume}
                  onChange={(e) => onAmbientVolumeChange(Number(e.target.value))}
                  style={{ flex: 1 }}
                />
                <span className="muted" style={{ width: 32, textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
                  {Math.round(ambientVolume * 100)}%
                </span>
              </div>
            </div>

            <div className="chips">
              {AMBIENT_SOUNDS.map((s) => (
                <button
                  key={s.id}
                  className={`chip ${ambientId === s.id ? 'selected' : ''}`}
                  title={s.desc}
                  onClick={() => onSelectAmbient(s.id)}
                >
                  {s.name}
                </button>
              ))}
            </div>
          </div>

          {/* 轨道 2：专注纯音乐台 */}
          <div className="card-subtle col" style={{ gap: 12 }}>
            <div className="between">
              <strong className="row" style={{ fontSize: 14 }}>
                <Music size={15} color="var(--accent)" /> 专注纯音乐
              </strong>
              <button className="btn btn-sm" onClick={onImportMusic}>
                <FolderPlus size={13} /> 导入本地音乐
              </button>
            </div>

            {/* 播放控制条 */}
            <div
              className="between"
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--bg-card)',
                border: '1px solid var(--border)',
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {activeTrack?.name || '选择一首纯音乐'}
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {musicPlaying ? '正在播放' : '已暂停'} · {activeTrack?.tag}
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn btn-ghost btn-sm" onClick={onMusicPrev} title="上一首">
                  <SkipBack size={14} />
                </button>
                <button className="btn btn-primary btn-sm" onClick={onMusicPlayPause} title={musicPlaying ? '暂停' : '播放'}>
                  {musicPlaying ? <Pause size={14} /> : <Play size={14} fill="currentColor" />}
                </button>
                <button className="btn btn-ghost btn-sm" onClick={onMusicNext} title="下一首">
                  <SkipForward size={14} />
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={onCyclePlayMode}
                  title={playMode === 'list' ? '列表循环' : playMode === 'single' ? '单曲循环' : '随机播放'}
                >
                  {playMode === 'list' ? <Repeat size={14} /> : playMode === 'single' ? <Repeat1 size={14} /> : <Shuffle size={14} />}
                </button>
              </div>
            </div>

            <div className="row" style={{ gap: 8 }}>
              <Volume2 size={14} color="var(--accent)" />
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={musicVolume}
                onChange={(e) => onMusicVolumeChange(Number(e.target.value))}
                style={{ flex: 1 }}
              />
              <span className="muted" style={{ width: 34, textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
                {Math.round(musicVolume * 100)}%
              </span>
            </div>

            <div
              className={`rose-audio-wave rose-audio-drawer-wave ${musicPlaying || ambientId !== 'none' ? '' : 'is-paused'}`}
              aria-hidden="true"
            >
              {[0.38, 0.65, 0.9, 0.52, 0.98, 0.72, 0.44, 0.86, 1, 0.62, 0.88, 0.5, 0.94, 0.7, 0.46, 0.82, 0.64, 0.9, 0.48, 0.72, 0.54, 0.36].map(
                (hScale, idx) => (
                  <span
                    key={idx}
                    className="rose-audio-bar"
                    style={{
                      height: `${Math.round(7 + hScale * 9)}px`,
                      animationDelay: `${(idx * 0.16).toFixed(2)}s`,
                      animationDuration: `${(2.7 + (idx % 5) * 0.34).toFixed(2)}s`,
                    }}
                  />
                )
              )}
            </div>

            <div className="col" style={{ gap: 5, maxHeight: 280, overflowY: 'auto' }}>
              {allTracks.map((track) => {
                const isCurrent = track.id === activeTrackId
                return (
                  <div
                    key={track.id}
                    onClick={() => onToggleMusicTrack(track.id)}
                    className="between"
                    style={{
                      padding: '8px 11px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      background: isCurrent ? 'var(--accent-soft)' : 'var(--bg-card)',
                      border: `1px solid ${isCurrent ? 'var(--border-strong)' : 'var(--border-subtle)'}`,
                    }}
                  >
                    <div className="row" style={{ minWidth: 0, gap: 8 }}>
                      {isCurrent && musicPlaying ? (
                        <Pause size={13} color="var(--accent)" />
                      ) : (
                        <Play size={13} color="var(--text-muted)" />
                      )}
                      <span style={{ fontSize: 13, fontWeight: isCurrent ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {track.name}
                      </span>
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="badge" style={{ fontSize: 10.5 }}>{track.tag}</span>
                      {track.custom && (
                        <button
                          className="btn btn-ghost btn-sm"
                          style={{ padding: 2, color: 'var(--danger)' }}
                          onClick={(e) => {
                            e.stopPropagation()
                            onRemoveCustomTrack(track.filename)
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
