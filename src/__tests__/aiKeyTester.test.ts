import { describe, expect, it, vi } from 'vitest'
import { normalizeChatEndpoint, redactSecrets, testAiConfiguration } from '../../electron/aiKeyTester'

describe('AI API key connectivity tester', () => {
  it('normalizes OpenAI-compatible base URLs and rejects invalid protocols', () => {
    expect(normalizeChatEndpoint('https://api.deepseek.com/v1/')).toEqual({
      ok: true,
      url: 'https://api.deepseek.com/v1/chat/completions',
    })
    expect(normalizeChatEndpoint('https://api.openai.com/v1/chat/completions')).toEqual({
      ok: true,
      url: 'https://api.openai.com/v1/chat/completions',
    })
    expect(normalizeChatEndpoint('ftp://example.com').ok).toBe(false)
    expect(normalizeChatEndpoint('not-a-url').ok).toBe(false)
  })

  it('redacts raw API keys and Bearer tokens from upstream error details', () => {
    expect(redactSecrets('Invalid key sk-1234567890abcdef and Bearer tok_abcdefghij')).toBe(
      'Invalid key [已隐藏密钥] and [已隐藏密钥]'
    )
  })

  it('detects empty key / model before issuing any network request', async () => {
    const mockFetch = vi.fn()
    const res1 = await testAiConfiguration(
      { llmApiKey: '   ', llmBaseUrl: 'https://api.deepseek.com/v1', llmModel: 'deepseek-chat' },
      { fetchImpl: mockFetch }
    )
    expect(res1.ok).toBe(false)
    expect(res1.llm.code).toBe('empty_key')
    expect(mockFetch).not.toHaveBeenCalled()

    const res2 = await testAiConfiguration(
      { llmApiKey: 'sk-valid123456789', llmBaseUrl: 'https://api.deepseek.com/v1', llmModel: '' },
      { fetchImpl: mockFetch }
    )
    expect(res2.ok).toBe(false)
    expect(res2.llm.code).toBe('empty_model')
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('reports valid key on HTTP 200 chat completion JSON and rejects HTML 200 traps', async () => {
    const okFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 'chatcmpl-1', choices: [{ message: { content: 'hi' } }] }),
    })
    const res = await testAiConfiguration(
      { llmApiKey: 'sk-test123456789', llmBaseUrl: 'https://api.deepseek.com/v1', llmModel: 'deepseek-chat' },
      { fetchImpl: okFetch }
    )
    expect(res.ok).toBe(true)
    expect(res.llm.code).toBe('ok')
    expect(res.llm.httpStatus).toBe(200)

    const htmlFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '<html><body>Login Portal</body></html>',
    })
    const bad = await testAiConfiguration(
      { llmApiKey: 'sk-test123456789', llmBaseUrl: 'https://example.com', llmModel: 'deepseek-chat' },
      { fetchImpl: htmlFetch }
    )
    expect(bad.ok).toBe(false)
    expect(bad.llm.code).toBe('invalid_url')
  })

  it('classifies 401 invalid key, 402 insufficient balance, 429 rate limit, and 404 bad model accurately', async () => {
    const f401 = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: { message: 'Incorrect API key provided: sk-secret12345678' } }),
    })
    const r401 = await testAiConfiguration(
      { llmApiKey: 'sk-secret12345678', llmBaseUrl: 'https://api.deepseek.com/v1', llmModel: 'deepseek-chat' },
      { fetchImpl: f401 }
    )
    expect(r401.ok).toBe(false)
    expect(r401.llm.code).toBe('invalid_key')
    expect(r401.llm.detail).not.toContain('sk-secret12345678')
    expect(r401.llm.detail).toContain('[已隐藏密钥]')

    const f402 = vi.fn().mockResolvedValue({
      ok: false,
      status: 402,
      text: async () => JSON.stringify({ error: { message: 'Insufficient Balance' } }),
    })
    const r402 = await testAiConfiguration(
      { llmApiKey: 'sk-test123456789', llmBaseUrl: 'https://api.deepseek.com/v1', llmModel: 'deepseek-chat' },
      { fetchImpl: f402 }
    )
    expect(r402.llm.code).toBe('insufficient_balance')

    const f429 = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => JSON.stringify({ error: { message: 'Rate limit exceeded (RPM)' } }),
    })
    const r429 = await testAiConfiguration(
      { llmApiKey: 'sk-test123456789', llmBaseUrl: 'https://api.deepseek.com/v1', llmModel: 'deepseek-chat' },
      { fetchImpl: f429 }
    )
    expect(r429.llm.code).toBe('rate_limited')

    const f404 = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      text: async () => JSON.stringify({ error: { message: 'The model foo-999 does not exist' } }),
    })
    const r404 = await testAiConfiguration(
      { llmApiKey: 'sk-test123456789', llmBaseUrl: 'https://api.deepseek.com/v1', llmModel: 'foo-999' },
      { fetchImpl: f404 }
    )
    expect(r404.llm.code).toBe('model_not_found')
  })

  it('auto-retries with minimal payload when a reasoning model rejects max_tokens, and also tests optional vision model', async () => {
    const retryFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { message: 'Unsupported parameter: max_tokens is not supported' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'chatcmpl-o3', choices: [{ message: { content: 'ok' } }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'chatcmpl-vl', choices: [{ message: { content: 'ok' } }] }),
      })

    const res = await testAiConfiguration(
      {
        llmApiKey: 'sk-test123456789',
        llmBaseUrl: 'https://api.openai.com/v1',
        llmModel: 'o3-mini',
        visionModel: 'gpt-4o-mini',
      },
      { fetchImpl: retryFetch }
    )
    expect(retryFetch).toHaveBeenCalledTimes(3)
    expect(res.ok).toBe(true)
    expect(res.llm.ok).toBe(true)
    expect(res.vision?.ok).toBe(true)
    expect(res.vision?.model).toBe('gpt-4o-mini')
  })
})
