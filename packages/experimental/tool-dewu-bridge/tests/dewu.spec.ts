/**
 * Behavior tests for `dewu_image_search` against a stub bridge.py: python is
 * resolved to node and the fixture (JavaScript in a .py name) reproduces the
 * three exit-code paths the real bridge contract defines — success JSON,
 * exit 2 risk-control failure, exit 3 phone-lock busy.
 */

import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentStore, AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentLimits, ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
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

  override validateImage(): Promise<void> {
    return Promise.resolve()
  }

  override saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    this.saved.push(input)
    const index = this.saved.length
    return Promise.resolve({
      attachmentId: AttachmentId(`stub-${index}`),
      mediaType: input.mediaType,
      bytes: input.data.byteLength,
      width: 4,
      height: 4,
      ...input.name === undefined ? {} : { name: input.name },
    })
  }

  override readImage(ref: ImageAttachmentRef): Promise<StoredImageAttachment> {
    return Promise.resolve({ data: new Uint8Array([1, 2, 3]), ref })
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

function execute(): ReturnType<Context['tools']['execute']> {
  callNumber += 1
  return ctx.tools.execute({
    signal: new AbortController().signal,
    callId: ToolCallId(`dewu-test-${callNumber}`),
    name: 'dewu_image_search',
    arguments: { imagePath: join(bridgeRoot as string, 'query.jpg') },
  })
}

function resultText(result: Awaited<ReturnType<Context['tools']['execute']>>): string {
  return result.content
    .filter(block => block.type === 'text')
    .map(block => (block as { text: string }).text)
    .join('')
}

beforeEach(async () => {
  bridgeRoot = mkdtempSync(join(tmpdir(), 'dewu-bridge-root-'))
  copyFileSync(fakeBridgeFixture, join(bridgeRoot, 'bridge.py'))
  setScenario({ mode: 'success' })
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalSubprocessRuntime)
})

afterEach(async () => {
  if (fiber !== undefined) await fiber.dispose()
  if (bridgeRoot !== undefined) rmSync(bridgeRoot, { recursive: true, force: true })
  bridgeRoot = undefined
  attachments = undefined
  fiber = undefined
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
    expect(value.postTop3.map(card => card.rank)).toEqual([6])
    expect(value.images).toEqual([])
    expect(result.content.some(block => block.type === 'image')).toBe(false)
    const text = resultText(result)
    expect(text).toContain('波点吊带连衣裙')
    expect(text).toContain('翻页后 rank6~6')
  })

  it('attaches run images and emits image blocks when attachImages is always', async () => {
    await ctx.plugin(StubAttachmentStore)
    attachments = ctx.get('attachments') as StubAttachmentStore
    await mountPlugin({ attachImages: 'always' })
    const result = await execute()
    expect(result.isError).toBe(false)
    // result_page.png plus the rank6 crop
    expect(attachments.saved.map(input => input.name)).toEqual(['result_page.png', 'rank6.jpg'])
    expect(result.content.some(block => block.type === 'image')).toBe(true)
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
})
