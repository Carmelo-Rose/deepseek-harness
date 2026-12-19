import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
/**
 * Behavior tests for `dewu_image_search` against a stub bridge.py: python is
 * resolved to node and the fixture (JavaScript in a .py name) reproduces the
 * three exit-code paths the real bridge contract defines — success JSON,
 * exit 2 risk-control failure, exit 3 phone-lock busy — plus the failure
 * matrix and session-attachment / presentation branches.
 */

import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentError, AttachmentStore, AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentLimits, ImageAttachmentRef, ImageMediaType, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ToolExecutionToken, ToolRunContext } from '@deepseek-ai/dsh-tools'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as ToolPlugin from '@deepseek-ai/dsh-experimental-tool-dewu-bridge'

const fakeBridgeFixture = fileURLToPath(new URL('./fixtures/fake-bridge.py', import.meta.url))

/** Stub attachment store: records saved images and returns synthetic refs. */
class StubAttachmentStore extends AttachmentStore {
  override readonly imageLimits: ImageAttachmentLimits = Object.freeze({
    maxImageBytes: 8 << 20,
    maxImagesPerMessage: 16,
    maxMessageImageBytes: 64 << 20,
    maxImagePixels: 30 << 20,
    maxImageDimension: 16_384,
    mediaTypes: Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const),
  })

  saved: SaveImageAttachment[] = []
  /** When set, `saveImage` rejects with this error. */
  saveError: Error | undefined
  /** When true, omit `name` from the returned attachment ref. */
  omitName = false
  /** Override media type returned by `readImage`. */
  readMediaType: ImageMediaType | undefined

  override validateImage(): Promise<void> {
    return Promise.resolve()
  }

  override saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    if (this.saveError !== undefined) return Promise.reject(this.saveError)
    this.saved.push(input)
    const index = this.saved.length
    return Promise.resolve({
      attachmentId: AttachmentId(`stub-${index}`),
      mediaType: input.mediaType,
      bytes: input.data.byteLength,
      width: 4,
      height: 4,
      ...this.omitName || input.name === undefined ? {} : { name: input.name },
    })
  }

  override readImage(ref: ImageAttachmentRef): Promise<StoredImageAttachment> {
    return Promise.resolve({
      data: new Uint8Array([1, 2, 3]),
      ref: this.readMediaType === undefined ? ref : { ...ref, mediaType: this.readMediaType },
    })
  }
}

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>> | undefined
let bridgeRoot: string | undefined
let attachments: StubAttachmentStore | undefined
let callNumber = 0

function setScenario(scenario: Record<string, unknown>): void {
  writeFileSync(join(bridgeRoot as string, 'fake-scenario.json'), JSON.stringify(scenario))
}

/** Wait for the stub's first busy emit (times decremented once), so an abort lands in the lock-wait delay, not the spawn. */
async function waitForBusyEmit(initial: number, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    let scenario: { times?: number } | undefined
    try {
      scenario = JSON.parse(readFileSync(join(bridgeRoot as string, 'fake-scenario.json'), 'utf8')) as { times?: number }
    } catch (_scenarioNotReady) {
      // ENOENT or mid-write JSON while the stub rewrites the scenario file; keep polling.
    }
    if (scenario?.times === initial - 1) break
    if (Date.now() >= deadline) throw new Error('dewu spec: timed out waiting for the first busy spawn to settle')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  await new Promise(resolve => setTimeout(resolve, 50))
}

async function mountPlugin(config: Record<string, unknown>): Promise<void> {
  fiber = await ctx.plugin(ToolPlugin, {
    bridgeRoot: bridgeRoot as string,
    python: process.execPath,
    lockRetryMs: 40,
    lockWaitMs: 2_000,
    timeoutMs: 20_000,
    ...config,
  })
}

function execute(
  args: Record<string, unknown> = {},
  options: { signal?: AbortSignal; agent?: unknown; omitImagePath?: boolean } = {},
): ReturnType<typeof executeToolFixture> {
  callNumber += 1
  const arguments_: Record<string, unknown> = { ...args }
  if (!options.omitImagePath && arguments_.imagePath === undefined) {
    arguments_.imagePath = join(bridgeRoot as string, 'query.jpg')
  }
  return executeToolFixture(ctx, {
    signal: options.signal ?? new AbortController().signal,
    callId: ToolCallId(`dewu-test-${callNumber}`),
    name: 'dewu_image_search',
    arguments: arguments_,
    ...options.agent === undefined ? {} : { agent: options.agent as never },
  })
}

function resultText(result: Awaited<ReturnType<typeof executeToolFixture>>): string {
  return result.content
    .filter(block => block.type === 'text')
    .map(block => (block as { text: string }).text)
    .join('')
}

function fakeAgent(options: {
  messages?: unknown
  provider?: string
  model?: string
  header?: { provider?: string; model?: string } | undefined
}): unknown {
  return {
    session: {
      deriveMessages: () => options.messages,
      requestHeader: () => options.header === undefined ? undefined : { config: options.header },
    },
    options: {
      ...options.provider === undefined ? {} : { provider: options.provider },
      ...options.model === undefined ? {} : { model: options.model },
    },
  }
}

beforeEach(async () => {
  bridgeRoot = mkdtempSync(join(tmpdir(), 'dewu-bridge-root-'))
  copyFileSync(fakeBridgeFixture, join(bridgeRoot, 'bridge.py'))
  setScenario({ mode: 'success' })
  ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(LocalSubprocessRuntime)
})

afterEach(async () => {
  if (fiber !== undefined) await fiber.dispose()
  if (bridgeRoot !== undefined) rmSync(bridgeRoot, { recursive: true, force: true })
  bridgeRoot = undefined
  attachments = undefined
  fiber = undefined
  vi.restoreAllMocks()
})

describe('dewu_image_search against a stub bridge', () => {
  it('maps a successful run onto the canonical value and renders product text', async () => {
    await mountPlugin({ attachImages: 'never' })
    const result = await execute()
    expect(result.isError).toBe(false)
    const value = (result as { value: {
      runId: string
      top5: Array<{ title: string }>
      postTop3: Array<{ rank: number }>
      images: unknown[]
    } }).value
    expect(value.runId).toBe('fake-run-1')
    expect(value.top5.map(card => card.title)).toEqual(['波点吊带连衣裙', '复古波点衬衫'])
    expect(value.postTop3.map(card => card.rank)).toEqual([6, 7])
    expect(value.images).toEqual([])
    expect(result.content.some(block => block.type === 'image')).toBe(false)
    const text = resultText(result)
    expect(text).toContain('波点吊带连衣裙')
    expect(text).toContain('翻页后 rank6~7')
    expect(text).toContain('原价¥499')
  })

  it('attaches run images and emits image blocks when attachImages is always', async () => {
    await ctx.plugin(StubAttachmentStore)
    attachments = ctx.get('attachments') as StubAttachmentStore
    await mountPlugin({ attachImages: 'always' })
    const result = await execute()
    expect(result.isError).toBe(false)
    // result_page.png plus the rank6 crop; empty image_path on rank7 is skipped
    expect(attachments.saved.map(input => input.name)).toEqual(['result_page.png', 'rank6.jpg'])
    expect(result.content.some(block => block.type === 'image')).toBe(true)
    expect(resultText(result)).toContain('结果截图与商品图见随后的图片块')
  })

  it('falls back to the candidate file name when the store omits name', async () => {
    await ctx.plugin(StubAttachmentStore)
    attachments = ctx.get('attachments') as StubAttachmentStore
    attachments.omitName = true
    await mountPlugin({ attachImages: 'always' })
    const result = await execute()
    expect(result.isError).toBe(false)
    const value = (result as { value: { images: Array<{ name: string }> } }).value
    expect(value.images.map(image => image.name)).toEqual(['result_page.png', 'rank6.jpg'])
  })

  it('keeps images out of model content but in persisted meta when the route is unresolved', async () => {
    await ctx.plugin(StubAttachmentStore)
    attachments = ctx.get('attachments') as StubAttachmentStore
    await mountPlugin({ attachImages: 'auto' })
    const result = await execute()
    expect(result.isError).toBe(false)
    // No agent/session and no llm service resolve the route: auto degrades to text.
    expect(result.content.some(block => block.type === 'image')).toBe(false)
    const meta = (result as { meta: { images?: unknown[] } }).meta
    expect(Array.isArray(meta.images)).toBe(true)
    expect(resultText(result)).toContain('结果截图与商品图见工具卡片')
  })

  it('emits image blocks under auto when the calling route accepts images', async () => {
    await ctx.plugin(StubAttachmentStore)
    vi.spyOn(ctx.llm, 'resolveModelInfo').mockImplementation(
      () => Promise.resolve({ inputModalities: ['text', 'image'] } as never),
    )
    await mountPlugin({ attachImages: 'auto' })
    const result = await execute({}, {
      agent: fakeAgent({ provider: 'deepseek', model: 'vision' }),
    })
    expect(result.isError).toBe(false)
    expect(result.content.some(block => block.type === 'image')).toBe(true)
  })

  it('prefers the session request-header route when resolving image capability', async () => {
    await ctx.plugin(StubAttachmentStore)
    vi.spyOn(ctx.llm, 'resolveModelInfo').mockImplementation(
      (provider: string) => Promise.resolve({ inputModalities: provider === 'pinned' ? ['image'] : ['text'] } as never),
    )
    await mountPlugin({ attachImages: 'auto' })
    const result = await execute({}, {
      agent: fakeAgent({
        provider: 'deepseek',
        model: 'chat',
        header: { provider: 'pinned', model: 'vision' },
      }),
    })
    expect(result.isError).toBe(false)
    expect(result.content.some(block => block.type === 'image')).toBe(true)
  })

  it('treats a route with no image modality as text-only under auto', async () => {
    await ctx.plugin(StubAttachmentStore)
    vi.spyOn(ctx.llm, 'resolveModelInfo').mockImplementation(() => Promise.resolve({} as never))
    await mountPlugin({ attachImages: 'auto' })
    const result = await execute({}, {
      agent: fakeAgent({ provider: 'deepseek', model: 'chat' }),
    })
    expect(result.isError).toBe(false)
    expect(result.content.some(block => block.type === 'image')).toBe(false)
  })

  it('surfaces the bridge exit-2 risk-control failure with the blocked-screenshot hint', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'fail' })
    const result = await execute()
    expect(result.isError).toBe(true)
    const text = resultText(result)
    expect(text).toContain('滑块')
    expect(text).toContain('需要人到手机上处理')
  })

  it('surfaces exit-2 failures that carry no machine-readable JSON line', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'fail-no-json' })
    expect(resultText(await execute())).toContain('raw risk-control')
    setScenario({ mode: 'fail-stdout-only' })
    expect(resultText(await execute())).toContain('unparseable risk text')
    setScenario({ mode: 'fail-empty' })
    expect(resultText(await execute())).toContain('bridge.py 失败')
  })

  it('stringifies exit-2 payloads that omit error and omits the screenshot hint when absent', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'fail-no-error' })
    const withShot = resultText(await execute())
    expect(withShot).toContain('blocked.png')
    expect(withShot).toContain('需要人到手机上处理')
    setScenario({ mode: 'fail-no-screenshot' })
    const noShot = resultText(await execute())
    expect(noShot).toContain('风控页无截图')
    expect(noShot).not.toContain('拦截截图')
  })

  it('retries past one busy exit and succeeds', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'busy', times: 1 })
    const result = await execute()
    expect(result.isError).toBe(false)
  })

  it('fails with the busy message when the lock wait budget is exhausted', async () => {
    await mountPlugin({ attachImages: 'never', lockWaitMs: 120 })
    setScenario({ mode: 'busy', times: 99 })
    const result = await execute()
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('占用')
  })

  it('rejects with the abort reason while waiting out a busy lock', async () => {
    // First busy spawn must finish before abort; then we sit in delay(lockRetryMs).
    await mountPlugin({ attachImages: 'never', lockWaitMs: 10_000, lockRetryMs: 2_000 })
    setScenario({ mode: 'busy', times: 99 })
    const controller = new AbortController()
    const pending = execute({}, { signal: controller.signal })
    await waitForBusyEmit(99)
    controller.abort(new Error('stop waiting'))
    const result = await pending
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('stop waiting')
  })

  it('rejects with a generic abort message when the lock wait is aborted without an Error reason', async () => {
    await mountPlugin({ attachImages: 'never', lockWaitMs: 10_000, lockRetryMs: 2_000 })
    setScenario({ mode: 'busy', times: 99 })
    const controller = new AbortController()
    const pending = execute({}, { signal: controller.signal })
    await waitForBusyEmit(99)
    controller.abort('cancelled')
    const result = await pending
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('aborted while waiting for the phone lock')
  })

  it('forwards --serial and fails a missing device without waiting out the lock budget', async () => {
    await mountPlugin({ attachImages: 'never', lockWaitMs: 2_000, lockRetryMs: 40 })
    setScenario({ mode: 'device-unavailable' })
    const started = Date.now()
    const result = await execute({ serial: 'BOGUS123' })
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('不在线')
    const argv = JSON.parse(readFileSync(join(bridgeRoot as string, 'last-argv.json'), 'utf8')) as string[]
    expect(argv).toContain('--serial')
    expect(argv).toContain('BOGUS123')
  })

  it('defaults the device-unavailable message when the payload omits error', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'device-unavailable-no-error' })
    const result = await execute({ serial: 'X' })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('指定的手机不可用')
  })

  it('omits --serial when the call does not name a device', async () => {
    await mountPlugin({ attachImages: 'never' })
    await execute()
    const argv = JSON.parse(readFileSync(join(bridgeRoot as string, 'last-argv.json'), 'utf8')) as string[]
    expect(argv).not.toContain('--serial')
  })

  it('rejects a blank serial', async () => {
    await mountPlugin({ attachImages: 'never' })
    const result = await execute({ serial: '   ' })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('non-empty')
  })

  it('reports unexpected exit codes', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'exit-other' })
    expect(resultText(await execute())).toContain('退出码 7')
  })

  it.skipIf(process.platform === 'win32')('reports the killed-child POSIX signal result', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'killed' })
    expect(resultText(await execute())).toMatch(/killed by signal/)
  })

  it('fails when a successful exit carries no usable JSON payload', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'success-no-json' })
    expect(resultText(await execute())).toContain('没有可解析的 JSON 结果行')
    setScenario({ mode: 'success-bad-fields' })
    expect(resultText(await execute())).toContain('缺少 run_id/run_dir/manifest')
  })

  it('renders the empty-result copy when Dewu finds nothing', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'empty' })
    const text = resultText(await execute())
    expect(text).toContain('未找到相似商品')
  })

  it('renders the unresolved-cards copy when the page has no priced cards', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'empty-cards' })
    const text = resultText(await execute())
    expect(text).toContain('未解析到带价格的商品卡')
  })

  it('omits the post-Top section when the run collected none', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'no-post' })
    const text = resultText(await execute())
    expect(text).not.toContain('翻页后')
  })

  it('skips missing run images and unsupported crop extensions', async () => {
    await ctx.plugin(StubAttachmentStore)
    attachments = ctx.get('attachments') as StubAttachmentStore
    await mountPlugin({ attachImages: 'always' })
    setScenario({ mode: 'missing-images' })
    const missing = await execute()
    expect(missing.isError).toBe(false)
    expect(attachments.saved).toEqual([])
    setScenario({ mode: 'unsupported-ext' })
    const unsupported = await execute({ imagePath: join(bridgeRoot as string, 'query2.jpg') })
    expect(unsupported.isError).toBe(false)
    // result_page.png still attaches; .bmp crop is skipped
    expect(attachments.saved.map(input => input.name)).toEqual(['result_page.png'])
  })

  it('degrades past image admission refusals but fails storage faults', async () => {
    await ctx.plugin(StubAttachmentStore)
    attachments = ctx.get('attachments') as StubAttachmentStore
    await mountPlugin({ attachImages: 'always' })
    attachments.saveError = new AttachmentError('too big', 'IMAGE_TOO_LARGE')
    const admitted = await execute()
    expect(admitted.isError).toBe(false)
    expect((admitted as { value: { images: unknown[] } }).value.images).toEqual([])
    attachments.saveError = new AttachmentError('disk full', 'ATTACHMENT_WRITE_FAILED')
    const stored = await execute({ imagePath: join(bridgeRoot as string, 'query3.jpg') })
    expect(stored.isError).toBe(true)
    expect(resultText(stored)).toContain('disk full')
  })

  it('rethrows non-ENOENT failures while reading run images', async () => {
    await ctx.plugin(StubAttachmentStore)
    await mountPlugin({ attachImages: 'always' })
    setScenario({ mode: 'dir-as-image' })
    const result = await execute()
    expect(result.isError).toBe(true)
    expect(resultText(result)).toMatch(/EISDIR|illegal operation|directory/i)
  })

  it('rejects an aborted call before execution starts', async () => {
    await mountPlugin({ attachImages: 'never' })
    const tool = ctx.tools.get('dewu_image_search')
    await expect(tool!.execute({ imagePath: join(bridgeRoot as string, 'query.jpg') }, {
      signal: AbortSignal.abort('too late'),
      callId: ToolCallId('aborted-direct'),
      rootCallId: ToolCallId('aborted-direct'),
      name: 'dewu_image_search',
      arguments: {},
      token: Symbol('aborted-direct') as ToolExecutionToken,
      deferContext: () => {},
      concludeTurn: () => {},
    } satisfies ToolRunContext)).rejects.toThrow('aborted before execution')
  })

  it('rejects a postCount outside 0..10', async () => {
    await mountPlugin({ attachImages: 'never' })
    const result = await execute({ postCount: 11 })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('postCount must be an integer')
  })

  it('materializes the latest user session image into inboxDir', async () => {
    await ctx.plugin(StubAttachmentStore)
    attachments = ctx.get('attachments') as StubAttachmentStore
    const inboxDir = join(bridgeRoot as string, 'inbox')
    await mountPlugin({ attachImages: 'never', inboxDir })
    const ref: ImageAttachmentRef = {
      attachmentId: AttachmentId('sha256:abc'),
      mediaType: 'image/png',
      bytes: 3,
      width: 1,
      height: 1,
      name: 'query.png',
    }
    const result = await execute({}, {
      omitImagePath: true,
      agent: fakeAgent({
        messages: [
          { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
          { role: 'user', content: [{ type: 'text', text: 'find this' }, { type: 'image', attachment: ref }] },
          undefined,
        ],
      }),
    })
    expect(result.isError).toBe(false)
    const written = readFileSync(join(inboxDir, 'sha256-abc.png'))
    expect(Buffer.from(written)).toEqual(Buffer.from([1, 2, 3]))
  })

  it('uses a blank imagePath as a request to take the session attachment', async () => {
    await ctx.plugin(StubAttachmentStore)
    await mountPlugin({ attachImages: 'never' })
    const ref: ImageAttachmentRef = {
      attachmentId: AttachmentId('att-1'),
      mediaType: 'image/jpeg',
      bytes: 3,
      width: 1,
      height: 1,
    }
    const result = await execute({ imagePath: '   ' }, {
      agent: fakeAgent({
        messages: [{ role: 'user', content: [{ type: 'image', attachment: ref }] }],
      }),
    })
    expect(result.isError).toBe(false)
  })

  it('fails when no imagePath and no session image are available', async () => {
    await mountPlugin({ attachImages: 'never' })
    const result = await execute({}, {
      omitImagePath: true,
      agent: fakeAgent({ messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }),
    })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('no imagePath given')
  })

  it('fails when session images are needed but attachments is absent', async () => {
    await mountPlugin({ attachImages: 'never' })
    const ref: ImageAttachmentRef = {
      attachmentId: AttachmentId('att-2'),
      mediaType: 'image/webp',
      bytes: 3,
      width: 1,
      height: 1,
    }
    const result = await execute({}, {
      omitImagePath: true,
      agent: fakeAgent({
        messages: [{ role: 'user', content: [{ type: 'image', attachment: ref }] }],
      }),
    })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('attachments service')
  })

  it('fails when the session image media type has no bridge extension', async () => {
    await ctx.plugin(StubAttachmentStore)
    attachments = ctx.get('attachments') as StubAttachmentStore
    attachments.readMediaType = 'image/bmp' as ImageMediaType
    await mountPlugin({ attachImages: 'never' })
    const ref: ImageAttachmentRef = {
      attachmentId: AttachmentId('att-3'),
      mediaType: 'image/png',
      bytes: 3,
      width: 1,
      height: 1,
    }
    const result = await execute({}, {
      omitImagePath: true,
      agent: fakeAgent({
        messages: [{ role: 'user', content: [{ type: 'image', attachment: ref }] }],
      }),
    })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('unsupported media type')
  })

  it('fails when deriveMessages returns undefined (no session history)', async () => {
    await mountPlugin({ attachImages: 'never' })
    const result = await execute({}, {
      omitImagePath: true,
      agent: fakeAgent({ messages: undefined }),
    })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('no imagePath given')
  })

  it('fails when the manifest is not an object or lacks card arrays', async () => {
    await mountPlugin({ attachImages: 'never' })
    setScenario({ mode: 'manifest-not-object' })
    expect(resultText(await execute())).toContain('manifest is not a JSON object')
    setScenario({ mode: 'manifest-missing-arrays' })
    expect(resultText(await execute({ imagePath: join(bridgeRoot as string, 'q.jpg') })))
      .toContain('缺少 top5/post_top3')
  })
})

describe('presentation helpers', () => {
  beforeEach(async () => {
    await mountPlugin({ attachImages: 'never' })
  })

  it('titles the pending call from imagePath or the session-attachment fallback', () => {
    const tool = ctx.tools.get('dewu_image_search')
    expect(tool?.presentCall?.({ imagePath: '/tmp/a.jpg' })).toMatchObject({
      card: 'generic',
      title: '得物以图搜图',
      rawInput: '/tmp/a.jpg',
    })
    expect(tool?.presentCall?.({})).toMatchObject({ rawInput: 'session attachment' })
    expect(tool?.isConcurrencySafe?.({})).toBe(false)
  })

  it('repeats text and meta images on the completed card', () => {
    const tool = ctx.tools.get('dewu_image_search')
    const withContent = tool?.presentResult?.({}, {
      content: [{ type: 'text', text: '摘要' }, { type: 'image', attachment: { attachmentId: 'x' } }],
      meta: {
        images: [
          { attachmentId: 'a1', mediaType: 'image/png', bytes: 1, width: 2, height: 3, name: 'n.png' },
          { mediaType: 'image/png' },
        ],
      },
    } as never)
    expect(withContent).toMatchObject({ card: 'generic', title: '得物搜款结果' })
    expect(withContent && 'content' in withContent ? withContent.content : undefined).toHaveLength(2)

    const empty = tool?.presentResult?.({}, { content: [], meta: {} } as never)
    expect(empty).toEqual({ card: 'generic', title: '得物搜款结果' })
  })
})
