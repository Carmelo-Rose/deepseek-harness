import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { VideoPromptAnalysisService } from '../src/analysis-service.ts'

afterEach(() => {
  delete process.env.DSH_MODEL_ROUTING_FILE
  delete process.env.DSH_QIANWEN_KEY_FILE
  vi.unstubAllGlobals()
})

const requestBody = (fetchMock: ReturnType<typeof vi.fn>, call = 0): {
  model: string
  messages: { content: string }[]
} => JSON.parse((fetchMock.mock.calls[call]?.[1] as { body?: string } | undefined)?.body as string) as never

it('changes reverse-video analysis without changing the video-generation planning consumer', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'video-model-route-'))
  const policy = join(directory, 'policy.json')
  const key = join(directory, 'key')
  process.env.DSH_MODEL_ROUTING_FILE = policy
  process.env.DSH_QIANWEN_KEY_FILE = key
  writeFileSync(key, 'managed-key')
  writeFileSync(policy, JSON.stringify({ version: 1, routes: { videoToPrompt: { provider: 'qianwen', model: 'qwen3.8-flash' } } }))
  const mock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ choices: [{ message: { content: 'ok' } }] }))
  vi.stubGlobal('fetch', mock)
  const service = new VideoPromptAnalysisService(new Context(), {
    baseUrl: 'https://legacy.example/v1', apiKey: 'legacy-key', apiKeyEnv: 'LEGACY', model: 'legacy',
    maxInlineBase64Bytes: 1000, maxTokens: 100, timeoutMs: 3000, supportsAudio: true,
  })
  try {
    await service.analyze('https://example.test/video.mp4', undefined, new AbortController().signal)
    expect(mock.mock.calls[0]?.[0]).toBe('https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions')
    const body = requestBody(mock)
    expect(body.model).toBe('qwen3.8-flash')
    expect(body.messages[0]!.content).toContain('不能理解音轨')
    await service.planHat(new Uint8Array([1]), 'https://example.test/hat.jpg', '', new AbortController().signal)
    expect(mock.mock.calls[1]?.[0]).toBe('https://legacy.example/v1/chat/completions')
    expect(requestBody(mock, 1).model).toBe('legacy')
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
