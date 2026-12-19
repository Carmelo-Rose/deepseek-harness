// @vitest-environment jsdom
/** The two composer and existing-image entry points for persisted layer splits. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Image2LayerTask } from '@deepseek-ai/dsh-image2-mode/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyComposer } from '../src/client/composer.ts'
import { Image2SlotGallery } from '../src/client/ImageGallery.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh)
const SESSION = 's1' as SessionId

const image = (id: string, name?: string): ImageAttachmentRef => ({
  attachmentId: id as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 4,
  width: 8,
  height: 8,
  ...name === undefined ? {} : { name },
})

describe('generated-image layer confirmation', () => {
  it('shows the original image, leaves Cancel inert, and submits only after confirmation', async () => {
    const source = image('sha256:tile', 'tile.png')
    const loadImage = vi.fn(async (_ref: ImageAttachmentRef, variant: string) => `blob:${variant}`)
    const splitLayers = vi.fn()
    render(<Image2SlotGallery {...{
      slots: [{ index: 0, status: 'succeeded', attempt: 1, image: source }],
      aspectRatio: '1:1',
      loadImage,
      onRetry: undefined,
      onUseAsReference: vi.fn(),
      split: { detectPanels: vi.fn(async () => []), splitPanels: vi.fn(async () => undefined) },
      splitLayers,
      selectionScope: 'job-1',
      t,
    }} />)

    const open = await screen.findByRole('button', { name: '拆分图层：tile.png' })
    fireEvent.click(open)
    const dialog = await screen.findByRole('dialog', { name: '拆分图层' })
    expect(await within(dialog).findByRole('img', { name: '原图' })).toHaveProperty('src', 'blob:original')
    expect(loadImage).toHaveBeenCalledWith(source, 'original')
    fireEvent.click(dialog.querySelector('[data-image2-layer-cancel]') as HTMLButtonElement)
    expect(screen.queryByRole('dialog', { name: '拆分图层' })).toBeNull()
    expect(splitLayers).not.toHaveBeenCalled()

    fireEvent.click(open)
    const reopened = await screen.findByRole('dialog', { name: '拆分图层' })
    await within(reopened).findByRole('img', { name: '原图' })
    fireEvent.click(within(reopened).getByRole('button', { name: '确认拆分' }))
    expect(splitLayers).toHaveBeenCalledExactlyOnceWith(source)
    expect(screen.queryByRole('dialog', { name: '拆分图层' })).toBeNull()
  })
})

describe('composer layer-split registrations', () => {
  it('uses the persisted remote for both entries and injects retry plus connection state', async () => {
    const source = image('sha256:source', 'source.png')
    const task: Image2LayerTask = {
      splitId: 'split-1' as Image2LayerTask['splitId'],
      source,
      attempt: 1,
      status: 'failed',
      message: 'temporary failure',
    }
    const remoteSplitLayers = vi.fn(async () => ({ ok: true, value: { ok: true, value: task } }))
    const connectionState = createSnapshotStore<string | undefined>('disconnected')
    const registered: Array<{
      readonly name: string
      readonly id?: string
      readonly key?: string
      readonly label?: () => string
      readonly inject?: (sessionId: SessionId) => Record<string, unknown>
    }> = []
    const draftId = 'draft-1' as DraftAttachmentId
    const conversation = {
      attachmentPresentation: { set: vi.fn() },
      toolFocus: {
        set: vi.fn(), release: vi.fn(),
        storeFor: () => createSnapshotStore<string | null>(null),
      },
      toolPlaceholder: { set: vi.fn() },
      composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      registerSubmitInterceptor: vi.fn(),
      serializeDraftAttachments: vi.fn(async () => ({
        attachments: [{ type: 'image' as const, mediaType: 'image/png' as const, name: 'source.png', data: 'YQ==' }],
      })),
      releaseDraftAttachment: vi.fn(),
      releaseDraftAttachments: vi.fn(),
      resolveImage: vi.fn(async () => 'blob:source'),
      createDrafts: vi.fn(),
      resolveDraftAttachments: vi.fn(() => []),
      input: { for: vi.fn() },
    }
    const remote = {
      $on: vi.fn(() => () => undefined),
      image2: { splitLayers: remoteSplitLayers },
    }

    applyComposer({
      slots: {
        inject: (_name: string, register: () => unknown) => { register() },
        register: (options: (typeof registered)[number]) => {
          registered.push(options)
          return () => undefined
        },
      },
      uiConversation: { events: { register: vi.fn() } },
      conversation,
      effect: (start: () => unknown) => { start() },
      get: (name: string) => {
        if (name === 'inputTriggers') return { registerSource: () => () => undefined }
        if (name === 'connection') return { state: connectionState }
        return undefined
      },
      locale: { bind: () => t },
      remote,
      sessions: { scope: vi.fn() },
    } as never)

    expect(registered.some(entry => entry.id === 'image2-layer-split')).toBe(false)
    const characterDesk = registered.find(entry => entry.id === 'character-desk' && entry.name === 'conversation.input.left')
    expect(characterDesk).toMatchObject({ order: 40.5 })
    expect(registered.some(entry => entry.name === 'conversation.localActivity' && entry.id === 'character-desk')).toBe(true)
    characterDesk?.inject?.(SESSION)
    expect(conversation.toolFocus.set).not.toHaveBeenCalled()
    const composer = registered.find(entry => entry.name === 'conversation.input.left' && entry.id === 'image2')
    const jobNode = registered.find(entry => entry.key === 'image2-job')
    const layersNode = registered.find(entry => entry.key === 'image2-layers')
    expect(composer?.inject?.(SESSION)?.splitLayerDraft).toBeTypeOf('function')
    expect(jobNode?.inject?.(SESSION)?.splitLayers).toBeTypeOf('function')
    const node = layersNode?.inject?.(SESSION)
    const hooks = node?.hooks as { readonly connectionState?: unknown } | undefined
    expect(hooks?.connectionState).toBe(connectionState)
    const hooksAgain = layersNode?.inject?.(SESSION)?.hooks as { readonly connectionState?: unknown } | undefined
    expect(hooksAgain?.connectionState).toBe(connectionState)

    const splitDraft = composer?.inject?.(SESSION)?.splitLayerDraft as (
      id: DraftAttachmentId,
      instruction: string,
    ) => Promise<{ ok: true } | { ok: false; message: string }>
    await expect(splitDraft(draftId, '只拆人物')).resolves.toEqual({ ok: true })
    expect(conversation.serializeDraftAttachments).toHaveBeenCalledWith([draftId])
    expect(remoteSplitLayers).toHaveBeenCalledWith({
      sessionId: SESSION,
      image: { mediaType: 'image/png', name: 'source.png', data: 'YQ==' },
      returnOnStart: true,
      instruction: '只拆人物',
    })

    const consume = node?.consumeLayerReveal as (id: Image2LayerTask['splitId']) => boolean
    expect(consume(task.splitId)).toBe(true)
    expect(consume(task.splitId)).toBe(false)
    const retry = node?.retryLayerSplit as (retryTask: Image2LayerTask) => Promise<void>
    await retry(task)
    expect(remoteSplitLayers).toHaveBeenLastCalledWith({
      sessionId: SESSION,
      image: source,
      returnOnStart: true,
      retry: { splitId: task.splitId, attempt: task.attempt },
    })

    expect(consume(task.splitId)).toBe(false)
    const splitExisting = jobNode?.inject?.(SESSION)?.splitLayers as (image: ImageAttachmentRef) => void
    splitExisting(source)
    await waitFor(() => { expect(consume(task.splitId)).toBe(true) })
    await waitFor(() => {
      expect(remoteSplitLayers).toHaveBeenLastCalledWith({
        sessionId: SESSION,
        image: source,
        returnOnStart: true,
      })
    })
  })
})
