/** Recorded feature-only media tools through the shipped Web Host and Session Remote. */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import type { ReplayEntry } from '@deepseek-ai/dsh-llm-replay'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  launchWebScaffold, readPersistedEvents, recordFixture, webSnapshotMode,
  type WebScaffold,
} from './scaffold.ts'

const DIR = fileURLToPath(new URL('../../../snapshots/web/media-tool-isolation', import.meta.url))
const FIXTURE = join(DIR, 'session.v4.jsonl')
const MEDIA_OVERLAY = fileURLToPath(new URL('../../../examples/web-cordis/media-tools.cordis.yml', import.meta.url))
const MODE = webSnapshotMode()
const MODEL = 'deepseek-v4-flash'
const MEDIA_TOOLS = ['generate_image', 'generate_video', 'image_to_prompt', 'video_to_prompt'] as const
const IMAGE_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII='
const VIDEO_URL = 'data:video/mp4;base64,AAAAFGZ0eXBpc29tAAAAAGlzb20='
const IMAGE_PROMPT = '一只坐在窗台上的橘猫，逆光轮廓，柔和光线，浅景深。'
const VIDEO_PROMPT = '一只橘猫在窗台上缓慢转头，固定特写，柔和自然光。'
const VIDEO_ANALYSIS = `[CN]
## 逐镜头拉片

| 镜号 | 景别/角度 | 运动 | 画面内容 | 音频 | 时长(秒) |
| --- | --- | --- | --- | --- | --- |
| 1 | 特写/正面 | 固定 | 橘猫在窗台上缓慢转头 | 轻音乐，无人声 | 3 |

## 总结
**画面风格：** 柔和自然光，暖色调。
**音频风格：** 轻音乐。
**人物与场景锚点：** 橘猫，窗台。

## 可复用视频生成提示词
${VIDEO_PROMPT}

[EN]
## Shot Breakdown

| Shot | Framing/Angle | Movement | Visual Content | Audio | Duration(s) |
| --- | --- | --- | --- | --- | --- |
| 1 | close-up/front | static | ginger cat turns its head on a windowsill | soft music | 3 |

## Summary
**Visual Style:** Soft natural light.

## Reusable Video Generation Prompt
A ginger cat slowly turns its head on a windowsill, static close-up, soft natural light.`

interface ScenarioPrompt {
  readonly text: string
  readonly toolFeature?: string
}

const PRODUCER_PROMPTS: readonly ScenarioPrompt[] = [
  { text: 'Reply exactly: ORDINARY_BEFORE' },
  { text: 'Reverse-engineer the example image into a reusable prompt.', toolFeature: 'image_to_prompt' },
  { text: 'Reply exactly: ORDINARY_BETWEEN' },
  { text: 'Reverse-engineer the example video into a shot breakdown and reusable prompt.', toolFeature: 'video_to_prompt' },
  { text: 'Reply exactly: ORDINARY_AFTER' },
]

/** Produce provider responses; the Agent loop owns every resulting Session event. */
function producerScript(): ReplayEntry[] {
  const text = (value: string): StreamChunk[] => [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: value },
    { type: 'block-end', index: 0, block: { type: 'text', text: value } },
    { type: 'usage', usage: { inputTokens: 16, outputTokens: 8 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  const call = (id: string, name: string, args: Readonly<Record<string, string>>): StreamChunk[] => {
    const callId = ToolCallId(id)
    const argumentsJson = JSON.stringify(args)
    return [
      { type: 'block-start', index: 0, blockType: 'tool-call' },
      { type: 'tool-call-delta', index: 0, id: callId, name, argumentsDelta: argumentsJson },
      { type: 'block-end', index: 0, block: { type: 'tool-call', id: callId, name, arguments: argumentsJson } },
      { type: 'usage', usage: { inputTokens: 16, outputTokens: 8 } },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ]
  }
  return [
    text('ORDINARY_BEFORE'),
    call('image-feature-call', 'image_to_prompt', { imageUrl: IMAGE_URL }),
    text(`\`\`\`\n${IMAGE_PROMPT}\n\`\`\``),
    text('ORDINARY_BETWEEN'),
    call('video-feature-call', 'video_to_prompt', { videoUrl: VIDEO_URL }),
    text('已完成 1 个镜头的拉片，整体采用柔和自然光。'),
    text('ORDINARY_AFTER'),
  ].map(chunks => ({ kind: 'chunks', chunks }))
}

/** Derive subsequent drive inputs from the recorded human messages. */
async function scenarioPrompts(): Promise<readonly ScenarioPrompt[]> {
  if (!existsSync(FIXTURE)) return PRODUCER_PROMPTS
  return parseSessionLog(await readFile(FIXTURE, 'utf8')).flatMap((event) => {
    if (event.type !== 'user/message' || event.data.source.kind !== 'user') return []
    const source = event.data.source
    const text = event.data.content.filter(block => block.type === 'text').map(block => block.text).join('')
    return [{ text, ...'toolFeature' in source && source.toolFeature !== undefined ? { toolFeature: source.toolFeature } : {} }]
  })
}

/** Invoke the same generated Remote endpoint used by the browser. */
async function remote<T>(scaffold: WebScaffold, endpoint: string, args: Readonly<Record<string, unknown>>): Promise<T> {
  const response = await scaffold.hostFetch(`/api/${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: endpoint, payload: { args } }),
  })
  if (!response.ok) throw new Error(`${endpoint}: HTTP ${String(response.status)}: ${await response.text()}`)
  const envelope = await response.json() as {
    result: { ok: true; value: T } | { ok: false; error: { code: string; message: string } }
  }
  if (!envelope.result.ok) throw new Error(`${endpoint}: ${envelope.result.error.code}: ${envelope.result.error.message}`)
  return envelope.result.value
}

/** Wait for the submitted request's durable terminal before driving the next request. */
async function submit(scaffold: WebScaffold, sessionId: SessionId, prompt: ScenarioPrompt): Promise<void> {
  const requestId = randomUUID()
  const settled = Promise.withResolvers<undefined>()
  let admitted = false
  const off = scaffold.ctx.on('session/event', (session, event) => {
    if (session.id !== sessionId) return
    if (event.type === 'user/message' && event.data.source.kind === 'user'
      && 'rpcId' in event.data.source && event.data.source.rpcId === requestId) admitted = true
    if (admitted && event.type === 'turn/end') settled.resolve(undefined)
  })
  const timer = setTimeout(() => { settled.reject(new Error('Media prompt did not durably close its turn')) }, 30_000)
  try {
    await remote(scaffold, 'session/prompt', {
      request: { sessionId, requestId, mode: 'queue', content: [{ type: 'text', text: prompt.text }],
        ...(prompt.toolFeature === undefined ? {} : { toolFeature: prompt.toolFeature }) },
    })
    await settled.promise
  } finally {
    clearTimeout(timer)
    off()
  }
}

it.skipIf(MODE === 'record')('isolates media tools for each recorded Web prompt feature', async (test) => {
  const bootstrap = !existsSync(FIXTURE)
  if (bootstrap && MODE !== 'refresh') throw new Error('Generate media-tool-isolation with DSH_SNAPSHOT=refresh before replay.')
  const cleanup: Array<() => Promise<void>> = []
  test.onTestFinished(async () => {
    const failures: unknown[] = []
    for (const release of cleanup.reverse()) {
      try { await release() } catch (error) { failures.push(error) }
    }
    if (failures.length > 0) throw new AggregateError(failures, 'media-tool-isolation cleanup failed')
  })
  const root = await mkdtemp(join(tmpdir(), 'dsh-media-tool-isolation-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const received: Array<{ path: string; body: { messages: Array<{ role: string; content: unknown }> } }> = []
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        if (!Buffer.isBuffer(chunk)) throw new Error('Media fixture received a non-binary body chunk')
        chunks.push(chunk)
      }
      const path = request.url ?? ''
      if (request.method !== 'POST' || !['/image/chat/completions', '/video/chat/completions'].includes(path)) {
        response.writeHead(400)
        response.end('Unexpected generation or media request')
        received.push({ path, body: { messages: [] } })
        return
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { messages: Array<{ role: string; content: unknown }> }
      received.push({ path, body })
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ choices: [{ message: { content: path.startsWith('/image/') ? IMAGE_PROMPT : VIDEO_ANALYSIS } }] }))
    })().catch((error: unknown) => { response.destroy(error instanceof Error ? error : new Error(String(error))) })
  })
  cleanup.push(async () => {
    if (!server.listening) return
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) resolve()
        else reject(error)
      })
      server.closeAllConnections()
    })
  })
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => { server.off('listening', onListening); reject(error) }
    const onListening = (): void => { server.off('error', onError); resolve() }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(0, '127.0.0.1')
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Media fixture has no loopback TCP port')
  const baseUrl = `http://127.0.0.1:${String(address.port)}`
  const overlay = join(root, 'media-vendor.cordis.yml')
  await writeFile(overlay, `- id: tool-image-to-prompt
  config:
    toolFeature: image_to_prompt
    baseUrl: ${baseUrl}/image
    apiKey: fixture-key
    model: image-fixture
- id: tool-video-to-prompt
  config:
    toolFeature: video_to_prompt
    baseUrl: ${baseUrl}/video
    apiKey: fixture-key
    model: video-fixture
    supportsAudio: true
- id: image-generation
  config:
    baseUrl: ${baseUrl}/image-generation
    apiKey: fixture-key
- id: tool-generate-video
  config:
    baseUrl: ${baseUrl}/video-generation
    apiKey: fixture-key
    registerTool: true
    toolFeature: generate_video
`)
  const script = join(root, 'producer.responses.json')
  if (bootstrap) await writeFile(script, JSON.stringify(producerScript()))
  const scaffold = await launchWebScaffold({
    replayFixture: FIXTURE,
    ...(bootstrap ? { replayOverride: script } : {}),
    compareReplaySession: !bootstrap,
    extraOverlayPath: [MEDIA_OVERLAY, overlay],
    toolsMode: 'native',
    agentPresets: {
      default: 'media-tool-isolation',
      definitions: [{
        id: 'media-tool-isolation',
        plugins: [{ id: 'persona', name: '@deepseek-ai/dsh-persona', config: {
          prefix: 'You are a helpful assistant.', complete: true, includeRuntimeContext: false,
        } }],
      }],
    },
    replayProviders: [{ id: 'deepseek-official', models: [{ id: MODEL, contextWindow: 128_000, toolUpdate: 'in-history' }] }],
  })
  cleanup.push(() => scaffold.close())
  const requests: string[][] = []
  scaffold.ctx.on('llm/stream', (options, next) => {
    requests.push((options.tools ?? []).map(tool => tool.name).filter(name => MEDIA_TOOLS.some(media => media === name)))
    return next()
  })
  for (const service of ['image2', 'imageGeneration', 'videoGeneration', 'videoPromptAnalysis'] as const) {
    expect(scaffold.ctx.get(service), `${service} remains mounted`).toBeDefined()
  }
  for (const feature of MEDIA_TOOLS) expect(scaffold.ctx.tools.hasFeature(feature)).toBe(true)
  expect(scaffold.ctx.tools.schemas().map(tool => tool.name).filter(name => MEDIA_TOOLS.some(media => media === name))).toEqual([])
  const created = await remote<{ sessionId: string }>(scaffold, 'session/create', { request: { cwd: scaffold.workspaceCwd } })
  const sessionId = SessionId(created.sessionId)
  await remote(scaffold, 'session/selectModel', { request: { sessionId, provider: 'deepseek-official', model: MODEL } })
  const agent = scaffold.ctx.agents.get(sessionId)
  if (agent === undefined) throw new Error('Session Remote did not publish the media test Agent')
  for (const prompt of await scenarioPrompts()) {
    await submit(scaffold, sessionId, prompt)
    await agent.whenIdle()
    expect(scaffold.ctx.tools.schemas(agent).map(tool => tool.name).filter(name => MEDIA_TOOLS.some(media => media === name))).toEqual([])
  }
  expect(requests).toEqual([[], ['image_to_prompt'], ['image_to_prompt'], [], ['video_to_prompt'], ['video_to_prompt'], []])
  expect(received.map(request => request.path)).toEqual(['/image/chat/completions', '/video/chat/completions'])
  expect(received[0]?.body.messages.find(message => message.role === 'user')?.content)
    .toEqual(expect.arrayContaining([expect.objectContaining({ type: 'image_url', image_url: { url: IMAGE_URL } })]))
  expect(received[1]?.body.messages.find(message => message.role === 'user')?.content)
    .toEqual(expect.arrayContaining([expect.objectContaining({ type: 'video_url', video_url: { url: VIDEO_URL } })]))
  const events = await readPersistedEvents(scaffold, sessionId)
  expect(events.filter(event => event.type === 'request/header').map(event =>
    (event.data.header.tools ?? []).map(tool => tool.name).filter(name => MEDIA_TOOLS.some(media => media === name)),
  )).toEqual([[], ['image_to_prompt'], [], ['video_to_prompt'], []])
  expect(events.filter(event => event.type === 'developer/message').flatMap(event => event.data.message.content))
    .toEqual([
      { type: 'tool-addition', toolName: 'image_to_prompt' },
      { type: 'tool-removal', toolName: 'image_to_prompt' },
      { type: 'tool-addition', toolName: 'video_to_prompt' },
      { type: 'tool-removal', toolName: 'video_to_prompt' },
    ])
  expect(events.filter(event => event.type === 'tool/call').map(event => event.data.name)).toEqual(['image_to_prompt', 'video_to_prompt'])
  const results = events.filter(event => event.type === 'tool/result')
  expect(results.every(event => event.data.message.isError !== true)).toBe(true)
  expect(results[0]?.data.meta).toEqual({ prompt: IMAGE_PROMPT })
  expect(results[1]?.data.meta).toMatchObject({ shots: [expect.objectContaining({ shot: '1', duration: '3' })], reusablePrompt: VIDEO_PROMPT })
  expect(events.flatMap((event) => {
    if (event.type !== 'user/message' || event.data.source.kind !== 'user') return []
    const source = event.data.source
    return ['toolFeature' in source ? source.toolFeature : undefined]
  })).toEqual([undefined, 'image_to_prompt', undefined, 'video_to_prompt', undefined])
  if (MODE === 'refresh' && bootstrap) await recordFixture(scaffold, sessionId, FIXTURE)
})
