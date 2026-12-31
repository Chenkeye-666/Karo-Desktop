import type {
  ApiMeta,
  BrainCitation,
  BrainDiary,
  BrainFile,
  BrainFlashcard,
  BrainNote,
  DataRequestItem,
  LoginDevice,
  LosFeedbackAction,
  LosProfile,
  LosSignalEvaluateResult,
  LosSignalFeedbackResult,
  LosSignalListResult,
  LosSignalModule,
  LosWeeklyReport,
  PalaceItem,
  PalaceItemType,
  PalaceLinkType,
  PalaceReviewResult,
  PalaceRewardItem,
  PalaceRoom,
  PalaceRoomSummary,
  PalaceRoomTheme,
  PalaceShelfBook,
  SolveHintResult,
  SolveOcrResult,
  SolveSessionDetail,
  SolveVariantResult,
  TimerCheckin,
  TimerMode,
  TimerMonthStats,
  TimerSession,
  TimerStats,
  TwinAvatarId,
  TwinAgentClientAction,
  TwinMemoryItem,
  TwinMessage,
  TwinMood,
  TwinProactiveItem,
  TwinProactiveReplyResponse,
  TwinProfile,
  TwinQuickScene,
  TwinStudySession,
  TwinStudyStepStatus,
  TwinToolRunItem,
  CustomPersonaPayload,
  UserAccount,
  UserProfile,
  WrongQuestion,
} from '../types/api'

export class KaroApiError extends Error {
  public readonly status: number
  public readonly code: string

  constructor(message: string, status = 0, code = 'NETWORK_ERROR') {
    super(message)
    this.name = 'KaroApiError'
    this.status = status
    this.code = code
  }
}

const TOKEN_STORAGE_KEY = 'karo_desktop_jwt'
const DEVICE_STORAGE_KEY = 'karo_desktop_device_id'

function getDeviceId(): string {
  let id = localStorage.getItem(DEVICE_STORAGE_KEY)
  if (!id) {
    id = `desktop-win-${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem(DEVICE_STORAGE_KEY, id)
  }
  return id
}

function getClientTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (tz && tz.includes('/') && !tz.startsWith('Etc/Unknown') && tz !== 'Asia/Beijing') {
      return tz
    }
  } catch {
    // ignore
  }
  return 'Asia/Shanghai'
}

export interface StreamHandlers<TDone = unknown> {
  onDelta: (text: string) => void
  onToolCall?: (ev: { call_id: string; name: string; label: string; args?: Record<string, unknown> }) => void
  onToolResult?: (ev: {
    call_id: string
    name: string
    label: string
    ok: boolean
    summary: string
    client_action?: TwinAgentClientAction
  }) => void
  onDone?: (data: TDone) => void
  signal?: AbortSignal
}

class KaroApiClient {
  private baseUrl = 'http://127.0.0.1:15080/api/v1'
  private serverOffsetMs = 0
  private autoLoginPromise: Promise<string> | null = null
  private autoLoginPhone = '13800000001'

  public setBaseUrl(url: string) {
    this.baseUrl = url.replace(/\/+$/, '')
  }

  public getBaseUrl(): string {
    return this.baseUrl
  }

  public setAutoLoginPhone(phone: string) {
    if (/^1[3-9]\d{9}$/.test(phone.trim())) {
      this.autoLoginPhone = phone.trim()
    }
  }

  public getCurrentDeviceId(): string {
    return getDeviceId()
  }

  public getToken(): string {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || ''
  }

  public setToken(token: string) {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token)
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY)
    }
  }

  public getSyncedNow(): Date {
    return new Date(Date.now() + this.serverOffsetMs)
  }

  private syncClock(meta?: ApiMeta) {
    if (!meta?.server_time) return
    const ms = Date.parse(meta.server_time)
    if (!Number.isNaN(ms)) {
      this.serverOffsetMs = ms - Date.now()
    }
  }

  public async ensureAuthenticated(): Promise<string> {
    const existing = this.getToken()
    if (existing) {
      try {
        await this.requestRaw<UserAccount>('GET', '/account/me', { auth: true, retryOn401: false })
        return existing
      } catch (err) {
        if (err instanceof KaroApiError && err.status === 401) {
          this.setToken('')
        } else {
          throw err
        }
      }
    }
    return this.performAutoLogin()
  }

  public async performAutoLogin(phoneOverride?: string): Promise<string> {
    if (this.autoLoginPromise) return this.autoLoginPromise
    const targetPhone = phoneOverride && /^1[3-9]\d{9}$/.test(phoneOverride) ? phoneOverride : this.autoLoginPhone

    this.autoLoginPromise = (async () => {
      const otpRes = await this.requestRaw<{ dev_code?: string; expires_in?: number }>(
        'POST',
        '/account/otp/send',
        {
          auth: false,
          retryOn401: false,
          body: { phone: targetPhone },
        }
      )
      const code = otpRes.dev_code
      if (!code) {
        throw new KaroApiError('本地后端未返回开发验证码，请检查 APP_ENV 配置', 400, 'OTP_DEV_CODE_MISSING')
      }
      const loginRes = await this.requestRaw<{ access_token: string; is_new: boolean; user: UserAccount }>(
        'POST',
        '/account/login',
        {
          auth: false,
          retryOn401: false,
          body: {
            phone: targetPhone,
            code,
            device_id: getDeviceId(),
            platform: 'desktop',
          },
        }
      )
      this.setToken(loginRes.access_token)
      return loginRes.access_token
    })().finally(() => {
      this.autoLoginPromise = null
    })

    return this.autoLoginPromise
  }

  private buildHeaders(auth: boolean, extra?: Record<string, string>): Headers {
    const headers = new Headers(extra || {})
    headers.set('X-Client-Timezone', getClientTimezone())
    if (auth) {
      const token = this.getToken()
      if (token) {
        headers.set('Authorization', `Bearer ${token}`)
      }
    }
    return headers
  }

  private async requestRaw<T>(
    method: string,
    path: string,
    options?: {
      auth?: boolean
      retryOn401?: boolean
      body?: unknown
      query?: Record<string, string | number | boolean | undefined | null>
      formData?: FormData
      extraHeaders?: Record<string, string>
      signal?: AbortSignal
    }
  ): Promise<T> {
    const auth = options?.auth ?? true
    const retryOn401 = options?.retryOn401 ?? true

    let url = `${this.baseUrl}${path}`
    if (options?.query) {
      const params = new URLSearchParams()
      for (const [k, v] of Object.entries(options.query)) {
        if (v !== undefined && v !== null && v !== '') {
          params.set(k, String(v))
        }
      }
      const qs = params.toString()
      if (qs) url += (url.includes('?') ? '&' : '?') + qs
    }

    const headers = this.buildHeaders(auth, options?.extraHeaders)
    let fetchBody: BodyInit | undefined
    if (options?.formData) {
      fetchBody = options.formData
    } else if (options?.body !== undefined) {
      headers.set('Content-Type', 'application/json')
      fetchBody = JSON.stringify(options.body)
    }

    const res = await fetch(url, {
      method,
      headers,
      body: fetchBody,
      signal: options?.signal,
    })

    if (res.status === 401 && auth && retryOn401) {
      this.setToken('')
      await this.performAutoLogin()
      return this.requestRaw<T>(method, path, { ...options, retryOn401: false })
    }

    const text = await res.text()
    let parsed: { data?: T; error?: { code?: string; message?: string }; meta?: ApiMeta } | null = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = null
    }

    if (parsed?.meta) {
      this.syncClock(parsed.meta)
    }

    if (!res.ok) {
      const code = parsed?.error?.code || `HTTP_${res.status}`
      const msg = parsed?.error?.message || `请求失败 (${res.status})`
      throw new KaroApiError(msg, res.status, code)
    }

    return (parsed?.data ?? {}) as T
  }

  private async streamNdjson<TDone>(
    path: string,
    body: unknown,
    handlers: StreamHandlers<TDone>
  ): Promise<TDone> {
    const run = async (allowRetry401: boolean): Promise<TDone> => {
      const headers = this.buildHeaders(true, {
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson',
      })
      const res = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: handlers.signal,
      })

      if (res.status === 401 && allowRetry401) {
        this.setToken('')
        await this.performAutoLogin()
        return run(false)
      }

      if (!res.ok) {
        const errText = await res.text()
        try {
          const parsed = JSON.parse(errText)
          throw new KaroApiError(
            parsed?.error?.message || `流式请求失败 (${res.status})`,
            res.status,
            parsed?.error?.code || `HTTP_${res.status}`
          )
        } catch (err) {
          if (err instanceof KaroApiError) throw err
          throw new KaroApiError(errText || `流式请求失败 (${res.status})`, res.status)
        }
      }

      if (!res.body) {
        throw new KaroApiError('响应缺少可读流', 502, 'STREAM_INTERRUPTED')
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder('utf-8')
      let buffer = ''
      let donePayload: TDone | undefined
      let gotDone = false

      const processLine = (rawLine: string) => {
        const line = rawLine.trim()
        if (!line) return
        const obj = JSON.parse(line)
        if (obj.error) {
          throw new KaroApiError(
            obj.error.message || '生成中断，请重试',
            502,
            obj.error.code || 'STREAM_INTERRUPTED'
          )
        }
        if (obj.type === 'delta' && typeof obj.text === 'string') {
          handlers.onDelta(obj.text)
        } else if (obj.type === 'tool_call') {
          handlers.onToolCall?.({
            call_id: String(obj.call_id || ''),
            name: String(obj.name || ''),
            label: String(obj.label || obj.name || '执行工具'),
            args: obj.args && typeof obj.args === 'object' ? obj.args : undefined,
          })
        } else if (obj.type === 'tool_result') {
          handlers.onToolResult?.({
            call_id: String(obj.call_id || ''),
            name: String(obj.name || ''),
            label: String(obj.label || obj.name || '执行工具'),
            ok: Boolean(obj.ok),
            summary: String(obj.summary || ''),
            client_action: obj.client_action || undefined,
          })
        } else if (obj.type === 'done') {
          gotDone = true
          donePayload = obj.data as TDone
          handlers.onDone?.(donePayload)
        }
      }

      while (true) {
        const { value, done } = await reader.read()
        if (value) {
          buffer += decoder.decode(value, { stream: !done })
          let nlIdx = buffer.indexOf('\n')
          while (nlIdx !== -1) {
            const line = buffer.slice(0, nlIdx)
            buffer = buffer.slice(nlIdx + 1)
            processLine(line)
            nlIdx = buffer.indexOf('\n')
          }
        }
        if (done) {
          const rest = buffer + decoder.decode()
          if (rest.trim()) {
            processLine(rest)
          }
          break
        }
      }

      if (!gotDone) {
        throw new KaroApiError('生成未完整结束，请重试', 502, 'STREAM_INTERRUPTED')
      }
      return donePayload as TDone
    }

    return run(true)
  }

  // ==================== Account ====================
  getMe() {
    return this.requestRaw<UserAccount>('GET', '/account/me')
  }
  updateMe(payload: Partial<Pick<UserAccount, 'nickname' | 'avatar_url' | 'grade' | 'major' | 'goal'>>) {
    return this.requestRaw<UserAccount>('PATCH', '/account/me', { body: payload })
  }
  getProfile() {
    return this.requestRaw<UserProfile>('GET', '/account/profile')
  }
  updatePrivacy(payload: { show_online?: boolean; personalized_rec?: boolean; push_enabled?: boolean }) {
    return this.requestRaw<{ show_online: boolean; personalized_rec: boolean; push_enabled: boolean }>(
      'PUT',
      '/account/privacy',
      { body: payload }
    )
  }
  submitQuestionnaire(answers: Array<{ question_id: string; value: unknown }>, version?: string) {
    return this.requestRaw<UserProfile>('POST', '/account/questionnaire', {
      body: version ? { answers, questionnaire_version: version } : { answers },
    })
  }
  getDevices() {
    return this.requestRaw<{ items: LoginDevice[] }>('GET', '/account/devices')
  }
  revokeDevice(id: number) {
    return this.requestRaw<Record<string, never>>('DELETE', `/account/devices/${id}`)
  }
  createDataExport(includeModules?: string[]) {
    return this.requestRaw<{ request: DataRequestItem; export_data: Record<string, unknown> }>(
      'POST',
      '/account/data-export',
      { body: includeModules ? { format: 'json', include_modules: includeModules } : { format: 'json' } }
    )
  }
  listDataRequests(page = 1, pageSize = 20) {
    return this.requestRaw<{ items: DataRequestItem[]; total: number; page: number }>(
      'GET',
      '/account/data-requests',
      { query: { page, page_size: pageSize } }
    )
  }
  requestAccountDelete(confirmText: string, reason = '') {
    return this.requestRaw<DataRequestItem>('POST', '/account/delete-request', {
      body: { confirm_text: confirmText, reason },
    })
  }
  cancelAccountDelete(reason = '') {
    return this.requestRaw<DataRequestItem>('POST', '/account/delete-request/cancel', {
      body: { reason },
    })
  }

  // ==================== Timer ====================
  getActiveTimer() {
    return this.requestRaw<{ session: TimerSession | null }>('GET', '/timer/sessions/active')
  }
  startTimer(payload: {
    mode: TimerMode
    subject_tag?: string
    planned_sec?: number
    target_end_at?: string
  }) {
    return this.requestRaw<{ session: TimerSession }>('POST', '/timer/sessions', { body: payload })
  }
  updateTimer(id: number, action: 'pause' | 'resume' | 'heartbeat') {
    return this.requestRaw<{ session: TimerSession }>('PATCH', `/timer/sessions/${id}`, { body: { action } })
  }
  completeTimer(id: number) {
    return this.requestRaw<{ session: TimerSession; checkin: TimerCheckin | null }>(
      'POST',
      `/timer/sessions/${id}/complete`,
      { extraHeaders: { 'Idempotency-Key': `complete-${id}-${Date.now()}` } }
    )
  }
  abortTimer(id: number) {
    return this.requestRaw<{ session: TimerSession }>('POST', `/timer/sessions/${id}/abort`)
  }
  interruptTimer(id: number, count = 1) {
    return this.requestRaw<{ session: TimerSession }>('POST', `/timer/sessions/${id}/interrupt`, {
      body: { count },
    })
  }
  listTimerSessions(limit = 30, subjectTag?: string) {
    return this.requestRaw<{ items: TimerSession[] }>('GET', '/timer/sessions', {
      query: { limit, subject_tag: subjectTag },
    })
  }
  getTimerStats(range: 'today' | 'week' = 'today', subjectTag?: string) {
    return this.requestRaw<TimerStats>('GET', '/timer/stats', {
      query: { range, subject_tag: subjectTag },
    })
  }
  getTimerMonthStats(month?: string, subjectTag?: string) {
    return this.requestRaw<TimerMonthStats>('GET', '/timer/stats/month', {
      query: { month, subject_tag: subjectTag },
    })
  }

  // ==================== Twin ====================
  getTwinProfile() {
    return this.requestRaw<TwinProfile>('GET', '/twin/profile')
  }
  setTwinAvatar(avatarId: TwinAvatarId) {
    return this.requestRaw<TwinProfile>('POST', '/twin/config', { body: { avatar_id: avatarId } })
  }
  getTwinMood() {
    return this.requestRaw<TwinMood>('GET', '/twin/mood')
  }
  resetTwinMood(emotion: 'calm' | 'happy' | 'anxious' | 'crushed' = 'calm') {
    return this.requestRaw<TwinMood>('POST', '/twin/mood/reset', { body: { emotion } })
  }
  getTwinMessages(beforeId?: number, limit = 30, avatarId?: TwinAvatarId) {
    return this.requestRaw<{ items: TwinMessage[]; next_before_id: number | null }>('GET', '/twin/messages', {
      query: { before_id: beforeId, limit, avatar_id: avatarId },
    })
  }
  clearTwinMessages(avatarId?: TwinAvatarId) {
    return this.requestRaw<{ avatar_id: TwinAvatarId; deleted_count: number }>('DELETE', '/twin/messages', {
      query: { avatar_id: avatarId },
    })
  }
  deleteTwinMessage(messageId: number) {
    return this.requestRaw<{ deleted: boolean; id: number }>('DELETE', `/twin/messages/${messageId}`)
  }
  sendTwinMessageStream(
    content: string,
    handlers: StreamHandlers<{
      user_message: TwinMessage
      message: TwinMessage
      tool_runs?: TwinToolRunItem[]
      client_actions?: TwinAgentClientAction[]
      study_session?: TwinStudySession | null
    }>,
    options?: {
      avatar_id?: TwinAvatarId
      user_call_name?: string
      quick_scene?: TwinQuickScene
      study_session_id?: number | null
      custom_persona?: CustomPersonaPayload
    }
  ) {
    return this.streamNdjson<{
      user_message: TwinMessage
      message: TwinMessage
      tool_runs?: TwinToolRunItem[]
      client_actions?: TwinAgentClientAction[]
      study_session?: TwinStudySession | null
    }>(
      '/twin/messages',
      {
        content,
        ...(options?.avatar_id ? { avatar_id: options.avatar_id } : {}),
        ...(options?.user_call_name ? { user_call_name: options.user_call_name } : {}),
        ...(options?.quick_scene ? { quick_scene: options.quick_scene } : {}),
        ...(options?.study_session_id ? { study_session_id: options.study_session_id } : {}),
        ...(options?.custom_persona ? { custom_persona: options.custom_persona } : {}),
      },
      handlers
    )
  }
  listTwinStudySessions() {
    return this.requestRaw<{ active: TwinStudySession | null; items: TwinStudySession[] }>(
      'GET',
      '/twin/study-sessions'
    )
  }
  createTwinStudySession(payload: {
    title?: string
    subject_tag?: string
    avatar_id?: TwinAvatarId
    source_file_id?: number | null
    steps?: Array<string | { title: string; chunk_start?: number; chunk_end?: number }>
  }) {
    return this.requestRaw<TwinStudySession>('POST', '/twin/study-sessions', { body: payload })
  }
  updateTwinStudySession(
    sessionId: number,
    payload: {
      title?: string
      subject_tag?: string
      current_step_index?: number
      next_chunk_offset?: number
      status?: 'active' | 'completed' | 'archived'
      step_index?: number
      step_status?: TwinStudyStepStatus
      step_note?: string
    }
  ) {
    return this.requestRaw<TwinStudySession>('PATCH', `/twin/study-sessions/${sessionId}`, {
      body: payload,
    })
  }
  deleteTwinStudySession(sessionId: number) {
    return this.requestRaw<{ deleted: boolean; id: number }>(
      'DELETE',
      `/twin/study-sessions/${sessionId}`
    )
  }
  reportIntimacy(eventType: 'chat' | 'proactive_click' | 'daily_login' | 'focus_complete', avatarId?: TwinAvatarId) {
    return this.requestRaw<{
      avatar_id?: TwinAvatarId
      intimacy: number
      delta?: number
      level?: number
      level_title?: string
    }>('POST', '/twin/intimacy', {
      body: { event_type: eventType, ...(avatarId ? { avatar_id: avatarId } : {}) },
    })
  }
  getTwinProactive(options?: {
    avatar_id?: TwinAvatarId
    call_name?: string
    companion_name?: string
    companion_style?: string
  }) {
    return this.requestRaw<{
      items: TwinProactiveItem[]
      push_enabled: boolean
      suppressed_reason: string | null
    }>('GET', '/twin/proactive', {
      query: {
        avatar_id: options?.avatar_id,
        call_name: options?.call_name,
        companion_name: options?.companion_name,
        companion_style: options?.companion_style,
      },
    })
  }
  replyTwinProactive(
    noteId: number,
    payload: {
      content: string
      avatar_id?: TwinAvatarId
      call_name?: string
      companion_name?: string
      companion_style?: string
      sync_to_chat?: boolean
    }
  ) {
    return this.requestRaw<TwinProactiveReplyResponse>('POST', `/twin/proactive/${noteId}/reply`, {
      body: payload,
    })
  }
  searchTwinMemories(query: string, topK = 5) {
    return this.requestRaw<{ items: TwinMemoryItem[]; personalized_enabled: boolean }>(
      'POST',
      '/twin/memory/search',
      { body: { query, top_k: topK } }
    )
  }
  listTwinMemories(memoryType?: string, page = 1, pageSize = 20) {
    return this.requestRaw<{
      items: TwinMemoryItem[]
      total: number
      page: number
      personalized_enabled: boolean
    }>('GET', '/twin/memories', {
      query: { memory_type: memoryType, page, page_size: pageSize },
    })
  }
  deleteTwinMemory(id: number) {
    return this.requestRaw<Record<string, never>>('DELETE', `/twin/memories/${id}`)
  }

  // ==================== Brain ====================
  uploadBrainFile(file: File, subjectTag: string) {
    const fd = new FormData()
    fd.append('file', file, file.name)
    fd.append('subject_tag', subjectTag)
    fd.append('filename', file.name)
    return this.requestRaw<BrainFile>('POST', '/brain/files', { formData: fd })
  }
  listBrainFiles(params?: { keyword?: string; file_type?: string; subject_tag?: string; page?: number; page_size?: number }) {
    return this.requestRaw<{ items: BrainFile[]; total: number; page: number }>('GET', '/brain/files', {
      query: params,
    })
  }
  getBrainFile(id: number) {
    return this.requestRaw<BrainFile>('GET', `/brain/files/${id}`)
  }
  deleteBrainFile(id: number) {
    return this.requestRaw<Record<string, never>>('DELETE', `/brain/files/${id}`)
  }
  listBrainNotes(params?: { keyword?: string; tag?: string; page?: number; page_size?: number }) {
    return this.requestRaw<{ items: BrainNote[]; total: number; page: number }>('GET', '/brain/notes', {
      query: params,
    })
  }
  getBrainNote(id: number) {
    return this.requestRaw<BrainNote>('GET', `/brain/notes/${id}`)
  }
  createBrainNote(payload: { title: string; content_md: string; tags: string[] }) {
    return this.requestRaw<BrainNote>('POST', '/brain/notes', { body: payload })
  }
  updateBrainNote(
    id: number,
    payload: { title?: string; content_md?: string; tags?: string[]; version?: number }
  ) {
    return this.requestRaw<BrainNote>('PATCH', `/brain/notes/${id}`, { body: payload })
  }
  deleteBrainNote(id: number) {
    return this.requestRaw<Record<string, never>>('DELETE', `/brain/notes/${id}`)
  }
  listBrainDiaries(params?: { start_date?: string; end_date?: string; page?: number; page_size?: number }) {
    return this.requestRaw<{ items: BrainDiary[]; total: number; page: number }>('GET', '/brain/diaries', {
      query: params,
    })
  }
  createBrainDiary(payload: { entry_date: string; mood: string; content: string }) {
    return this.requestRaw<BrainDiary>('POST', '/brain/diaries', { body: payload })
  }
  brainChatStream(
    question: string,
    scope: 'all' | 'file' | 'note',
    handlers: StreamHandlers<{ answer: string; citations: BrainCitation[] }>,
    options?: { companion_name?: string; companion_style?: string }
  ) {
    return this.streamNdjson<{ answer: string; citations: BrainCitation[] }>(
      '/brain/chat',
      {
        question,
        scope,
        ...(options?.companion_name ? { companion_name: options.companion_name } : {}),
        ...(options?.companion_style ? { companion_style: options.companion_style } : {}),
      },
      handlers
    )
  }
  listFlashcards(params?: { due_only?: boolean; subject_tag?: string; page?: number; page_size?: number }) {
    return this.requestRaw<{ items: BrainFlashcard[]; total: number; due_count: number; page: number }>(
      'GET',
      '/brain/flashcards',
      { query: params }
    )
  }
  createFlashcard(payload: {
    front: string
    back: string
    subject_tag: string
    source_type?: 'manual' | 'file' | 'note'
    source_id?: number | null
  }) {
    return this.requestRaw<BrainFlashcard>('POST', '/brain/flashcards', { body: payload })
  }
  reviewFlashcard(id: number, quality: number) {
    return this.requestRaw<BrainFlashcard>('POST', `/brain/flashcards/${id}/review`, {
      body: { quality },
    })
  }
  deleteFlashcard(id: number) {
    return this.requestRaw<Record<string, never>>('DELETE', `/brain/flashcards/${id}`)
  }
  brainAiAssist(payload: {
    mode: 'diary_summary' | 'feynman_eval' | 'flashcard_draft'
    companion_name?: string
    companion_style?: string
    text?: string
    source_title?: string
    subject_tag?: string
    front?: string
    back?: string
    attempt?: string
  }) {
    return this.requestRaw<{
      mode: string
      ai_powered: boolean
      suggested_mood?: string
      content?: string
      score?: number
      suggested_quality?: 1 | 3 | 4 | 5
      missed_points?: string[]
      feedback?: string
      front?: string
      back?: string
    }>('POST', '/brain/ai-assist', { body: payload })
  }

  // ==================== Solve ====================
  solveOcr(file: File, subjectTag?: string) {
    const fd = new FormData()
    fd.append('file', file, file.name)
    if (subjectTag) fd.append('subject_tag', subjectTag)
    return this.requestRaw<SolveOcrResult>('POST', '/solve/ocr', { formData: fd })
  }
  solveStream(
    payload: { source: 'photo' | 'manual'; subject_tag?: string; question_text: string; image_url?: string },
    handlers: StreamHandlers<{ session_id: number }>
  ) {
    return this.streamNdjson<{ session_id: number }>('/solve/sessions', payload, handlers)
  }
  getSolveSession(id: number) {
    return this.requestRaw<SolveSessionDetail>('GET', `/solve/sessions/${id}`)
  }
  listSolveSessions(params?: { subject_tag?: string; page?: number; page_size?: number }) {
    return this.requestRaw<{ items: SolveSessionDetail[]; total: number; page: number }>(
      'GET',
      '/solve/sessions',
      { query: params }
    )
  }
  getSolveHint(payload: {
    session_id?: number
    question_text?: string
    subject_tag?: string
    step: number
    stuck_point?: string
    companion_name?: string
    companion_style?: string
  }) {
    return this.requestRaw<SolveHintResult>('POST', '/solve/hints', { body: payload })
  }
  getSolveVariants(wrongId: number, count = 2) {
    return this.requestRaw<SolveVariantResult>('POST', '/solve/variants', {
      body: { wrong_id: wrongId, count },
    })
  }
  async createWrong(sessionId: number, wrongReason = ''): Promise<WrongQuestion> {
    const res = await this.requestRaw<{ wrong: WrongQuestion }>('POST', '/solve/wrongs', {
      body: wrongReason ? { session_id: sessionId, wrong_reason: wrongReason } : { session_id: sessionId },
    })
    return res.wrong
  }
  listWrongs(params?: { subject_tag?: string; review_status?: string }) {
    return this.requestRaw<{ items: WrongQuestion[] }>('GET', '/solve/wrongs', { query: params })
  }
  async updateWrong(
    id: number,
    payload: { wrong_reason?: string; review_status?: 'new' | 'reviewed' | 'mastered' }
  ): Promise<WrongQuestion> {
    const res = await this.requestRaw<{ wrong: WrongQuestion }>('PATCH', `/solve/wrongs/${id}`, {
      body: payload,
    })
    return res.wrong
  }
  deleteWrong(id: number) {
    return this.requestRaw<Record<string, never>>('DELETE', `/solve/wrongs/${id}`)
  }

  // ==================== Palace ====================
  getPalaceRoom(theme?: PalaceRoomTheme) {
    return this.requestRaw<{ room: PalaceRoom; items: PalaceItem[]; rooms?: PalaceRoomSummary[] }>(
      'GET',
      '/palace/room',
      { query: theme ? { theme } : undefined }
    )
  }
  updatePalaceRoom(payload: { theme: PalaceRoomTheme; name?: string }) {
    return this.requestRaw<{ room: PalaceRoom; items: PalaceItem[]; rooms?: PalaceRoomSummary[] }>(
      'PATCH',
      '/palace/room',
      { body: payload }
    )
  }
  async updatePalaceTheme(theme: PalaceRoomTheme): Promise<PalaceRoom> {
    const res = await this.updatePalaceRoom({ theme })
    return res.room
  }
  listPalaceItems(theme?: PalaceRoomTheme) {
    return this.requestRaw<{ items: PalaceItem[] }>('GET', '/palace/items', {
      query: theme ? { theme } : undefined,
    })
  }
  getPalaceRewards() {
    return this.requestRaw<{ items: PalaceRewardItem[] }>('GET', '/palace/rewards')
  }
  createPalaceItem(payload: {
    item_type: PalaceItemType
    grid_x: number
    grid_y: number
    name?: string
    skin_id?: string
    room_theme?: PalaceRoomTheme
  }) {
    return this.requestRaw<PalaceItem>('POST', '/palace/items', { body: payload })
  }
  updatePalaceItem(
    id: number,
    payload: {
      name?: string
      grid_x?: number
      grid_y?: number
      skin_id?: string
      target_room_theme?: PalaceRoomTheme
    }
  ) {
    return this.requestRaw<PalaceItem>('PATCH', `/palace/items/${id}`, { body: payload })
  }
  deletePalaceItem(id: number) {
    return this.requestRaw<Record<string, never>>('DELETE', `/palace/items/${id}`)
  }
  linkPalaceItem(id: number, linkType: Exclude<PalaceLinkType, 'none'>, linkId: number) {
    return this.requestRaw<PalaceItem>('POST', `/palace/items/${id}/link`, {
      body: { link_type: linkType, link_id: linkId },
    })
  }
  addPalaceShelfBook(
    itemId: number,
    payload: {
      link_type: Exclude<PalaceLinkType, 'none'>
      link_id: number
      title?: string
      spine_color?: string
    }
  ) {
    return this.requestRaw<{ item: PalaceItem; book: PalaceShelfBook }>(
      'POST',
      `/palace/items/${itemId}/books`,
      { body: payload }
    )
  }
  removePalaceShelfBook(itemId: number, bookId: number) {
    return this.requestRaw<{ item: PalaceItem }>(
      'DELETE',
      `/palace/items/${itemId}/books/${bookId}`
    )
  }
  reviewPalaceShelfBook(itemId: number, bookId: number) {
    return this.requestRaw<PalaceReviewResult>(
      'POST',
      `/palace/items/${itemId}/books/${bookId}/review`
    )
  }
  reviewPalaceItem(id: number) {
    return this.requestRaw<PalaceReviewResult>('POST', `/palace/items/${id}/review`)
  }

  // ==================== LOS ====================
  getLosProfile() {
    return this.requestRaw<LosProfile>('GET', '/los/profile')
  }
  rebuildLosProfile(options?: { include_ai?: boolean; companion_name?: string }) {
    return this.requestRaw<LosProfile>('POST', '/los/profile/rebuild', {
      body: options
        ? {
            include_ai: Boolean(options.include_ai),
            ...(options.companion_name ? { companion_name: options.companion_name } : {}),
          }
        : {},
    })
  }
  listLosSignals(options?: { target_module?: LosSignalModule; limit?: number }) {
    return this.requestRaw<LosSignalListResult>('GET', '/los/signals', {
      query: {
        target_module: options?.target_module,
        limit: options?.limit,
      },
    })
  }
  evaluateLosSignals(options?: {
    use_ai?: boolean
    max_signals?: number
    companion_name?: string
    companion_style?: string
  }) {
    return this.requestRaw<LosSignalEvaluateResult>('POST', '/los/signals/evaluate', {
      body: {
        use_ai: options?.use_ai ?? true,
        ...(options?.max_signals !== undefined ? { max_signals: options.max_signals } : {}),
        ...(options?.companion_name ? { companion_name: options.companion_name } : {}),
        ...(options?.companion_style ? { companion_style: options.companion_style } : {}),
      },
    })
  }
  submitLosSignalFeedback(
    signalId: number,
    payload: { action: LosFeedbackAction; note?: string; snooze_minutes?: number }
  ) {
    return this.requestRaw<LosSignalFeedbackResult>('POST', `/los/signals/${signalId}/feedback`, {
      body: payload,
    })
  }
  getLosWeeklyReport(options?: {
    week_offset?: number
    include_ai?: boolean
    companion_name?: string
    companion_style?: string
  }) {
    return this.requestRaw<LosWeeklyReport>('GET', '/los/weekly-report', {
      query: {
        week_offset: options?.week_offset ?? 0,
        include_ai: options?.include_ai ? '1' : '0',
        companion_name: options?.companion_name,
        companion_style: options?.companion_style,
      },
    })
  }
}

export const api = new KaroApiClient()
