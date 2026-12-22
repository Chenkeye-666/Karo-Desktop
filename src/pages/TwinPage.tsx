import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, BookMarked, Heart, Search, Send, Sparkles, Square, Trash2 } from 'lucide-react'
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

const AVATARS: Array<{ id: 'a1' | 'a2' | 'a3'; name: string; desc: string }> = [
  { id: 'a1', name: '星屿 · 温和知性', desc: '沉稳鼓励、条理清晰' },
  { id: 'a2', name: '曦光 · 元气同行', desc: '积极鼓劲、节奏明快' },
  { id: 'a3', name: '青岚 · 理性教练', desc: '直击要点、数据驱动' },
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

  // 右侧抽屉：长期记忆管理 & 检索
  const [memTab, setMemTab] = useState<'list' | 'search'>('list')
  const [memories, setMemories] = useState<TwinMemoryItem[]>([])
  const [memQuery, setMemQuery] = useState('')
  const [searchResults, setSearchResults] = useState<TwinMemoryItem[]>([])
  const [personalizedEnabled, setPersonalizedEnabled] = useState(true)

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
      // 后端按 id 倒序返回，聊天窗正序展示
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
      onToast('学伴形象已切换', 'success')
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

  async function handleSend() {
    const content = input.trim()
    if (!content || streaming) return

    const ctrl = new AbortController()
    abortRef.current = ctrl
    setStreaming(true)
    setStreamDraft('')
    setInput('')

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

      // 亲密度 + 刷新情绪和记忆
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
      // 中断或失败：恢复输入框，撤掉乐观消息（后端断流不落库）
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

  function handleStop() {
    abortRef.current?.abort()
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

  return (
    <div className="page-full">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <Sparkles size={22} color="var(--accent)" />
            AI 学伴 · {profile?.avatar_label || '星屿'}
          </h1>
          <p className="page-desc">
            流式陪伴对话 · 实时情绪感知（{mood?.label || '平静'}）· V0.3 长期记忆自动提炼与注入
          </p>
        </div>

        <div className="row">
          <span className="badge badge-gold">
            <Heart size={12} /> 亲密度 {profile?.intimacy ?? 0} · Lv.{profile?.level ?? 1} {profile?.level_title || ''}
          </span>
          <div className="tabs">
            {AVATARS.map((a) => (
              <button
                key={a.id}
                className={`tab ${profile?.avatar_id === a.id ? 'active' : ''}`}
                title={a.desc}
                onClick={() => void handleSwitchAvatar(a.id)}
              >
                {a.name.split(' · ')[0]}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 主区域：左聊天 + 右记忆与关怀 */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: 16, flex: 1, minHeight: 0 }}>
        {/* 左侧对话 */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {mood && (
            <div
              className="between"
              style={{
                padding: '8px 12px',
                borderRadius: 10,
                background: 'var(--bg-input)',
                border: '1px solid var(--border)',
                marginBottom: 10,
                fontSize: 12.5,
              }}
            >
              <span>
                当前情绪：<strong>{mood.label}</strong> · 语气策略：{mood.tone_guidance || mood.tone}
              </span>
              {mood.reduce_push && <span className="badge badge-warning">低落安抚模式</span>}
            </div>
          )}

          <div className="chat-stream">
            {nextBeforeId && (
              <div style={{ textAlign: 'center' }}>
                <button className="btn btn-sm" onClick={() => void handleLoadMore()}>
                  加载更早对话
                </button>
              </div>
            )}

            {messages.length === 0 && !streaming && (
              <div className="empty-state">
                和你的 AI 学伴聊聊今天的备考计划、难题困扰或情绪状态吧（支持自动沉淀长期记忆）
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={`bubble-row ${m.role}`}>
                <div className="bubble">
                  <MarkdownView content={m.content} />
                  <div
                    style={{
                      fontSize: 11,
                      opacity: 0.65,
                      marginTop: 5,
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
                <div className="bubble">
                  <MarkdownView content={streamDraft || '正在思考中...'} />
                </div>
              </div>
            )}
            <div ref={streamEndRef} />
          </div>

          <div className="row" style={{ marginTop: 12, alignItems: 'flex-end' }}>
            <textarea
              className="textarea"
              style={{ minHeight: 54, maxHeight: 140 }}
              placeholder="输入消息，Enter 发送，Shift+Enter 换行（≤500 字）"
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
              <button className="btn btn-danger" style={{ height: 54 }} onClick={handleStop}>
                <Square size={15} /> 停止
              </button>
            ) : (
              <button
                className="btn btn-primary"
                style={{ height: 54, padding: '0 20px' }}
                disabled={!input.trim()}
                onClick={() => void handleSend()}
              >
                <Send size={15} /> 发送
              </button>
            )}
          </div>
        </div>

        {/* 右侧：主动关怀 + 长期记忆 */}
        <div className="col" style={{ minHeight: 0, overflow: 'hidden' }}>
          <div className="card" style={{ flexShrink: 0 }}>
            <div className="card-title">
              <span className="row" style={{ gap: 6 }}>
                <Bell size={15} color="var(--gold)" /> 主动关怀
              </span>
              <span className="muted">{proactive.length} 条</span>
            </div>
            {proactive.length === 0 ? (
              <div className="muted">当前时段暂无待触发主动关怀（遵守夜间静默与日上限）</div>
            ) : (
              <div className="col" style={{ gap: 8, maxHeight: 150, overflowY: 'auto' }}>
                {proactive.map((p) => (
                  <div
                    key={p.id}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'var(--gold-soft)',
                      border: '1px solid rgba(255,221,166,0.2)',
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{p.title}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>{p.content}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div className="card-title">
              <span className="row" style={{ gap: 6 }}>
                <BookMarked size={15} color="var(--accent)" /> 长期记忆
              </span>
              <div className="tabs">
                <button className={`tab ${memTab === 'list' ? 'active' : ''}`} onClick={() => setMemTab('list')}>
                  全部 ({memories.length})
                </button>
                <button className={`tab ${memTab === 'search' ? 'active' : ''}`} onClick={() => setMemTab('search')}>
                  检索
                </button>
              </div>
            </div>

            {!personalizedEnabled && (
              <div className="badge badge-warning" style={{ marginBottom: 8 }}>
                已在隐私设置关闭个性化记忆提炼
              </div>
            )}

            {memTab === 'search' && (
              <div className="row" style={{ marginBottom: 10 }}>
                <input
                  className="input"
                  placeholder="输入关键词做 BM25+ 记忆召回"
                  value={memQuery}
                  onChange={(e) => setMemQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleSearchMemories()}
                />
                <button className="btn btn-primary btn-sm" onClick={() => void handleSearchMemories()}>
                  <Search size={14} />
                </button>
              </div>
            )}

            <div className="col" style={{ flex: 1, overflowY: 'auto', gap: 8 }}>
              {(memTab === 'list' ? memories : searchResults).length === 0 ? (
                <div className="empty-state" style={{ padding: '24px 8px' }}>
                  {memTab === 'list'
                    ? '多和学伴聊几句目标、薄弱点或习惯，系统会自动沉淀长期记忆'
                    : '输入关键词搜索相关记忆'}
                </div>
              ) : (
                (memTab === 'list' ? memories : searchResults).map((mem) => (
                  <div
                    key={mem.id}
                    style={{
                      padding: '9px 10px',
                      borderRadius: 10,
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="between" style={{ marginBottom: 4 }}>
                      <span className="badge">{mem.memory_type}</span>
                      <button
                        className="btn btn-sm btn-danger"
                        style={{ padding: '2px 6px' }}
                        title="删除该记忆"
                        onClick={() => void handleDeleteMemory(mem.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <div style={{ fontSize: 13 }}>{mem.content}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
