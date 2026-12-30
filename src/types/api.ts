export interface ApiMeta {
  server_time: string
  request_id?: string
}

export interface ApiErrorBody {
  code: string
  message: string
}

export interface UserAccount {
  id: number
  phone: string
  nickname: string
  avatar_url: string
  grade: string
  major: string
  goal: string
  status?: string
  created_at?: string
  last_login_at?: string | null
}

export interface UserProfile {
  tags?: {
    personality?: string[]
    habits?: string[]
    aesthetic?: string[]
    weakness?: string[]
    emotion_tendency?: string[]
  }
  structured?: Record<string, Record<string, unknown>>
  derived_tags?: string[]
  questionnaire_version?: string
  completed_at?: string | null
  privacy?: {
    show_online: boolean
    personalized_rec: boolean
    push_enabled: boolean
  }
  // 兼容顶层平铺字段
  personality?: string[]
  habits?: string[]
  aesthetic?: string[]
  weakness?: string[]
  emotion_tendency?: string[]
  show_online?: boolean
  personalized_rec?: boolean
  push_enabled?: boolean
}

export interface LoginDevice {
  id: number
  device_id: string
  platform: string
  last_active_at: string | null
  created_at?: string | null
  revoked_at?: string | null
}

export interface DataRequestItem {
  id: number
  request_type: 'export' | 'delete'
  status: string
  reason?: string
  scheduled_at?: string | null
  completed_at?: string | null
  cancelled_at?: string | null
  created_at: string
  updated_at?: string | null
  result_summary?: Record<string, unknown> | null
}

// Timer
export type TimerMode = 'pomodoro' | 'focus' | 'countdown'
export type TimerStatus = 'ongoing' | 'paused' | 'completed' | 'aborted'

export interface TimerSession {
  id: number
  user_id: number
  mode: TimerMode
  planned_sec: number | null
  subject_tag: string | null
  status: TimerStatus
  start_at: string
  end_at: string | null
  target_end_at: string | null
  paused_at: string | null
  paused_sec: number
  duration_sec: number | null
  interrupted: boolean
  cutoff_by_max_duration: boolean
  interrupt_count: number
  elapsed_sec?: number
  created_at: string
  updated_at: string
}

export interface TimerCheckin {
  checkin_date: string
  streak: number
  total_days: number
}

export interface TimerStats {
  today_duration_sec: number
  week_duration_sec: number
  session_count: number
  valid_session_count: number
  streak: number
  total_checkin_days: number
}

export interface TimerMonthStats {
  month_duration_sec: number
  session_count: number
  valid_session_count: number
  month_checkin_days: number
}

// Twin
export type TwinPresetAvatarId = 'a1' | 'a2' | 'a3' | 'a4'
export type TwinAvatarId = TwinPresetAvatarId | 'custom' | `oc_${string}`
export type TwinQuickScene = 'scold' | 'comfort' | 'plan' | 'quiz' | 'chat' | 'tutor'

export interface CustomPersonaPayload {
  name: string
  title?: string
  style?: string
  catchphrase?: string
}

export interface TwinBondSummary {
  intimacy: number
  level: number
  level_title: string
}

export interface TwinProfile {
  avatar_id: TwinAvatarId
  avatar_label?: string
  intimacy: number
  level?: number
  level_title?: string
  emotion?: string
  personality?: string[]
  weakness?: string[]
  catchphrases?: string[]
  bonds?: Record<string, TwinBondSummary>
}

export interface TwinMood {
  emotion: string
  label: string
  mood_today: string
  tone: string
  tone_guidance: string
  reduce_push: boolean
  updated_at: string | null
}

export interface TwinMessage {
  id: number
  avatar_id?: TwinAvatarId
  role: 'user' | 'assistant'
  content: string
  emotion?: string | null
  created_at: string
}

export interface TwinMemoryItem {
  id: number
  memory_type: 'weakness' | 'goal' | 'habit' | 'emotion' | 'fact'
  content: string
  score?: number
  source_message_id?: number | null
  created_at: string
  updated_at?: string
}

export interface TwinAgentClientAction {
  target_module: LosSignalModule
  label: string
  payload: Record<string, unknown>
}

export interface TwinToolRunItem {
  call_id: string
  name: string
  label: string
  status?: 'running' | 'done' | 'error'
  ok?: boolean
  summary?: string
  client_action?: TwinAgentClientAction | null
}

export interface TwinProactiveReplyItem {
  id: number
  notification_id: number
  avatar_id: string
  role: 'user' | 'assistant'
  content: string
  ai_generated: boolean
  created_at: string
}

export interface TwinProactiveItem {
  id: number
  avatar_id?: string
  scene: string
  title: string
  content: string
  status: string
  ai_generated?: boolean
  author_avatar_id?: string | null
  created_at: string
  replies?: TwinProactiveReplyItem[]
}

export interface TwinProactiveReplyResponse {
  note: TwinProactiveItem
  user_reply: TwinProactiveReplyItem
  assistant_reply: TwinProactiveReplyItem
  intimacy_delta: number
  intimacy: number
  level: number
  level_title: string
  synced_to_chat: boolean
}

export type TwinStudyStepStatus = 'pending' | 'in_progress' | 'done' | 'review'

export interface TwinStudyStep {
  id: string
  title: string
  status: TwinStudyStepStatus
  chunk_start?: number
  chunk_end?: number
  note?: string
}

export interface TwinStudySession {
  id: number
  avatar_id: TwinAvatarId
  title: string
  subject_tag: string
  source_file_id: number | null
  source_file_title: string
  next_chunk_offset: number
  steps: TwinStudyStep[]
  current_step_index: number
  current_step: TwinStudyStep | null
  total_steps: number
  done_steps: number
  review_steps: number
  progress_pct: number
  status: 'active' | 'completed' | 'archived'
  created_at: string
  updated_at: string
}

// Brain
export interface BrainFile {
  id: number
  title: string
  file_type: 'pdf' | 'image' | 'word' | 'txt'
  oss_url?: string
  hash?: string
  subject_tag: string
  parse_status: 'parsing' | 'ok' | 'failed'
  summary: string
  chunks?: Array<{ seq: number; content: string }>
  created_at: string
}

export interface BrainNote {
  id: number
  title: string
  content_md?: string
  summary?: string
  tags: string[]
  version: number
  created_at?: string
  updated_at: string
}

export interface BrainDiary {
  id: number
  entry_date: string
  mood: string
  content: string
  created_at: string
}

export interface BrainCitation {
  source_type: 'file' | 'note'
  source_id: number
  title: string
  seq: number
  snippet: string
}

export interface BrainFlashcard {
  id: number
  front: string
  back: string
  source_type: 'manual' | 'file' | 'note'
  source_id: number | null
  subject_tag: string
  ease_factor: number
  interval_days: number
  repetitions: number
  due_at: string
  last_review_at: string | null
  created_at: string
  updated_at?: string
}

// Solve
export interface SolveOcrResult {
  question_text: string
  image_url?: string
  uncertain_segments: string[]
}

export interface SolveSessionDetail {
  id: number
  subject_tag: string
  source: 'photo' | 'manual'
  question_text: string
  image_url?: string
  solution_steps: string[]
  final_answer: string
  knowledge_tags: string[]
  needs_review: boolean
  created_at: string
}

export interface SolveHintResult {
  step: number
  stage_label: string
  hint: string
  follow_up_question: string
  has_next: boolean
}

export interface SolveVariantItem {
  question: string
  hint: string
  answer: string
  focus: string
}

export interface SolveVariantResult {
  wrong_id: number
  subject_tag: string
  items: SolveVariantItem[]
}

export interface WrongQuestion {
  id: number
  session_id: number | null
  question_text: string
  subject_tag: string
  answer: string
  knowledge_tags: string[]
  wrong_reason: string
  review_status: 'new' | 'reviewed' | 'mastered'
  reviewed_at: string | null
  created_at: string
}

// Palace
export type PalaceItemType = 'bookshelf' | 'desk' | 'box' | 'frame' | 'plant' | 'lamp'
export type PalaceLinkType = 'none' | 'file' | 'note' | 'wrong'
export type PalaceRoomTheme = 'library' | 'warm_study' | 'snow_cabin' | 'cuphead_parlor'

export interface PalaceRoom {
  id: number
  theme: PalaceRoomTheme | string
  name?: string
  custom_name?: string
  default_name?: string
  is_active?: boolean
  grid_w: number
  grid_h: number
}

export interface PalaceRoomSummary {
  id: number | null
  theme: PalaceRoomTheme
  name: string
  custom_name: string
  default_name: string
  is_active: boolean
  initialized: boolean
  item_count: number
  book_count: number
}

export interface PalaceShelfBook {
  id: number
  item_id: number
  link_type: 'file' | 'note' | 'wrong'
  link_id: number
  slot_index: number
  spine_color: string
  title: string
  created_at: string
}

export interface PalaceItem {
  id: number
  room_id: number
  room_theme?: PalaceRoomTheme | string
  room_name?: string
  item_type: PalaceItemType
  skin_id: string
  grid_x: number
  grid_y: number
  z_index: number
  link_type: PalaceLinkType
  link_id: number | null
  name: string
  is_reward: boolean
  review_count: number
  last_review_at: string | null
  books?: PalaceShelfBook[]
}

export interface PalaceReviewResult {
  item_id: number
  book_id?: number
  link_type?: 'file' | 'note' | 'wrong'
  link_id?: number
  title: string
  content: string
  review_count: number
  last_review_at: string
}

export interface PalaceRewardItem {
  skin_id: string
  name: string
  item_type: PalaceItemType
  description: string
  unlocked: boolean
  progress_text: string
  placed: boolean
  placed_item_id?: number | null
  placed_room_theme?: PalaceRoomTheme | string | null
  placed_room_name?: string | null
}

// LOS
export interface LosEmotionSummary extends Record<string, unknown> {
  status?: 'ready' | 'unknown'
  latest_emotion?: string
  counts?: Record<string, number>
  mood_label?: string
  ai_comment?: string
  ai_powered?: boolean
  ai_updated_at?: string | null
}

export interface LosProfile {
  focus_summary?: Record<string, unknown>
  weakness_summary?: Record<string, unknown>
  emotion_summary?: LosEmotionSummary
  review_summary?: Record<string, unknown>
  last_event_id?: number | null
  rebuilt_at?: string | null
  updated_at?: string | null
}

export type LosSignalModule = 'timer' | 'twin' | 'brain' | 'solve' | 'palace'
export type LosFeedbackAction = 'accepted' | 'snoozed' | 'dismissed'

export interface LosSignal {
  id: number
  rule_code: string
  target_module: LosSignalModule
  priority: number
  title: string
  reason: string
  action_label: string
  action_payload: Record<string, unknown>
  status: string
  ai_enhanced: boolean
  local_date: string
  cooldown_until: string | null
  expires_at: string | null
  created_at: string
  updated_at: string
}

export interface LosAdoptionStats {
  total_feedback: number
  accepted: number
  snoozed: number
  dismissed: number
  acceptance_rate: number
  window_days: number
}

export interface LosGuardrailState {
  push_enabled: boolean
  personalized_rec: boolean
  emotion_guard_active: boolean
  current_emotion: string
  quiet_hours_enabled: boolean
  quiet_hours_active: boolean
  daily_limit: number
  daily_generated: number
  daily_remaining: number
  dismiss_cooldown_hours: number
  snooze_cooldown_hours: number
  active_cooldown_rules: string[]
  suppressed_reason: string | null
  suppressed_count: number
}

export interface LosPreferenceProfile {
  active: boolean
  rule_weights: Record<string, number>
  preferred_focus_min: number | null
  preferred_rules: string[]
  avoided_rules: string[]
  sample_feedback: number
  sample_focus: number
  summary: string
}

export interface LosSignalListResult {
  items: LosSignal[]
  adoption_stats: LosAdoptionStats
  preference_profile?: LosPreferenceProfile
  guardrail_state: LosGuardrailState
}

export interface LosSignalEvaluateResult extends LosSignalListResult {
  ai_powered: boolean
  created_count: number
  updated_count: number
  evaluated_at: string
}

export interface LosSignalFeedbackResult {
  signal: LosSignal
  feedback: {
    id: number
    signal_id: number
    rule_code: string
    action: LosFeedbackAction
    note: string
    local_date: string
    created_at: string
  }
  duplicate: boolean
  adoption_stats: LosAdoptionStats
  preference_profile?: LosPreferenceProfile
  guardrail_state: LosGuardrailState
}

export interface LosWeeklyReport {
  period: {
    week_offset: number
    start_date: string
    end_date: string
    label: string
    is_sunday_reminder: boolean
  }
  focus: {
    total_min: number
    prev_week_min: number
    delta_pct: number | null
    sessions_count: number
    active_days: number
    avg_daily_min: number
    best_day: { date: string; weekday_label: string; minutes: number } | null
    daily_trend: Array<{ date: string; weekday_label: string; minutes: number; sessions: number }>
  }
  subjects: {
    distribution: Array<{
      subject: string
      focus_min: number
      wrong_pending: number
      wrong_mastered: number
      share_pct: number
    }>
    weak_subjects: Array<{
      subject: string
      pending_wrongs: number
      focus_min: number
      reason: string
    }>
  }
  flashcards: {
    total_cards: number
    reviewed_this_week: number
    due_now: number
    overdue_count: number
    avg_ease: number
    retention_rate: number
    forgetting_curve: Array<{
      day_offset: number
      label: string
      due_count: number
      estimated_retention_pct: number
    }>
  }
  activity: {
    notes_created: number
    files_uploaded: number
    wrongs_added: number
    wrongs_mastered: number
    palace_reviews: number
  }
  companion_letter: {
    companion_name: string
    headline: string
    body: string
    ai_generated: boolean
    tips: string[]
  }
  generated_at: string
}
