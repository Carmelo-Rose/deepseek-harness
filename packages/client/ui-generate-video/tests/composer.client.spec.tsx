// @vitest-environment jsdom
/** Video Studio composer controls, visual style workbench, validation, and prompt handoff. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  ComposerFileAttachment, ComposerImageAttachment, ComposerSubmitInterceptor, ComposerSubmitRequest,
  DraftAttachmentId, InputActions, InputState,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { VideoChip, type VideoChipInjected, type VideoChipProps } from '../src/client/VideoChip.tsx'
import { VideoDock } from '../src/client/VideoDock.tsx'
import { VideoTemplates } from '../src/client/VideoTemplates.tsx'
import { VideoUsePrompt } from '../src/client/VideoUsePrompt.tsx'
import { VideoWorkbench, type VideoWorkbenchProps } from '../src/client/VideoWorkbench.tsx'
import { VIDEO_TOOL_ID, audioReferences, createVideoStore, resolveComposerDuration, videoDraftOf } from '../src/client/settings.ts'
import { VIDEO_STYLE_SPECS, videoStyleSpecOf } from '../src/client/video-styles.ts'
import { zh } from '../src/client/locales.ts'
import { apply } from '../src/client/index.ts'
import { SessionInputShell } from '../../ui-conversation/src/client/input/facade.ts'
import type { DirectVideoRequest, VideoModelOption } from '@deepseek-ai/dsh-tool-generate-video/types'

afterEach(cleanup)
const t = makeTranslate(zh)
const sid = SessionId('video-composer-test')
const unused = (): never => { throw new Error('unused framework seat') }
const input: InputState = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
const inputActions: InputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertText: () => false, insertQuote: () => false,
  setDraft: vi.fn(), persistDraft: vi.fn(), addAttachments: () => true,
  removeAttachment: vi.fn(), pruneAttachments: vi.fn(), submit: vi.fn(),
}
const standard: StandardPropsOf<'conversation.input.left'> = {
  sessionId: sid, useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot(sid))),
  useContextMenu: contextMenuHook(),
  useProjection: () => undefined, useConversation: unused, useInput: bindSnapshotSelector(createSnapshotStore(input)),
  inputActions, useChat: unused, useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused,
  usePanelInfo: unused, useTrajectory: unused, useWorkspaces: unused, useResource: unused,
  ...allowAllAccess,
}

function harness(models: readonly VideoModelOption[] = []) {
  const store = createVideoStore().create()
  const focus = createSnapshotStore<string | null>(VIDEO_TOOL_ID)
  const modelStore = createSnapshotStore<readonly VideoModelOption[]>(models)
  let interceptor: ComposerSubmitInterceptor | undefined
  const unregister = vi.fn()
  const send = vi.fn(async (_request: ComposerSubmitRequest, _args: Omit<DirectVideoRequest, 'sessionId' | 'images'>, _images: boolean) => ({ kind: 'success' as const }))
  const remake = vi.fn(async (_request: ComposerSubmitRequest, _notes: string) => ({ kind: 'success' as const }))
  const imageCount = vi.fn((request: ComposerSubmitRequest) => request.attachmentIds.length)
  const setPlaceholder = vi.fn()
  let activate: (() => void) | undefined
  const seats: VideoChipProps = {
    ...standard, pickAttachments: vi.fn(), useStore: bindSnapshotSelector(store), actions: store.actions,
    useToolFocus: bindSnapshotSelector(focus),
    useToolRoster: bindSnapshotSelector(createSnapshotStore([
      { id: VIDEO_TOOL_ID, label: zh['chip.label'] },
      { id: 'image2', label: zh['studio.mode.image'] },
    ])),
    useVideoModels: bindSnapshotSelector(modelStore),
    registerActivation: (callback) => { activate = callback; return () => { activate = undefined } },
    setFocus: (next) => { focus.set(next) }, setPlaceholder, imageCount, send, remake, t,
    registerSubmitInterceptor: (fn) => { interceptor = fn; return unregister },
  }
  return {
    store, focus, modelStore, seats, send, remake, imageCount, setPlaceholder, unregister,
    activate: () => {
      if (activate === undefined) throw new Error('activation callback not registered')
      activate()
    },
    submit: (over: Partial<ComposerSubmitRequest> = {}) => {
      if (interceptor === undefined) throw new Error('input interceptor not mounted')
      return interceptor({ sessionId: sid, text: '纸飞机掠过云层', draftText: '纸飞机掠过云层', references: [],
        attachmentIds: [], mode: 'queue', signal: new AbortController().signal, ...over })
    },
  }
}

describe('video composer', () => {
  it('registers the same direct-video activation used by the idle chip', async () => {
    const h = harness()
    h.focus.set(null)
    render(<VideoChip {...h.seats} />)

    act(() => { h.activate() })

    expect(h.focus.getSnapshot()).toBe(VIDEO_TOOL_ID)
    await waitFor(() => { expect(screen.getByRole('button', { name: zh['studio.modeSwitch'] })).toBeTruthy() })
  })

  it('checks the current focus before invoking a captured video handler and loads remote models', async () => {
    const focus = createSnapshotStore<string | null>(VIDEO_TOOL_ID)
    let registered: ComposerSubmitInterceptor | undefined
    const entries: Array<{ name: string; inject?: (sessionId: SessionId) => unknown }> = []
    apply({
      effect: (start: () => unknown) => { start() },
      locale: { register: () => () => {}, bind: () => t },
      slots: {
        inject: (_name: string, callback: () => unknown) => callback(),
        register: (entry: typeof entries[number]) => { entries.push(entry); return () => {} },
      },
      uiConversation: { events: { register: () => () => {} } },
      remote: {
        videoGeneration: {
          models: vi.fn(async () => ({
            ok: true,
            value: [{ id: 'seedance-2.5', label: '即梦 Seedance 2.5' }],
          })),
        },
      },
      conversation: {
        composerToolChip: () => ({ hooks: { toolFocus: focus, toolRoster: createSnapshotStore([]) } }),
        toolFocus: { storeFor: () => focus, set: vi.fn(), registerMode: () => () => {} },
        registerSubmitInterceptor: (_sessionId: SessionId, interceptor: ComposerSubmitInterceptor) => {
          registered = interceptor
          return () => {}
        },
      },
    } as never)
    expect(entries.map(entry => entry.name)).toContain('conversation.input.workbench')
    const injected = entries[0]?.inject?.(sid) as VideoChipInjected
    const unsub = injected.hooks.videoModels.subscribe(() => {})
    await waitFor(() => {
      expect(injected.hooks.videoModels.getSnapshot()).toEqual([{ id: 'seedance-2.5', label: '即梦 Seedance 2.5' }])
    })
    unsub()
    const staleHandler = vi.fn(async () => ({ kind: 'success' as const }))
    injected.registerSubmitInterceptor(staleHandler)
    focus.set(null)
    await expect(registered?.({
      sessionId: sid, text: 'original', draftText: 'original', references: [], attachmentIds: [],
      mode: 'queue', signal: new AbortController().signal, composerFocus: { id: VIDEO_TOOL_ID, direct: true },
    })).resolves.toEqual({ kind: 'error', text: zh['submit.modeChanged'] })
    expect(staleHandler).not.toHaveBeenCalled()
  })

  it('keeps the fallback model list when the Remote catalog is missing, empty, or unreachable', async () => {
    const mount = (remote: unknown) => {
      const entries: Array<{ inject?: (sessionId: SessionId) => unknown }> = []
      apply({
        effect: (start: () => unknown) => {
          const dispose = start()
          if (typeof dispose === 'function') (dispose as () => void)()
        },
        locale: { register: () => () => {}, bind: () => t },
        slots: {
          inject: (_name: string, callback: () => unknown) => callback(),
          register: (entry: { inject?: (sessionId: SessionId) => unknown }) => {
            entries.push(entry)
            return () => {}
          },
        },
        uiConversation: { events: { register: () => () => {} } },
        remote,
        conversation: {
          composerToolChip: () => ({ hooks: { toolFocus: createSnapshotStore<string | null>(null), toolRoster: createSnapshotStore([]) } }),
          toolFocus: { storeFor: () => createSnapshotStore<string | null>(null), set: vi.fn() },
          registerSubmitInterceptor: () => () => {},
        },
      } as never)
      return (entries[0]?.inject?.(sid) as VideoChipInjected).hooks.videoModels
    }

    const missing = mount({})
    const unsubMissing = missing.subscribe(() => {})
    expect(missing.getSnapshot()).toEqual([])
    unsubMissing()

    const empty = mount({
      videoGeneration: { models: vi.fn(async () => ({ ok: true, value: [] })) },
    })
    const unsubEmpty = empty.subscribe(() => {})
    await waitFor(() => { expect(empty.getSnapshot()).toEqual([]) })
    unsubEmpty()

    const refused = mount({
      videoGeneration: { models: vi.fn(async () => ({ ok: false })) },
    })
    const unsubRefused = refused.subscribe(() => {})
    await waitFor(() => { expect(refused.getSnapshot()).toEqual([]) })
    unsubRefused()

    const unreachable = mount({
      videoGeneration: { models: vi.fn(async () => { throw new Error('catalog down') }) },
    })
    const unsubUnreachable = unreachable.subscribe(() => {})
    await waitFor(() => { expect(unreachable.getSnapshot()).toEqual([]) })
    unsubUnreachable()

    const modelsFn = vi.fn(async () => ({ ok: true, value: 1 }))
    const odd = mount({ videoGeneration: { models: modelsFn } })
    const first = odd.subscribe(() => {})
    const second = odd.subscribe(() => {})
    await waitFor(() => { expect(modelsFn).toHaveBeenCalledOnce() })
    first()
    second()
  })

  it('forwards Remote generate, remake, and cancel verbs from slot inject factories', async () => {
    type Registered = {
      name: string
      label?: () => string
      tag?: () => string
      inject?: (sessionId: SessionId) => unknown
    }
    const entries: Registered[] = []
    const setFocus = vi.fn()
    const setPlaceholder = vi.fn()
    const registerSubmitInterceptor = vi.fn(
      (_sessionId: SessionId, interceptor: ComposerSubmitInterceptor) => interceptor,
    )
    const releaseDraftAttachment = vi.fn()
    const engage = vi.fn()
    let bound = true
    const imageAtt = {
      kind: 'image' as const,
      id: 'img' as DraftAttachmentId,
      file: new File(['x'], 'product.png', { type: 'image/png' }),
      previewUrl: 'blob:img',
    }
    const videoAtt: ComposerFileAttachment = {
      kind: 'file',
      id: 'vid' as DraftAttachmentId,
      file: new File(['mp4'], 'source.mp4', { type: 'video/mp4' }),
    }
    const textAtt: ComposerFileAttachment = {
      kind: 'file',
      id: 'txt' as DraftAttachmentId,
      file: new File(['nope'], 'notes.txt', { type: 'text/plain' }),
    }
    const resolveDraftAttachments = vi.fn((ids: readonly DraftAttachmentId[]) => {
      if (ids.includes('roles' as DraftAttachmentId)) return [imageAtt]
      if (ids.includes('videoType' as DraftAttachmentId)) return [imageAtt, textAtt]
      if (ids.includes('ok' as DraftAttachmentId) || ids.includes('img' as DraftAttachmentId)) {
        return ids.includes('vid' as DraftAttachmentId) || ids.includes('ok' as DraftAttachmentId)
          ? [imageAtt, videoAtt]
          : ids.map(id => id.startsWith('img') ? imageAtt : textAtt)
      }
      return ids.map(id => String(id).startsWith('img') ? imageAtt : textAtt)
    })
    const serializeDraftAttachments = vi.fn(async (ids: readonly DraftAttachmentId[]) => {
      if (ids.includes('throw' as DraftAttachmentId)) throw new Error('upload failed')
      if (ids.includes('mismatch' as DraftAttachmentId)) {
        return { attachments: [
          { type: 'image', mediaType: 'image/png', data: 'AA' },
          { type: 'image', mediaType: 'image/png', data: 'BB' },
        ] }
      }
      if (ids.includes('unbind' as DraftAttachmentId)) bound = false
      if (ids.includes('named' as DraftAttachmentId) || ids.includes('unbind' as DraftAttachmentId)) {
        return { attachments: [
          { type: 'image', mediaType: 'image/png', data: 'AA', name: 'product.png' },
          { type: 'file', receiptId: 'receipt-1' },
        ] }
      }
      return { attachments: [
        { type: 'image', mediaType: 'image/png', data: 'AA' },
        { type: 'file', receiptId: 'receipt-1' },
        { type: 'text', text: 'skip' },
      ] }
    })
    const generate = vi.fn(async () => ({ ok: true, value: { ok: true } }))
    const remakeRemote = vi.fn(async () => ({
      ok: true,
      value: { ok: true, value: { status: 'succeeded' } },
    }))
    const cancel = vi.fn(async () => ({ ok: true, value: { ok: true } }))
    const models = vi.fn(async () => ({
      ok: true, value: [{ id: 'minimax-h3', label: 'MiniMax H3' }],
    }))
    let registerModeDispose: (() => void) | undefined
    apply({
      effect: (start: () => unknown) => {
        const dispose = start()
        if (typeof dispose === 'function') registerModeDispose = () => { dispose() }
      },
      locale: { register: () => () => {}, bind: () => t },
      slots: {
        inject: (_name: string, callback: () => unknown) => callback(),
        register: (entry: Registered) => {
          entries.push(entry)
          return () => {}
        },
      },
      uiConversation: { events: { register: () => () => {} } },
      remote: { videoGeneration: { models, generate, remake: remakeRemote, cancel } },
      sessions: {
        binding: () => bound ? { session: { engage } } : undefined,
      },
      conversation: {
        composerToolChip: () => ({ hooks: { toolFocus: createSnapshotStore<string | null>(VIDEO_TOOL_ID), toolRoster: createSnapshotStore([]) } }),
        toolFocus: {
          storeFor: () => createSnapshotStore<string | null>(VIDEO_TOOL_ID),
          set: setFocus,
          registerMode: () => () => {},
          release: vi.fn(),
        },
        toolPlaceholder: { set: setPlaceholder },
        registerSubmitInterceptor,
        resolveDraftAttachments,
        serializeDraftAttachments,
        releaseDraftAttachment,
      },
    } as never)

    expect(entries.map(entry => entry.name)).toEqual([
      'conversation.input.left',
      'conversation.input.workbench',
      'tool.call.videoPrompt.actions',
      'conversation.chat.node',
    ])
    const left = entries[0]!
    expect(left.label?.()).toBe(zh['chip.label'])
    expect(left.tag?.()).toBe(zh['composer.beta'])
    const chip = left.inject?.(sid) as VideoChipInjected
    chip.setFocus(VIDEO_TOOL_ID)
    chip.setFocus(null)
    expect(setFocus).toHaveBeenCalledWith(sid, VIDEO_TOOL_ID, { hidesModelSeat: true, studioLayout: true })
    expect(setFocus).toHaveBeenCalledWith(sid, null, undefined)
    chip.setPlaceholder('描述视频')
    expect(setPlaceholder).toHaveBeenCalledWith(sid, '描述视频')

    const pass = vi.fn(async () => ({ kind: 'success' as const }))
    chip.registerSubmitInterceptor(pass)
    const wrapped = registerSubmitInterceptor.mock.calls[0]?.[1] as ComposerSubmitInterceptor
    const baseReq: ComposerSubmitRequest = {
      sessionId: sid, text: '镜头', draftText: '镜头', references: [], attachmentIds: [],
      mode: 'queue', signal: new AbortController().signal,
    }
    await expect(wrapped({ ...baseReq, composerFocus: { id: 'image2', direct: true } })).resolves.toEqual({ kind: 'success' })
    expect(pass).toHaveBeenCalledOnce()

    expect(chip.imageCount({ ...baseReq, attachmentIds: ['img' as DraftAttachmentId, 'txt' as DraftAttachmentId] })).toBe(1)

    const sendArgs = {
      prompt: '镜头', model: 'minimax-h3', aspectRatio: 'landscape' as const,
      resolution: '768p' as const, duration: 5, referenceAudioUrls: [],
    }
    bound = false
    await expect(chip.send(baseReq, sendArgs, true)).resolves.toEqual({ kind: 'error', text: zh['submit.unavailable'] })
    bound = true
    generate.mockResolvedValueOnce({ ok: false } as never)
    await expect(chip.send({ ...baseReq, attachmentIds: ['img' as DraftAttachmentId] }, sendArgs, true))
      .resolves.toEqual({ kind: 'error', text: zh['submit.failed'] })
    generate.mockResolvedValueOnce({ ok: true, value: { ok: false } } as never)
    await expect(chip.send(baseReq, sendArgs, false)).resolves.toEqual({ kind: 'error', text: zh['submit.failed'] })
    await expect(chip.send({ ...baseReq, attachmentIds: ['named' as DraftAttachmentId] }, sendArgs, true))
      .resolves.toEqual({ kind: 'success' })
    expect(releaseDraftAttachment).toHaveBeenCalledWith('named')
    expect(engage).toHaveBeenCalled()

    bound = false
    await expect(chip.remake(baseReq, 'note')).resolves.toEqual({ kind: 'error', text: zh['submit.unavailable'] })
    bound = true
    await expect(chip.remake(baseReq, 'n'.repeat(2001))).resolves.toEqual({ kind: 'error', text: zh['submit.hatNotesLimit'] })
    await expect(chip.remake({ ...baseReq, attachmentIds: ['roles' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: zh['submit.hatRoles'] })
    await expect(chip.remake({ ...baseReq, attachmentIds: ['videoType' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: zh['submit.hatVideoType'] })
    await expect(chip.remake({ ...baseReq, attachmentIds: ['throw' as DraftAttachmentId, 'ok' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: zh['submit.hatUpload'] })
    await expect(chip.remake({ ...baseReq, attachmentIds: ['mismatch' as DraftAttachmentId, 'ok' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: zh['submit.hatRoles'] })
    remakeRemote.mockResolvedValueOnce({ ok: false, error: { message: 'gateway down' } } as never)
    await expect(chip.remake({ ...baseReq, attachmentIds: ['ok' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: 'gateway down' })
    remakeRemote.mockResolvedValueOnce({ ok: true, value: { ok: false } } as never)
    await expect(chip.remake({ ...baseReq, attachmentIds: ['ok' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: zh['submit.unavailable'] })
    remakeRemote.mockResolvedValueOnce({
      ok: true, value: { ok: true, value: { status: 'failed', error: 'vendor' } },
    } as never)
    await expect(chip.remake({ ...baseReq, attachmentIds: ['ok' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: 'vendor' })
    remakeRemote.mockResolvedValueOnce({
      ok: true, value: { ok: true, value: { status: 'stopped' } },
    } as never)
    await expect(chip.remake({ ...baseReq, attachmentIds: ['ok' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: zh['submit.hatStopped'] })
    remakeRemote.mockRejectedValueOnce(new Error('network'))
    await expect(chip.remake({ ...baseReq, attachmentIds: ['ok' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: 'network' })
    remakeRemote.mockRejectedValueOnce('nope')
    await expect(chip.remake({ ...baseReq, attachmentIds: ['ok' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: 'nope' })
    await expect(chip.remake({ ...baseReq, attachmentIds: ['unbind' as DraftAttachmentId, 'ok' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'error', text: zh['submit.unavailable'] })
    bound = true
    await expect(chip.remake({ ...baseReq, attachmentIds: ['named' as DraftAttachmentId, 'ok' as DraftAttachmentId] }, 'n'))
      .resolves.toEqual({ kind: 'success' })

    const prompt = entries.find(entry => entry.name === 'tool.call.videoPrompt.actions')?.inject?.(sid) as { activate: () => void }
    prompt.activate()
    expect(setFocus).toHaveBeenCalledWith(sid, VIDEO_TOOL_ID, { hidesModelSeat: true, studioLayout: true })

    const node = entries.find(entry => entry.name === 'conversation.chat.node')?.inject?.(sid) as {
      activate: () => void
      cancel: (jobId: string) => Promise<void>
    }
    node.activate()
    await node.cancel('job-1')
    cancel.mockResolvedValueOnce({ ok: false } as never)
    await expect(node.cancel('job-2')).rejects.toThrow(zh.stopFailed)
    cancel.mockResolvedValueOnce({ ok: true, value: { ok: false } } as never)
    await expect(node.cancel('job-3')).rejects.toThrow(zh.stopFailed)
    registerModeDispose?.()
  })

  it.each([null, 'image-to-prompt'])('declines an earlier %s Send when video activates during reference encoding', async (capturedId) => {
    const h = harness()
    h.focus.set(capturedId)
    render(<VideoChip {...h.seats} />)
    const encoded = Promise.withResolvers<string>()
    const ordinary = vi.fn()
    const shell = new SessionInputShell({
      actx: {} as never,
      composerFocus: () => ({ id: h.focus.getSnapshot(), direct: h.focus.getSnapshot() === VIDEO_TOOL_ID }),
      promptToolFeature: () => h.focus.getSnapshot() === 'image-to-prompt' ? 'image_to_prompt' : undefined,
      inputTriggers: () => ({
        serializeReference: () => encoded.promise, track: vi.fn(),
        lexicon: { getSnapshot: () => new Map(), subscribe: () => () => {} },
      }) as never,
      commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
      defaultSink: async (text, attachmentIds, mode, signal, projection) => {
        const outcome = await h.submit({
          text, attachmentIds, mode, signal, draftText: projection?.draftText ?? text,
          references: projection?.references ?? [],
          ...(projection?.composerFocus === undefined ? {} : { composerFocus: projection.composerFocus }),
        })
        if (outcome !== null) return outcome
        ordinary(text, projection?.promptToolFeature)
        return { kind: 'success' }
      },
    })
    try {
      shell.setDraft('@ref')
      shell.insertReference({ source: 'reference', ref: 'reference-id', label: 'Reference', clipboardText: '@ref' },
        { start: 0, end: 4, draftRev: shell.snapshot.draftRev })
      shell.submit()
      act(() => { h.focus.set(VIDEO_TOOL_ID) })
      encoded.resolve('serialized reference')
      await vi.waitFor(() => { expect(ordinary).toHaveBeenCalledOnce() })
      expect(ordinary).toHaveBeenCalledWith('serialized reference', capturedId === null ? undefined : 'image_to_prompt')
      expect(h.send).not.toHaveBeenCalled()
      expect(h.remake).not.toHaveBeenCalled()
    } finally {
      shell.dispose()
    }
  })

  it('refuses its captured request after mode exit', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    act(() => { h.focus.set(null) })
    await expect(h.submit({ composerFocus: { id: VIDEO_TOOL_ID, direct: true } }))
      .resolves.toEqual({ kind: 'error', text: zh['submit.modeChanged'] })
    expect(h.send).not.toHaveBeenCalled()
    expect(h.remake).not.toHaveBeenCalled()
  })

  it('switches Creation Type between Video, Image, and Agent mode', () => {
    const h = harness()
    h.focus.set(null)
    const view = render(<VideoChip {...h.seats} />)
    const idle = screen.getByRole('button', { name: zh['composer.open'] })
    expect(idle.textContent).toContain('视频生成')
    expect(zh['composer.open']).toBe('打开生成视频模式')
    act(() => { h.focus.set(VIDEO_TOOL_ID) })
    const switcher = screen.getByRole('button', { name: zh['studio.modeSwitch'] })
    expect(switcher.textContent).toContain('视频生成')

    fireEvent.click(switcher)
    expect(screen.getByText('创作类型')).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: '图片生成' }))
    expect(h.focus.getSnapshot()).toBe('image2')

    act(() => { h.focus.set(VIDEO_TOOL_ID) })
    fireEvent.click(screen.getByRole('button', { name: zh['studio.modeSwitch'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Agent 模式' }))
    expect(h.focus.getSnapshot()).toBeNull()
    expect(screen.getByRole('button', { name: zh['composer.open'] })).toBeTruthy()
    view.unmount()
  })

  it('selects models, ratio/resolution spec, and duration while preserving draft on exit', async () => {
    const h = harness([
      { id: 'minimax-h3', label: 'MiniMax H3' },
      { id: 'seedance-2.5', label: '即梦 Seedance 2.5' },
    ])
    h.store.actions.setDuration(15)
    render(<VideoChip {...h.seats} />)

    fireEvent.click(screen.getByRole('button', { name: zh['composer.model'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['composer.model'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['composer.model'] }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.model'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: '即梦 Seedance 2.5' }))
    expect(h.store.getSnapshot().model).toBe('seedance-2.5')

    act(() => { h.store.actions.setModel('retired-model') })
    expect(screen.getByRole('button', { name: zh['composer.model'] }).textContent).toContain('MiniMax H3')
    act(() => { h.store.actions.setModel('seedance-2.5') })

    fireEvent.click(screen.getByRole('button', { name: zh['composer.spec'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['composer.spec'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['composer.spec'] }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.spec'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: '9:16 竖屏' }))
    expect(h.store.getSnapshot().aspectRatio).toBe('portrait')
    fireEvent.click(screen.getByRole('button', { name: zh['composer.spec'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: '480P' }))
    expect(h.store.getSnapshot().resolution).toBe('480p')

    fireEvent.click(screen.getByRole('button', { name: zh['composer.spec'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: '1080P' }))
    expect(h.store.getSnapshot().resolution).toBe('1080p')
    expect(screen.getByRole('button', { name: zh['composer.duration'] }).textContent).toContain('10s')

    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    fireEvent.keyDown(document, { key: 'Escape' })

    await h.submit()
    const [, args, images] = h.send.mock.calls[0]!
    expect(args).toMatchObject({
      model: 'seedance-2.5',
      aspectRatio: 'portrait',
      resolution: '1080p',
      duration: 10,
      prompt: '纸飞机掠过云层',
      referenceAudioUrls: [],
    })
    expect(images).toBe(true)

    const draft = vi.spyOn(h.seats.inputActions, 'setDraft')
    fireEvent.click(screen.getByRole('button', { name: zh['studio.modeSwitch'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Agent 模式' }))
    expect(draft).not.toHaveBeenCalled()
    expect(h.setPlaceholder).toHaveBeenLastCalledWith(null)
    expect(await h.submit()).toBeNull()
  })

  it('refuses blank prompts, non-image files, excessive references, and malformed audio', async () => {
    const h = harness([])
    render(<VideoChip {...h.seats} />)
    expect(await h.submit({ text: ' ' })).toMatchObject({ kind: 'error', text: zh['submit.promptRequired'] })
    h.imageCount.mockReturnValueOnce(0)
    expect(await h.submit({ attachmentIds: ['file' as ComposerSubmitRequest['attachmentIds'][number]] })).toMatchObject({ kind: 'error', text: zh['submit.imagesOnly'] })
    expect(await h.submit({ attachmentIds: Array.from({ length: 10 }, (_, i) => String(i) as ComposerSubmitRequest['attachmentIds'][number]) })).toMatchObject({ kind: 'error', text: zh['submit.imageLimit'] })
    act(() => { h.store.actions.setAudioUrls('not a link') })
    expect(await h.submit()).toMatchObject({ kind: 'error', text: zh['submit.audioInvalid'] })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('sends only the selected reference policy and removes its interceptor on unmount', async () => {
    const h = harness()
    const view = render(<VideoChip {...h.seats} />)
    act(() => { h.store.actions.setUseImages(false); h.store.actions.setAudioUrls('https://example.com/audio.mp3') })
    await h.submit()
    expect(h.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ referenceAudioUrls: ['https://example.com/audio.mp3'] }), false)
    view.unmount()
    expect(h.unregister).toHaveBeenCalledOnce()
  })

  it('locks output settings for hat-reference-v1 and restores normal submission afterwards', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    act(() => { h.store.actions.setTemplate('hat-reference-v1') })
    expect(h.store.getSnapshot().template).toBe('hat-reference-v1')
    expect(screen.getByText('自动 · 480P')).toBeTruthy()
    expect(screen.getByText('10s')).toBeTruthy()
    expect(h.setPlaceholder).toHaveBeenLastCalledWith(zh['composer.hatPlaceholder'])

    const request: ComposerSubmitRequest = {
      sessionId: sid, text: '', draftText: '', references: [],
      attachmentIds: ['image' as DraftAttachmentId, 'video' as DraftAttachmentId],
      mode: 'queue', signal: new AbortController().signal,
    }
    expect(await h.submit(request)).toEqual({ kind: 'success' })
    expect(h.remake).toHaveBeenCalledWith(request, '')
    expect(h.send).not.toHaveBeenCalled()

    act(() => { h.store.actions.setTemplate('standard') })
    expect(await h.submit({ text: '普通视频描述', draftText: '普通视频描述' })).toEqual({ kind: 'success' })
    expect(h.send).toHaveBeenCalledOnce()
  })

  it('validates audio next to the field and stages a reverse prompt without sending', () => {
    const h = harness()
    render(<VideoDock useStore={h.seats.useStore} actions={h.seats.actions} t={t} pickAttachments={vi.fn()} />)
    fireEvent.change(screen.getByRole('textbox', { name: zh['composer.audio'] }), { target: { value: 'file:///private.mp3' } })
    expect(screen.getByRole('alert').textContent).toBe(zh['submit.audioInvalid'])
    const activate = vi.fn()
    const setDraft = vi.fn()
    render(<VideoUsePrompt {...standard} inputActions={{ ...inputActions, setDraft }} prompt="一镜到底的商品展示" activate={activate} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: zh.handoff }))
    expect(setDraft).toHaveBeenCalledWith('一镜到底的商品展示')
    expect(activate).toHaveBeenCalledOnce()
    expect(h.send).not.toHaveBeenCalled()
  })

  it('rejects incomplete or unsupported recorded settings', () => {
    expect(videoDraftOf('{')).toBeNull()
    expect(videoDraftOf('null')).toBeNull()
    expect(videoDraftOf('{"prompt":"video","duration":15,"resolution":"1080p"}')).toBeNull()
    expect(videoDraftOf('{"prompt":"ok","aspectRatio":"portrait","resolution":"480p","duration":6}')).toEqual({
      prompt: 'ok', aspectRatio: 'portrait', resolution: '480p', duration: 6,
    })
    expect(videoDraftOf('{"prompt":"ok"}')).toEqual({
      prompt: 'ok', aspectRatio: 'landscape', resolution: '768p', duration: 5,
    })
    expect(videoDraftOf('{"prompt":"ok","aspectRatio":"square"}')).toBeNull()
    expect(videoDraftOf('{"prompt":"ok","resolution":"4k"}')).toBeNull()
    expect(audioReferences('https://example.com/a\n\nhttp://example.com/b')).toEqual(['https://example.com/a', 'http://example.com/b'])
    expect(audioReferences('ftp://files.example.com/a.mp3')).toBeNull()
    expect(audioReferences('https://a.example\nhttps://b.example\nhttps://c.example\nhttps://d.example')).toBeNull()
    expect(videoStyleSpecOf('unknown-style').id).toBe('standard')

    const parse = JSON.parse
    JSON.parse = () => { throw new RangeError('truncated') }
    try {
      expect(() => videoDraftOf('{"prompt":"x"}')).toThrow(RangeError)
    } finally {
      JSON.parse = parse
    }
    const OriginalURL = globalThis.URL
    vi.stubGlobal('URL', class {
      protocol = 'https:'
      constructor(value: string) {
        if (value === 'https://throw.example') throw new RangeError('impl')
        return new OriginalURL(value)
      }
    })
    try {
      expect(() => audioReferences('https://throw.example')).toThrow(RangeError)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps reference settings behind Reference content and checks the duration field before send', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} useInput={bindSnapshotSelector(createSnapshotStore({ ...input, attachmentIds: ['a1' as DraftAttachmentId] }))} />)
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.references'] }))
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(true)
    expect(screen.getByText(zh['reference.imagesHint'])).toBeTruthy()
    expect(screen.getByText(zh['composer.audioHint'])).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('checkbox'), { key: 'Escape' })
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    const field = () => screen.getByRole('textbox', { name: zh['duration.field'] })
    expect(screen.getByRole('tooltip')).toBeTruthy()
    fireEvent.change(field(), { target: { value: '7' } })
    expect(h.store.getSnapshot().duration).toBe(7)
    fireEvent.change(field(), { target: { value: '' } })
    expect(field().getAttribute('aria-invalid')).toBe('true')
    expect(h.store.getSnapshot().duration).toBe(7)
    expect(await h.submit()).toMatchObject({ kind: 'error', text: zh['duration.invalid'] })
    fireEvent.change(field(), { target: { value: '1.5' } })
    expect(h.store.getSnapshot().duration).toBe(7)
    fireEvent.change(field(), { target: { value: '0' } })
    expect(field().getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(field(), { target: { value: '16' } })
    expect(field()).toHaveProperty('value', '15')
    expect(h.store.getSnapshot().duration).toBe(15)
    expect((await h.submit()) && h.send.mock.calls.at(-1)?.[1]).toMatchObject({ duration: 15 })
    fireEvent.click(screen.getByRole('menuitemradio', { name: '15 秒' }))
    expect(h.store.getSnapshot().duration).toBe(15)
    act(() => { h.store.actions.setResolution('1080p') })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    expect(screen.queryByRole('menuitemradio', { name: '15 秒' })).toBeNull()
    fireEvent.change(field(), { target: { value: '12' } })
    expect(field().getAttribute('aria-invalid')).toBe('true')
    expect(h.store.getSnapshot().duration).toBe(10)
    expect(await h.submit()).toMatchObject({ kind: 'error', text: zh['duration.hdLimit'] })
    fireEvent.change(field(), { target: { value: '16' } })
    expect(field()).toHaveProperty('value', '15')
    expect(await h.submit()).toMatchObject({ kind: 'error', text: zh['duration.hdLimit'] })
  })

  it('normalizes a duration above 15 and keeps 1080p above 10 invalid', () => {
    expect(resolveComposerDuration('', '768p')).toMatchObject({ ok: false, reason: 'invalid' })
    expect(resolveComposerDuration('abc', '768p')).toMatchObject({ ok: false, reason: 'invalid' })
    expect(resolveComposerDuration('0', '768p')).toMatchObject({ ok: false, reason: 'invalid' })
    expect(resolveComposerDuration('1.5', '768p')).toMatchObject({ ok: false, reason: 'invalid' })
    expect(resolveComposerDuration('16', '768p')).toEqual({ ok: true, duration: 15, text: '15' })
    expect(resolveComposerDuration('12', '1080p')).toMatchObject({ ok: false, reason: 'hd', text: '12' })
    expect(resolveComposerDuration('16', '1080p')).toMatchObject({ ok: false, reason: 'hd', text: '15' })
    expect(resolveComposerDuration('10', '1080p')).toEqual({ ok: true, duration: 10, text: '10' })
  })

  it('opens the shared attachment picker and enables selected image references', () => {
    const h = harness()
    h.store.actions.setUseImages(false)
    const pickAttachments = vi.fn((onPicked?: (picked: { ids: readonly DraftAttachmentId[]; remove: () => void }) => void) => {
      onPicked?.({ ids: [], remove: () => undefined })
    })
    render(<VideoChip {...h.seats} pickAttachments={pickAttachments}
      useToolRoster={bindSnapshotSelector(createSnapshotStore([{ id: VIDEO_TOOL_ID, label: zh['chip.label'] }]))} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.references'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['composer.references'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['composer.references'] }))
    expect(screen.getByText(zh['reference.imagesHint'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['reference.addImages'] }))
    expect(pickAttachments).toHaveBeenCalledWith(expect.any(Function))
    expect(h.store.getSnapshot().useImages).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('previews legacy VideoTemplates shot sequences and warns before replacing a populated draft', () => {
    const h = harness()
    const setDraft = vi.fn()
    const close = vi.fn()
    const { rerender } = render(
      <VideoTemplates useStore={h.seats.useStore} actions={h.seats.actions} t={t} hasDraft={false} setDraft={setDraft} close={close} />,
    )
    fireEvent.click(screen.getByRole('menuitemradio', { name: zh['template.lifestyle'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['template.use'] }))
    expect(setDraft).toHaveBeenCalledWith(zh['template.lifestyle.prompt'])
    expect(h.store.getSnapshot().template).toBe('lifestyle')

    rerender(
      <VideoTemplates useStore={h.seats.useStore} actions={h.seats.actions} t={t} hasDraft setDraft={setDraft} close={close} />,
    )
    expect(screen.getByText(zh['template.replaceHint'])).toBeTruthy()
  })
})

describe('VideoWorkbench & StylePickerModal', () => {
  it('switches across talking, showcase, creative, and hat-remake styles with contextual asset slots', () => {
    const store = createVideoStore().create()
    const draftStore = createSnapshotStore(input)
    const setDraft = vi.fn((text: string) => {
      draftStore.set({ ...draftStore.getSnapshot(), draft: text })
    })
    const onAddFiles = vi.fn()
    const onRemoveAttachment = vi.fn()

    const img0: ComposerImageAttachment = {
      kind: 'image',
      id: 'v-img-0' as DraftAttachmentId,
      file: new File(['0'], 'lipstick.png', { type: 'image/png' }),
      previewUrl: 'blob:v0',
    }
    const img1: ComposerImageAttachment = {
      kind: 'image',
      id: 'v-img-1' as DraftAttachmentId,
      file: new File(['1'], 'creator.png', { type: 'image/png' }),
      previewUrl: 'blob:v1',
    }
    const vid0: ComposerFileAttachment = {
      kind: 'file',
      id: 'v-vid-0' as DraftAttachmentId,
      file: new File(['mp4'], 'source.mp4', { type: 'video/mp4' }),
    }

    const buildProps = (attachments: VideoWorkbenchProps['attachments']): VideoWorkbenchProps => ({
      ...standard,
      useInput: bindSnapshotSelector(draftStore),
      inputActions: { ...inputActions, setDraft },
      attachments,
      canAcceptDrop: true,
      canSubmit: true,
      locked: false,
      uploads: {},
      onAddFiles,
      onRemoveAttachment,
      onRetryFile: vi.fn(),
      uploadFailureText: reason => reason,
      pickAttachments: vi.fn(),
      useStore: bindSnapshotSelector(store),
      actions: store.actions,
      t,
    })

    const { rerender, container } = render(<VideoWorkbench {...buildProps([])} />)
    expect(VIDEO_STYLE_SPECS.length).toBeGreaterThanOrEqual(12)
    expect(screen.getByRole('button', { name: '更换风格：通用自由创作' })).toBeTruthy()

    const fileA = new File(['a'], 'a.png', { type: 'image/png' })
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [fileA] },
    })
    expect(onAddFiles).toHaveBeenLastCalledWith([fileA])

    rerender(<VideoWorkbench {...buildProps([img0, img1])} />)
    const extraInputs = container.querySelectorAll('input[type="file"]')
    fireEvent.change(extraInputs[0] as HTMLInputElement, { target: { files: [fileA] } })
    fireEvent.change(extraInputs[1] as HTMLInputElement, { target: { files: [fileA] } })
    for (const btn of screen.getAllByRole('button', { name: '移除' })) fireEvent.click(btn)

    fireEvent.click(screen.getByRole('button', { name: '更换风格' }))
    const modal = screen.getByRole('dialog', { name: '选择风格' })
    fireEvent.click(within(modal).getByRole('tab', { name: '动态广告' }))
    fireEvent.click(within(modal).getByText('图片一键转动态'))
    expect(store.getSnapshot().template).toBe('image-to-motion')

    fireEvent.click(screen.getByRole('button', { name: '更换风格' }))
    const modalStd = screen.getByRole('dialog', { name: '选择风格' })
    fireEvent.click(within(modalStd).getByRole('tab', { name: '全部' }))
    fireEvent.click(within(modalStd).getByText('通用自由创作'))
    expect(store.getSnapshot().template).toBe('standard')
    expect(draftStore.getSnapshot().draft).toBe('')

    fireEvent.click(screen.getByRole('button', { name: '更换风格' }))
    const modalTalk = screen.getByRole('dialog', { name: '选择风格' })
    fireEvent.click(within(modalTalk).getByRole('tab', { name: '种草口播' }))
    fireEvent.click(within(modalTalk).getByText('口播推荐种草视频'))
    expect(store.getSnapshot().template).toBe('talking-review')
    expect(store.getSnapshot().duration).toBe(15)
    expect(setDraft).toHaveBeenLastCalledWith(zh['style.talking-review.prompt'])

    rerender(<VideoWorkbench {...buildProps([])} />)
    expect(screen.getByRole('button', { name: '商品' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '角色' })).toBeTruthy()
    for (const slotInput of container.querySelectorAll('input[type="file"]')) {
      fireEvent.change(slotInput as HTMLInputElement, { target: { files: [fileA] } })
    }

    rerender(<VideoWorkbench {...buildProps([img0, img1])} />)
    for (const slotInput of container.querySelectorAll('input[type="file"]')) {
      fireEvent.change(slotInput as HTMLInputElement, { target: { files: [fileA] } })
    }
    for (const btn of screen.getAllByRole('button', { name: '移除' })) fireEvent.click(btn)

    act(() => { store.actions.setResolution('1080p') })
    fireEvent.click(screen.getByRole('button', { name: '更换风格' }))
    const modal2 = screen.getByRole('dialog', { name: '选择风格' })
    fireEvent.click(within(modal2).getByRole('tab', { name: '商品展示' }))
    fireEvent.click(within(modal2).getByText('产品细节展示视频'))
    expect(store.getSnapshot().template).toBe('product')
    expect(setDraft).toHaveBeenLastCalledWith(zh['template.product.prompt'])

    act(() => { draftStore.set({ ...draftStore.getSnapshot(), draft: '用户自定义营销脚本' }) })
    fireEvent.click(screen.getByRole('button', { name: '更换风格' }))
    const modal3 = screen.getByRole('dialog', { name: '选择风格' })
    fireEvent.click(within(modal3).getByRole('tab', { name: '种草口播' }))
    fireEvent.click(within(modal3).getByText('帽子视频仿拍'))
    expect(store.getSnapshot().template).toBe('hat-reference-v1')
    expect(draftStore.getSnapshot().draft).toBe('用户自定义营销脚本')

    rerender(<VideoWorkbench {...buildProps([])} />)
    expect(screen.getByRole('button', { name: '参考视频' })).toBeTruthy()
    for (const slotInput of container.querySelectorAll('input[type="file"]')) {
      fireEvent.change(slotInput as HTMLInputElement, { target: { files: [fileA] } })
    }

    rerender(<VideoWorkbench {...buildProps([img0, vid0])} />)
    for (const slotInput of container.querySelectorAll('input[type="file"]')) {
      fireEvent.change(slotInput as HTMLInputElement, { target: { files: [fileA] } })
    }
    for (const btn of screen.getAllByRole('button', { name: '移除' })) fireEvent.click(btn)
  })
})
