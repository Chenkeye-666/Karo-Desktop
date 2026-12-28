import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, BookMarked, Heart, Search, Send, Sparkles, Square, Trash2 } from 'lucide-react'
import avatarA1 from '../assets/avatar-a1.jpg'
import avatarA2 from '../assets/avatar-a2.jpg'
import avatarA3 from '../assets/avatar-a3.jpg'
import { api } from '../api/client'
import { MarkdownView } from '../components/MarkdownView'
import type {
  TwinMemoryItem,
  TwinMessage,
  TwinMood,
  TwinProactiveItem,
  TwinProfile,
} from '../types/api'

interface TwinPageProps {
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void
}

const AVATARS: Array<{ id: 'a1' | 'a2' | 'a3'; name: string; title: string; desc: string; img: string }> = [
  { id: 'a1', name: '星屿', title: '温和知性学姐', desc: '沉稳鼓励、条理清晰', img: avatarA1 },
  { id: 'a2', name: '曦光', title: '元气同行伙伴', desc: '明亮积极、节奏轻快', img: avatarA2 },
  { id: 'a3', name: '青岚', title: '理性策略教练', desc: '直击要点、数据驱动', img: avatarA3 },
]

const MEMORY_TYPE_LABELS: Record<string, string> = {
  weakness: '薄弱点',
  goal: '目标',
  habit: '习惯',
  emotion: '情绪',
  fact: '背景',
}

const QUICK_PROMPTS = [
  '帮我把今晚 2 小时的复习拆成可执行小步',
  '我最近刷高数有点焦虑，给我一点稳住节奏的建议',
  '复盘一下我最近容易拖延的原因',
]

export function TwinPage({ onToast }: TwinPageProps) {
  const [profile, setProfile] = useState<TwinProfile | null>(null)
  const [mood, setMood] = useState<TwinMood | null>(null)
  const [messages, setMessages] = useState<TwinMessage[]>([])
  const [nextBeforeId, setNextBeforeId] = useState<number | null>(null)
  const [proactive, setProactive] = useState<TwinProactiveItem[]>([])

  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamDraft, setStreamDraft] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const streamEndRef = useRef<HTMLDivElement | null>(null)

  const [memTab, setMemTab] = useState<'list' | 'search'>('list')
  const [memories, setMemories] = useState<TwinMemoryItem[]>([])
  const [memQuery, setMemQuery] = useState('')
  const [searchResults, setSearchResults] = useState<TwinMemoryItem[]>([])
  const [personalizedEnabled, setPersonalizedEnabled] = useState(true)

  const activeAvatar = AVATARS.find((a) => a.id === (profile?.avatar_id || 'a1')) || AVATARS[0]

  const loadAll = useCallback(async () => {
    try {
      const [prof, moodRes, msgRes, proRes, memRes] = await Promise.all([
        api.getTwinProfile(),
        api.getTwinMood(),
        api.getTwinMessages(undefined, 30),
        api.getTwinProactive(),
        api.listTwinMemories(undefined, 1, 30),
      ])
      setProfile(prof)
      setMood(moodRes)
      setMessages([...(msgRes.items || [])].reverse())
      setNextBeforeId(msgRes.next_before_id)
      setProactive(proRes.items || [])
      setMemories(memRes.items || [])
      setPersonalizedEnabled(memRes.personalized_enabled)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载学伴数据失败', 'error')
    }
  }, [onToast])

  useEffect(() => {
    void loadAll()
    void api.reportIntimacy('daily_login').catch(() => undefined)
  }, [loadAll])

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, streamDraft])

  async function handleSwitchAvatar(id: 'a1' | 'a2' | 'a3') {
    try {
      const updated = await api.setTwinAvatar(id)
      setProfile(updated)
      onToast(`已切换伴学伙伴：${AVATARS.find((a) => a.id === id)?.name}`, 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '切换失败', 'error')
    }
  }

  async function handleLoadMore() {
    if (!nextBeforeId) return
    try {
      const older = await api.getTwinMessages(nextBeforeId, 30)
      setMessages((prev) => [...[...(older.items || [])].reverse(), ...prev])
      setNextBeforeId(older.next_before_id)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载历史失败', 'error')
    }
  }

  async function handleSend(textOverride?: string) {
    const content = (textOverride ?? input).trim()
    if (!content || streaming) return

    const ctrl = new AbortController()
    abortRef.current = ctrl
    setStreaming(true)
    setStreamDraft('')
    if (!textOverride) setInput('')

    const optimisticUser: TwinMessage = {
      id: -Date.now(),
      role: 'user',
      content,
      created_at: new Date().toISOString(),
    }
    setMessages((prev) => [...prev, optimisticUser])

    try {
      let acc = ''
      const done = await api.sendTwinMessageStream(content, {
        signal: ctrl.signal,
        onDelta: (chunk) => {
          acc += chunk
          setStreamDraft(acc)
        },
      })
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUser.id),
        done.user_message,
        done.message,
      ])
      setStreamDraft('')

      await api.reportIntimacy('chat').catch(() => undefined)
      const [prof, moodRes, memRes] = await Promise.all([
        api.getTwinProfile(),
        api.getTwinMood(),
        api.listTwinMemories(undefined, 1, 30),
      ])
      setProfile(prof)
      setMood(moodRes)
      setMemories(memRes.items || [])
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id))
      setInput(content)
      setStreamDraft('')
      if ((err as Error).name !== 'AbortError') {
        onToast(err instanceof Error ? err.message : '发送失败', 'error')
      } else {
        onToast('已停止生成，输入已保留', 'info')
      }
    } finally {
      abortRef.current = null
      setStreaming(false)
    }
  }

  async function handleSearchMemories() {
    if (!memQuery.trim()) return
    try {
      const res = await api.searchTwinMemories(memQuery.trim(), 8)
      setSearchResults(res.items || [])
      setPersonalizedEnabled(res.personalized_enabled)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '检索记忆失败', 'error')
    }
  }

  async function handleDeleteMemory(id: number) {
    try {
      await api.deleteTwinMemory(id)
      setMemories((prev) => prev.filter((m) => m.id !== id))
      setSearchResults((prev) => prev.filter((m) => m.id !== id))
      onToast('记忆条目已删除', 'success')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败', 'error')
    }
  }

  const intimacyPct = Math.min(100, ((profile?.intimacy ?? 0) % 100))

  return (
    <div className="page-full">
      <div style={{ display: 'grid', gridTemplateColumns: '300px 1fr', gap: 18, flex: 1, minHeight: 0 }}>
        {/* 左侧角色伴学栏：高清立绘 + 形象切换 + 关怀 + 长期记忆 */}
        <div className="col" style={{ minHeight: 0, overflow: 'hidden', gap: 14 }}>
          <div className="card" data-tour="twin-portrait" style={{ padding: 12, flexShrink: 0 }}>
            <div className="portrait-card">
              <img src={activeAvatar.img} alt={activeAvatar.name} />
              <div className="portrait-overlay">
                <div className="between">
                  <div>
                    <div style={{ fontFamily: 'var(--font-serif)', fontSize: 19, fontWeight: 700 }}>
                      {activeAvatar.name}
                    </div>
                    <div style={{ fontSize: 11.5, opacity: 0.8 }}>{activeAvatar.title}</div>
                  </div>
                  <span className="glass-pill" style={{ padding: '3px 9px', fontSize: 11 }}>
                    <Heart size={11} color="#e6b873" fill="#e6b873" /> Lv.{profile?.level ?? 1}
                  </span>
                </div>
                <div style={{ marginTop: 8 }}>
                  <div className="between" style={{ fontSize: 11, opacity: 0.78, marginBottom: 4 }}>
                    <span>{profile?.level_title || '初识同行'}</span>
                    <span>亲密度 {profile?.intimacy ?? 0}</span>
                  </div>
                  <div style={{ height: 4, borderRadius: 99, background: 'rgba(255,255,255,0.18)', overflow: 'hidden' }}>
                    <div style={{ width: `${intimacyPct}%`, height: '100%', background: '#e6b873' }} />
                  </div>
                </div>
              </div>
            </div>

            {/* 三套立绘缩略切换 */}
            <div className="between" style={{ marginTop: 10 }}>
              <span className="muted" style={{ fontSize: 12 }}>切换学伴形象</span>
              <div className="row" style={{ gap: 8 }}>
                {AVATARS.map((a) => (
                  <button
                    key={a.id}
                    className={`avatar-thumb ${activeAvatar.id === a.id ? 'active' : ''}`}
                    title={`${a.name} · ${a.desc}`}
                    onClick={() => void handleSwitchAvatar(a.id)}
                  >
                    <img src={a.img} alt={a.name} />
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 主动关怀 */}
          {proactive.length > 0 && (
            <div className="card" style={{ padding: 14, flexShrink: 0, background: 'var(--gold-soft)', borderColor: 'var(--border-strong)' }}>
              <div className="row" style={{ marginBottom: 6, color: 'var(--accent)', fontWeight: 600, fontSize: 13 }}>
                <Bell size={14} /> 学伴主动关怀
              </div>
              <div className="col" style={{ gap: 6, maxHeight: 110, overflowY: 'auto' }}>
                {proactive.map((p) => (
                  <div key={p.id} style={{ fontSize: 12.5 }}>
                    <strong>{p.title}：</strong>
                    <span style={{ color: 'var(--text-secondary)' }}>{p.content}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 长期记忆抽屉 */}
          <div className="card" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 14 }}>
            <div className="between" style={{ marginBottom: 10 }}>
              <span className="row" style={{ gap: 6, fontWeight: 600, fontSize: 13.5 }}>
                <BookMarked size={14} color="var(--accent)" /> 长期记忆
              </span>
              <div className="tabs">
                <button className={`tab ${memTab === 'list' ? 'active' : ''}`} style={{ padding: '4px 9px', fontSize: 11.5 }} onClick={() => setMemTab('list')}>
                  全部 ({memories.length})
                </button>
                <button className={`tab ${memTab === 'search' ? 'active' : ''}`} style={{ padding: '4px 9px', fontSize: 11.5 }} onClick={() => setMemTab('search')}>
                  检索
                </button>
              </div>
            </div>

            {!personalizedEnabled && (
              <div className="badge badge-warning" style={{ marginBottom: 8 }}>
                已在隐私设置停用记忆提炼
              </div>
            )}

            {memTab === 'search' && (
              <div className="row" style={{ marginBottom: 8, gap: 6 }}>
                <input
                  className="input"
                  style={{ padding: '6px 10px', fontSize: 12.5 }}
                  placeholder="搜索记忆..."
                  value={memQuery}
                  onChange={(e) => setMemQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleSearchMemories()}
                />
                <button className="btn btn-primary btn-sm" onClick={() => void handleSearchMemories()}>
                  <Search size={13} />
                </button>
              </div>
            )}

            <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 7 }}>
              {(memTab === 'list' ? memories : searchResults).length === 0 ? (
                <div className="muted" style={{ textAlign: 'center', padding: '18px 8px', fontSize: 12 }}>
                  {memTab === 'list' ? '对话中提到的目标与弱点会自动沉淀到这里' : '输入关键词搜索记忆'}
                </div>
              ) : (
                (memTab === 'list' ? memories : searchResults).map((mem) => (
                  <div key={mem.id} className="card-subtle" style={{ padding: '8px 10px' }}>
                    <div className="between" style={{ marginBottom: 3 }}>
                      <span className="badge" style={{ fontSize: 10.5 }}>
                        {MEMORY_TYPE_LABELS[mem.memory_type] || mem.memory_type}
                      </span>
                      <button
                        className="btn btn-ghost btn-sm"
                        style={{ padding: 3, color: 'var(--danger)' }}
                        title="删除记忆"
                        onClick={() => void handleDeleteMemory(mem.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>{mem.content}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* 右侧：宽舒居中对话舞台 */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, padding: '16px 22px 18px' }}>
          <div className="between" style={{ paddingBottom: 12, borderBottom: '1px solid var(--border-subtle)' }}>
            <div>
              <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: 20, margin: 0 }}>
                与 {activeAvatar.name} 对话
              </h1>
              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                {mood?.label ? `当前状态：${mood.label}` : activeAvatar.desc}
              </div>
            </div>
            {mood?.reduce_push && <span className="badge badge-warning">温和陪伴模式</span>}
          </div>

          <div className="chat-stream">
            <div className="chat-column">
              {nextBeforeId && (
                <div style={{ textAlign: 'center' }}>
                  <button className="btn btn-sm btn-ghost" onClick={() => void handleLoadMore()}>
                    查看更早对话记录
                  </button>
                </div>
              )}

              {messages.length === 0 && !streaming && (
                <div className="empty-state" style={{ paddingTop: 48 }}>
                  <img
                    src={activeAvatar.img}
                    alt={activeAvatar.name}
                    style={{
                      width: 82,
                      height: 82,
                      borderRadius: 22,
                      objectFit: 'cover',
                      border: '2px solid var(--border-strong)',
                      boxShadow: 'var(--shadow)',
                    }}
                  />
                  <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, color: 'var(--text-primary)', marginTop: 4 }}>
                    晚上好，今天想从哪一科开始？
                  </div>
                  <div className="muted">随时聊聊学习计划、困惑或心情，我会陪你稳步推进</div>
                  <div className="chips" style={{ justifyContent: 'center', marginTop: 8, maxWidth: 560 }}>
                    {QUICK_PROMPTS.map((q) => (
                      <button key={q} className="chip" onClick={() => void handleSend(q)}>
                        <Sparkles size={11} style={{ marginRight: 5, verticalAlign: -1 }} />
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m) => (
                <div key={m.id} className={`bubble-row ${m.role}`}>
                  {m.role === 'assistant' && (
                    <div className="chat-avatar">
                      <img src={activeAvatar.img} alt={activeAvatar.name} />
                    </div>
                  )}
                  <div className="bubble">
                    <MarkdownView content={m.content} />
                    <div
                      style={{
                        fontSize: 11,
                        opacity: 0.55,
                        marginTop: 6,
                        textAlign: m.role === 'user' ? 'right' : 'left',
                      }}
                    >
                      {new Date(m.created_at).toLocaleTimeString()}
                    </div>
                  </div>
                </div>
              ))}

              {streaming && (
                <div className="bubble-row assistant">
                  <div className="chat-avatar">
                    <img src={activeAvatar.img} alt={activeAvatar.name} />
                  </div>
                  <div className="bubble">
                    <MarkdownView content={streamDraft || '正在斟酌回复...'} />
                  </div>
                </div>
              )}
              <div ref={streamEndRef} />
            </div>
          </div>

          <div style={{ maxWidth: 780, width: '100%', margin: '6px auto 0' }}>
            <div className="composer-box">
              <textarea
                placeholder={`给 ${activeAvatar.name} 发消息…（Enter 发送，Shift+Enter 换行）`}
                maxLength={500}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
              />
              {streaming ? (
                <button className="btn btn-danger" onClick={() => abortRef.current?.abort()}>
                  <Square size={14} /> 停止
                </button>
              ) : (
                <button className="btn btn-primary" disabled={!input.trim()} onClick={() => void handleSend()}>
                  <Send size={14} /> 发送
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
