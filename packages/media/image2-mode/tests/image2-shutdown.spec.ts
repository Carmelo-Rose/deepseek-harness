/** Image2 shutdown publishes its final state to the durable Session. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId, AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { prepareProfileShutdown } from '@deepseek-ai/dsh-app-boot'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { JsonlSessionHandle } from '@deepseek-ai/dsh-session-persistence-jsonl/src/storage.ts'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import Image2ModeService from '../src/index.ts'
import { image2JobEventValueOf } from '../src/types.ts'

const contexts: Context[] = []
const directories: string[] = []
const apiKeyEnv = 'IMAGE2_SHUTDOWN_TEST_KEY'

function errorMessages(error: unknown): string {
  if (error instanceof AggregateError) return [error.message, ...error.errors.map(errorMessages)].join('\n')
  if (error instanceof Error) return error.message
  return String(error)
}

class MemoryStore extends AttachmentStore {
  readonly imageLimits = {
    maxImageBytes: 1024 * 1024, maxImagesPerMessage: 8, maxMessageImageBytes: 1024 * 1024,
    maxImagePixels: 4096, maxImageDimension: 2000,
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const,
  }

  async validateImage(_input: SaveImageAttachment): Promise<void> {}

  async saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    return { attachmentId: AttachmentId(`sha256:${'ab'.repeat(32)}`), mediaType: input.mediaType,
      bytes: input.data.byteLength, width: 64, height: 64 }
  }

  async readImage(ref: ImageAttachmentRef): Promise<StoredImageAttachment> {
    return { data: new Uint8Array([1, 2, 3]), ref }
  }
}

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe.each(['backend-first', 'loop-first'] as const)('Image2 shutdown (%s)', (order) => {
  it.each([
    ['host', false, false, false, false], ['agent', false, false, false, false], ['image2', false, false, false, false],
    ['host', true, false, false, false], ['agent', true, false, false, false], ['image2', true, false, false, false],
    ['host', false, true, false, false], ['agent', false, true, false, false],
    ['host', false, true, false, true], ['agent', false, true, false, true],
    ['image2', false, true, false, true],
    ['host', false, true, false, true, 'same'], ['agent', false, true, false, true, 'same'],
    ['host', false, true, false, true, 'other'],
    ['host', false, true, false, true, 'flush-fails'],
    ['host', false, false, true, false], ['agent', false, false, true, false],
    ['host', false, false, true, true],
  ] as const)('closes %s (references: %s, end write fails: %s, flush fails: %s, already completed: %s, retry: %s)', async (scope, includeReferenceModels, failEndWrite, failFlush, completeBeforeShutdown, retry?: 'same' | 'other' | 'flush-fails') => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-image2-shutdown-'))
    directories.push(root)
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(AgentRegistry)
    if (order === 'backend-first') {
      await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions') })
      await ctx.plugin(AgentLoop, { agents: [] })
    } else {
      await ctx.plugin(AgentLoop, { agents: [] })
      await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions') })
    }
    await ctx.plugin(Storage)
    await ctx.plugin(StorageJson, { root: join(root, 'storage') })
    await ctx.plugin(StorageDomain, { backend: 'json' })
    await ctx.plugin(MemoryStore)
    await ctx.plugin(ImageGenerationService, { baseUrl: 'https://image.example', apiKeyEnv, pollIntervalMs: 1 })
    const image2 = await ctx.plugin(Image2ModeService)
    vi.stubEnv(apiKeyEnv, 'test-key')
    const vendor = Promise.withResolvers<undefined>()
    const entered = Promise.withResolvers<undefined>()
    const aborted = Promise.withResolvers<undefined>()
    let requests = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (!String(input).endsWith('/generate')) {
        return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
      }
      init?.signal?.addEventListener('abort', () => { aborted.resolve(undefined) }, { once: true })
      if (++requests === (includeReferenceModels ? 6 : 1)) entered.resolve(undefined)
      await vendor.promise
      return new Response(JSON.stringify({ results: [{ url: 'https://image.example/out.png' }] }), {
        headers: { 'content-type': 'application/json' },
      })
    }))
    const sessionId = SessionId(`image2-${scope}-${order}-${String(includeReferenceModels)}-${String(failEndWrite)}-${String(failFlush)}-${String(completeBeforeShutdown)}`)
    const agent = await ctx.agents.create({ sessionId, agentOptions: { provider: 'mock', model: 'mock' } })
    const receipt = await ctx.image2.generate({
      sessionId, prompt: '一只猫', aspectRatio: '1:1', variants: 1, includeReferenceModels, returnOnStart: true,
    })
    expect(receipt.ok).toBe(true)
    await entered.promise
    let injectedFailures = 0
    const backgroundError = vi.spyOn(ctx.logger, 'error')
    if (failEndWrite) {
      const session = ctx.sessions.get(sessionId)
      if (session === undefined) throw new Error('session is missing')
      const append = session.append.bind(session)
      vi.spyOn(session, 'append').mockImplementation((type, data, ...opts) => {
        if (type === 'image2/job-end' && injectedFailures === 0) { injectedFailures++; throw new Error('end write failed') }
        return Reflect.apply(append, session, [type, data, ...opts]) as ReturnType<typeof session.append>
      })
    }
    if (failFlush) {
      vi.spyOn(JsonlSessionHandle.prototype, 'flush').mockImplementationOnce(() => {
        injectedFailures++
        return Promise.reject(new Error('JSONL flush failed'))
      })
    }
    if (completeBeforeShutdown) {
      vendor.resolve(undefined)
      if (failEndWrite) {
        // Logging the failed write precedes history recovery. This case closes an already completed job.
        await vi.waitFor(() => {
          expect(backgroundError).toHaveBeenCalled()
          expect(ctx.sessions.get(sessionId)?.snapshotEvents().some(event => event.type === 'image2/job-end')).toBe(true)
        }, { timeout: 5000 })
      } else {
        await vi.waitFor(async () => {
          const history = await ctx.image2.list({})
          expect(history.ok).toBe(true)
          if (history.ok) expect(history.value.items[0]?.snapshot.slots[0]?.status).toBe('succeeded')
        })
      }
    }
    if (retry !== undefined) {
      if (!receipt.ok) throw new Error('job was not accepted')
      if (retry === 'same' || retry === 'flush-fails') {
        if (retry === 'flush-fails') {
          const flush = vi.spyOn(JsonlSessionHandle.prototype, 'flush').mockRejectedValueOnce(new Error('retry flush failed'))
          await expect(ctx.image2.retrySlot({ sessionId, jobId: receipt.value.jobId, index: 0 })).rejects.toThrow('retry flush failed')
          flush.mockRestore()
        } else {
          const requestsBeforeRetry = requests
          const retried = await ctx.image2.retrySlot({ sessionId, jobId: receipt.value.jobId, index: 0 })
          expect(retried.ok).toBe(true)
          expect(requests).toBe(requestsBeforeRetry + 1)
        }
      } else {
        const another = await ctx.image2.generate({ sessionId, prompt: '另一只猫', aspectRatio: '1:1', variants: 1 })
        expect(another.ok).toBe(true)
      }
    }
    let closing: Promise<void>
    if (scope === 'host') {
      closing = (async () => { await prepareProfileShutdown(ctx); await ctx.fiber.dispose() })()
    } else if (scope === 'agent') {
      closing = agent.dispose()
    } else {
      closing = image2.dispose()
    }
    const outcome = closing.then(() => undefined, (error: unknown) => error)
    try {
      await Promise.race([aborted.promise, outcome])
    } finally {
      vendor.resolve(undefined)
    }
    const error = await outcome
    if ((failEndWrite && retry !== 'same') || failFlush) {
      expect(injectedFailures).toBe(1)
      // A failed terminal write is retained and retried by history recovery, so
      // shutdown settles cleanly instead of marking the accepted job failed.
      expect(error).toBeUndefined()
      if (failEndWrite) {
        expect(backgroundError).toHaveBeenCalled()
        expect(backgroundError.mock.calls.map(call => errorMessages(call[0])).join('\n')).toContain('end write failed')
      }
      if (scope === 'image2') await expect(agent.dispose()).resolves.toBeUndefined()
      await ctx.fiber.dispose()

      if (completeBeforeShutdown) {
        const verify = new Context()
        contexts.push(verify)
        await verify.plugin(JsonlSessionPersistence, { root: join(root, 'sessions') })
        const reader = await verify.sessionPersistence.open(sessionId, 'read')
        const { events } = await reader.read()
        await reader.close()
        const end = events.find(event => event.type === 'image2/job-end')
        expect(end?.type).toBe('image2/job-end')
        if (end?.type === 'image2/job-end') {
          expect(['succeeded', 'failed']).toContain(end.data.snapshot.slots[0]?.status)
        }
      }
      return
    }
    if (error !== undefined) throw error
    if (scope !== 'host') await ctx.fiber.dispose()

    const verify = new Context()
    contexts.push(verify)
    await verify.plugin(JsonlSessionPersistence, { root: join(root, 'sessions') })
    const reader = await verify.sessionPersistence.open(sessionId, 'read')
    const { events } = await reader.read()
    await reader.close()
    const end = events.find(event => event.type === 'image2/job-end')
    expect(end?.type).toBe('image2/job-end')
    if (end?.type === 'image2/job-end') {
      expect(['succeeded', 'failed']).toContain(end.data.snapshot.slots[0]?.status)
      if (includeReferenceModels) {
        const references = image2JobEventValueOf(end.data).snapshot.referenceModels
        expect(references).toHaveLength(5)
        expect(references?.every(reference => reference.status !== 'generating')).toBe(true)
      }
    }
    await verify.plugin(SessionStore)
    await verify.plugin(Storage)
    await verify.plugin(StorageJson, { root: join(root, 'storage') })
    await verify.plugin(StorageDomain, { backend: 'json' })
    await verify.plugin(MemoryStore)
    await verify.plugin(ImageGenerationService, { baseUrl: 'https://image.example', apiKeyEnv, pollIntervalMs: 1 })
    await verify.plugin(Image2ModeService)
    const history = await verify.image2.list({})
    expect(history.ok).toBe(true)
    if (history.ok && receipt.ok) {
      const row = history.value.items.find(item => item.jobId === receipt.value.jobId)
      expect(['succeeded', 'failed']).toContain(row?.snapshot.slots[0]?.status)
      if (includeReferenceModels) {
        expect(row?.snapshot.referenceModels).toHaveLength(5)
        expect(row?.snapshot.referenceModels?.every(reference => reference.status !== 'generating')).toBe(true)
      }
    }
  }, 20_000)
})
