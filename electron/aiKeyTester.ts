/**
 * AI API Key 真实连通性检测器（运行于 Electron 主进程，无 CORS 限制、无需先重启本地后端）。
 *
 * 通过向目标 OpenAI 兼容接口发送极小探针请求（max_tokens=1）同时校验：
 * 1) 接口地址与网络可达性；
 * 2) API 密钥鉴权与余额状态（区分 401/403/402/429）；
 * 3) 目标模型名是否可用（并在遇 max_tokens/temperature 参数不兼容时自动降级重试一次）；
 * 4) 若填写了识图模型，顺带校验识图模型配置。
 */

export interface AiKeyTestInput {
  llmApiKey: string
  llmBaseUrl: string
  llmModel: string
  visionApiKey?: string
  visionBaseUrl?: string
  visionModel?: string
}

export type AiProbeCode =
  | 'ok'
  | 'empty_key'
  | 'invalid_url'
  | 'empty_model'
  | 'invalid_key'
  | 'insufficient_balance'
  | 'rate_limited'
  | 'model_not_found'
  | 'bad_request'
  | 'server_error'
  | 'timeout'
  | 'network_error'

export interface AiSingleProbeResult {
  ok: boolean
  code: AiProbeCode
  model: string
  latencyMs: number
  httpStatus?: number
  message: string
  detail?: string
}

export interface AiKeyTestResult {
  ok: boolean
  llm: AiSingleProbeResult
  vision?: AiSingleProbeResult
}

type FetchLike = (
  url: string,
  init?: {
    method?: string
    headers?: Record<string, string>
    body?: string
    signal?: AbortSignal
  }
) => Promise<{
  ok: boolean
  status: number
  text: () => Promise<string>
}>

const DEFAULT_TIMEOUT_MS = 12_000
const SECRET_RE = /\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/gi

export function redactSecrets(raw: string): string {
  return String(raw || '').replace(SECRET_RE, '[已隐藏密钥]').trim()
}

export function normalizeChatEndpoint(rawBaseUrl: string): { ok: true; url: string } | { ok: false; message: string } {
  const trimmed = String(rawBaseUrl || '').trim()
  if (!trimmed) {
    return { ok: false, message: '请填写接口地址（例如 https://api.deepseek.com/v1）' }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, message: '接口地址格式不正确，请填写完整的 http:// 或 https:// 地址' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: '接口地址仅支持 http:// 或 https:// 协议' }
  }
  const clean = trimmed.replace(/\/+$/, '')
  if (/\/chat\/completions$/i.test(clean)) {
    return { ok: true, url: clean }
  }
  return { ok: true, url: `${clean}/chat/completions` }
}

function extractUpstreamErrorMessage(rawBody: string): string {
  const trimmed = String(rawBody || '').trim()
  if (!trimmed) return ''
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: unknown; type?: unknown; code?: unknown } | string
      message?: unknown
      msg?: unknown
    }
    if (typeof parsed?.error === 'string' && parsed.error.trim()) {
      return redactSecrets(parsed.error).slice(0, 180)
    }
    if (parsed?.error && typeof parsed.error === 'object' && typeof parsed.error.message === 'string') {
      return redactSecrets(parsed.error.message).slice(0, 180)
    }
    if (typeof parsed?.message === 'string' && parsed.message.trim()) {
      return redactSecrets(parsed.message).slice(0, 180)
    }
    if (typeof parsed?.msg === 'string' && parsed.msg.trim()) {
      return redactSecrets(parsed.msg).slice(0, 180)
    }
  } catch {
    // plain text body
  }
  return redactSecrets(trimmed.replace(/\s+/g, ' ')).slice(0, 160)
}

function classifyHttpFailure(status: number, detail: string, model: string): { code: AiProbeCode; message: string } {
  const low = detail.toLowerCase()

  if (status === 401) {
    return {
      code: 'invalid_key',
      message: 'API 密钥无效或已过期（HTTP 401），请检查是否复制完整或有多余空格',
    }
  }
  if (status === 402 || /insufficient|balance|credit|quota|billing|arrearage|欠费|余额不足/.test(low)) {
    if (status === 429 && /rate\s*limit|too many|频率|并发|rpm|tpm/.test(low)) {
      return {
        code: 'rate_limited',
        message: '密钥鉴权已通过，但当前触发频率限制（HTTP 429），稍等几秒再试即可',
      }
    }
    return {
      code: 'insufficient_balance',
      message: `API 密钥格式已识别，但账户余额或可用额度不足（HTTP ${status}）`,
    }
  }
  if (status === 403) {
    if (/model|permission|access/.test(low)) {
      return {
        code: 'model_not_found',
        message: `当前密钥无权限调用模型「${model}」（HTTP 403），请核对模型名称`,
      }
    }
    return {
      code: 'invalid_key',
      message: 'API 密钥被服务商拒绝访问（HTTP 403），请确认密钥权限与所属区域',
    }
  }
  if (status === 429) {
    return {
      code: 'rate_limited',
      message: '密钥已通过鉴权，但当前触发限流或配额上限（HTTP 429），可稍后再试',
    }
  }
  if (status === 404 || (status === 400 && /model.*not.*exist|model.*not.*found|does not exist|invalid model|unknown model|不存在/.test(low))) {
    return {
      code: 'model_not_found',
      message: `未找到模型「${model}」或接口地址路径有误（HTTP ${status}）`,
    }
  }
  if (status >= 500) {
    return {
      code: 'server_error',
      message: `模型服务商暂时异常（HTTP ${status}），请稍后重试`,
    }
  }
  return {
    code: 'bad_request',
    message: `接口返回异常（HTTP ${status}），请检查接口地址与模型名是否匹配`,
  }
}

async function probeSingleModel(
  params: { apiKey: string; baseUrl: string; model: string },
  fetchImpl: FetchLike,
  timeoutMs: number
): Promise<AiSingleProbeResult> {
  const key = String(params.apiKey || '').trim()
  const model = String(params.model || '').trim()
  if (!key) {
    return {
      ok: false,
      code: 'empty_key',
      model,
      latencyMs: 0,
      message: '请先填写 API 密钥',
    }
  }
  if (!model) {
    return {
      ok: false,
      code: 'empty_model',
      model,
      latencyMs: 0,
      message: '请先填写模型名称（例如 deepseek-chat）',
    }
  }
  const ep = normalizeChatEndpoint(params.baseUrl)
  if (!ep.ok) {
    return {
      ok: false,
      code: 'invalid_url',
      model,
      latencyMs: 0,
      message: ep.message,
    }
  }

  const sendProbe = async (minimalPayload: boolean) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const started = Date.now()
    try {
      const payload = minimalPayload
        ? {
            model,
            messages: [{ role: 'user', content: 'hi' }],
            stream: false,
          }
        : {
            model,
            messages: [{ role: 'user', content: 'hi' }],
            max_tokens: 1,
            temperature: 0,
            stream: false,
          }
      const resp = await fetchImpl(ep.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      const rawText = await resp.text()
      return {
        resp,
        rawText,
        latencyMs: Math.max(1, Date.now() - started),
      }
    } finally {
      clearTimeout(timer)
    }
  }

  try {
    let attempt = await sendProbe(false)
    // 兼容推理/新版模型不支持 max_tokens 或 temperature=0 的场景，自动用极简请求重试一次
    if (
      !attempt.resp.ok &&
      attempt.resp.status === 400 &&
      /max_tokens|max_completion_tokens|temperature|unsupported parameter/i.test(attempt.rawText)
    ) {
      attempt = await sendProbe(true)
    }

    if (attempt.resp.ok) {
      // 校验返回结构至少是合法 JSON 且含 choices / id，避免误把 HTML 登录页当成成功
      let looksLikeChatJson = false
      try {
        const parsed = JSON.parse(attempt.rawText) as { choices?: unknown; id?: unknown; object?: unknown }
        looksLikeChatJson = Boolean(parsed && (Array.isArray(parsed.choices) || typeof parsed.id === 'string'))
      } catch {
        looksLikeChatJson = false
      }
      if (!looksLikeChatJson) {
        return {
          ok: false,
          code: 'invalid_url',
          model,
          latencyMs: attempt.latencyMs,
          httpStatus: attempt.resp.status,
          message: '接口返回了非大模型响应内容，请检查接口地址是否指向 OpenAI 兼容 /v1 端点',
        }
      }
      return {
        ok: true,
        code: 'ok',
        model,
        latencyMs: attempt.latencyMs,
        httpStatus: attempt.resp.status,
        message: `密钥有效，模型「${model}」已连通（${attempt.latencyMs}ms）`,
      }
    }

    const detail = extractUpstreamErrorMessage(attempt.rawText)
    const classified = classifyHttpFailure(attempt.resp.status, detail, model)
    return {
      ok: false,
      code: classified.code,
      model,
      latencyMs: attempt.latencyMs,
      httpStatus: attempt.resp.status,
      message: classified.message,
      ...(detail ? { detail } : {}),
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : ''
    const rawMsg = redactSecrets(err instanceof Error ? err.message : String(err || ''))
    if (name === 'AbortError' || /abort|timeout|timed out/i.test(rawMsg)) {
      return {
        ok: false,
        code: 'timeout',
        model,
        latencyMs: timeoutMs,
        message: `连接超时（>${Math.round(timeoutMs / 1000)}s），请检查网络或代理设置`,
      }
    }
    return {
      ok: false,
      code: 'network_error',
      model,
      latencyMs: 0,
      message: '无法连接到接口地址，请检查网络、代理或接口域名是否正确',
      ...(rawMsg ? { detail: rawMsg.slice(0, 160) } : {}),
    }
  }
}

export async function testAiConfiguration(
  input: AiKeyTestInput,
  options?: { fetchImpl?: FetchLike; timeoutMs?: number }
): Promise<AiKeyTestResult> {
  const fetchImpl: FetchLike = options?.fetchImpl || (globalThis.fetch as unknown as FetchLike)
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS

  const llm = await probeSingleModel(
    {
      apiKey: input.llmApiKey,
      baseUrl: input.llmBaseUrl,
      model: input.llmModel,
    },
    fetchImpl,
    timeoutMs
  )

  const visionModel = String(input.visionModel || '').trim()
  const visionApiKey = String(input.visionApiKey || '').trim() || String(input.llmApiKey || '').trim()
  const visionBaseUrl = String(input.visionBaseUrl || '').trim() || String(input.llmBaseUrl || '').trim()

  if (!visionModel) {
    return { ok: llm.ok, llm }
  }

  // 若对话模型已因密钥空/地址非法失败且识图复用同一套配置，避免多余请求
  const sameEndpoint =
    visionApiKey === String(input.llmApiKey || '').trim() &&
    visionBaseUrl === String(input.llmBaseUrl || '').trim()
  if (!llm.ok && sameEndpoint && (llm.code === 'empty_key' || llm.code === 'invalid_url' || llm.code === 'invalid_key')) {
    return { ok: false, llm }
  }

  const vision = await probeSingleModel(
    {
      apiKey: visionApiKey,
      baseUrl: visionBaseUrl,
      model: visionModel,
    },
    fetchImpl,
    timeoutMs
  )
  return {
    ok: llm.ok && vision.ok,
    llm,
    vision,
  }
}
