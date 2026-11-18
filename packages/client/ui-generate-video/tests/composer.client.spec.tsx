// @vitest-environment jsdom
/** Video Studio composer controls, visual style workbench, validation, and prompt handoff. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  ComposerFileAttachment, ComposerSubmitInterceptor, ComposerSubmitRequest,
  DraftAttachmentId, InputActions, InputState,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { VideoChip, type VideoChipInjected, type VideoChipProps } from '../src/client/VideoChip.tsx'
import { VideoDock } from '../src/client/VideoDock.tsx'
import { VideoTemplates } from '../src/client/VideoTemplates.tsx'
import { VideoUsePrompt } from '../src/client/VideoUsePrompt.tsx'
import { VideoWorkbench, type VideoWorkbenchProps } from '../src/client/VideoWorkbench.tsx'
import { VIDEO_TOOL_ID, audioReferences, createVideoStore, videoDraftOf } from '../src/client/settings.ts'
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
    await waitFor(() => { expect(screen.getByRole('button', { name: zh['composer.close'] })).toBeTruthy() })
    expect(screen.getByText(zh['composer.beta'])).toBeTruthy()
  })

  it('checks the current focus before invoking a captured video handler and does not load remote models', async () => {
    const focus = createSnapshotStore<string | null>(VIDEO_TOOL_ID)
    let registered: ComposerSubmitInterceptor | undefined
    const entries: Array<{ name: string; inject?: (sessionId: SessionId) => unknown }> = []
    const models = vi.fn(async () => ({
      ok: true,
      value: [{ id: 'seedance-2.5', label: '即梦 Seedance 2.5' }],
    }))
    apply({
      effect: (start: () => unknown) => { start() },
      locale: { register: () => () => {}, bind: () => t },
      slots: {
        inject: (_name: string, callback: () => unknown) => callback(),
        register: (entry: typeof entries[number]) => { entries.push(entry); return () => {} },
      },
      uiConversation: { events: { register: () => () => {} } },
      remote: { videoGeneration: { models } },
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
    expect(models).not.toHaveBeenCalled()
    expect(injected.hooks.videoModels.getSnapshot()).toEqual([])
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

  it('does not request a remote model catalog when the video entry subscribes', () => {
    const modelsFn = vi.fn(async () => ({ ok: true, value: [{ id: 'seedance-2.5', label: '即梦' }] }))
    const entries: Array<{ inject?: (sessionId: SessionId) => unknown }> = []
    apply({
      effect: (start: () => unknown) => { start() },
      locale: { register: () => () => {}, bind: () => t },
      slots: {
        inject: (_name: string, callback: () => unknown) => callback(),
        register: (entry: { inject?: (sessionId: SessionId) => unknown }) => {
          entries.push(entry)
          return () => {}
        },
      },
      uiConversation: { events: { register: () => () => {} } },
      remote: { videoGeneration: { models: modelsFn } },
      conversation: {
        composerToolChip: () => ({ hooks: { toolFocus: createSnapshotStore<string | null>(null), toolRoster: createSnapshotStore([]) } }),
        toolFocus: { storeFor: () => createSnapshotStore<string | null>(null), set: vi.fn() },
        registerSubmitInterceptor: () => () => {},
      },
    } as never)
    const listed = (entries[0]?.inject?.(sid) as VideoChipInjected).hooks.videoModels
    const unsub = listed.subscribe(() => {})
    expect(modelsFn).not.toHaveBeenCalled()
    expect(listed.getSnapshot()).toEqual([])
    unsub()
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
    const preview = { kind: 'error' as const, text: zh['preview.cannotGenerate'] }
    await expect(wrapped({ ...baseReq, composerFocus: { id: VIDEO_TOOL_ID, direct: true } })).resolves.toEqual(preview)
    await expect(chip.send(baseReq, sendArgs, true)).resolves.toEqual(preview)
    await expect(chip.remake(baseReq, 'note')).resolves.toEqual(preview)
    expect(generate).not.toHaveBeenCalled()
    expect(remakeRemote).not.toHaveBeenCalled()
    expect(engage).not.toHaveBeenCalled()
    expect(serializeDraftAttachments).not.toHaveBeenCalled()
    expect(releaseDraftAttachment).not.toHaveBeenCalled()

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

  it('keeps the video entry on video and leaves through the close control', () => {
    const h = harness()
    h.focus.set(null)
    render(<VideoChip {...h.seats} />)
    const idle = screen.getByRole('button', { name: zh['composer.open'] })
    expect(idle.textContent).toContain('视频生成')
    expect(idle.textContent).toContain(zh['composer.beta'])
    act(() => { h.focus.set(VIDEO_TOOL_ID) })
    expect(screen.getByText(zh['chip.label'])).toBeTruthy()
    expect(screen.getByText(zh['composer.beta'])).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: zh['studio.mode.image'] })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: zh['studio.mode.agent'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.close'] }))
    expect(h.focus.getSnapshot()).toBeNull()
    expect(screen.getByRole('button', { name: zh['composer.open'] })).toBeTruthy()
  })

  it('records the chosen demo parameters and does not call generation', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    expect(screen.getByRole('button', { name: zh['composer.model'] }).textContent).toContain(zh['composer.model'])

    fireEvent.click(screen.getByRole('button', { name: zh['composer.model'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: `${zh['composer.model.grsaiH3']} · ${zh['composer.model.planned']}` }))
    expect(h.store.getSnapshot().modelPick).toBe('grsai-h3')

    fireEvent.click(screen.getByRole('button', { name: zh['composer.spec'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: '竖屏 9:16' }))
    expect(h.store.getSnapshot().aspectPick).toBe('portrait')
    fireEvent.click(screen.getByRole('button', { name: zh['composer.spec'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: '1080P' }))
    expect(h.store.getSnapshot().resolutionPick).toBe('1080p')
    expect(h.store.getSnapshot().durationPick).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    fireEvent.click(screen.getByRole('button', { name: '10 秒' }))
    expect(h.store.getSnapshot().durationPick).toBe(10)

    expect(await h.submit()).toMatchObject({ kind: 'error', text: zh['preview.cannotGenerate'] })
    expect(h.send).not.toHaveBeenCalled()
    expect(h.remake).not.toHaveBeenCalled()
    expect(h.store.getSnapshot().demoResult).toMatchObject({
      aspect: '竖屏 9:16',
      resolution: '1080P',
      duration: '10 秒',
      model: `${zh['composer.model.grsaiH3']} · ${zh['composer.model.planned']}`,
      prompt: '纸飞机掠过云层',
      material: zh['demo.noMaterial'],
    })
    expect(screen.getByText(zh['demo.notReal'])).toBeTruthy()
    expect(screen.getByText(zh['demo.kicker'])).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: zh['composer.close'] }))
    expect(h.setPlaceholder).toHaveBeenLastCalledWith(null)
    expect(screen.queryByText(zh['demo.notReal'])).toBeNull()
    expect(await h.submit()).toBeNull()
  })

  it('records a demo for an empty prompt without calling generation', async () => {
    const h = harness([])
    render(<VideoChip {...h.seats} />)
    expect(await h.submit({ text: ' ' })).toMatchObject({ kind: 'error', text: zh['preview.cannotGenerate'] })
    expect(h.store.getSnapshot().demoResult?.prompt).toBe(zh['demo.noPrompt'])
    expect(h.send).not.toHaveBeenCalled()
    expect(h.remake).not.toHaveBeenCalled()
  })

  it('removes its interceptor on unmount and does not call generation', async () => {
    const h = harness()
    const view = render(<VideoChip {...h.seats} />)
    await h.submit()
    expect(h.send).not.toHaveBeenCalled()
    view.unmount()
    expect(h.unregister).toHaveBeenCalledOnce()
  })

  it('treats hat remake as a style choice and still returns demo feedback', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    act(() => { h.store.actions.setTemplate('hat-reference-v1') })
    expect(screen.queryByText('10s')).toBeNull()
    expect(screen.getByRole('button', { name: zh['composer.duration'] }).textContent).toContain(zh['composer.duration'])
    expect(await h.submit({ text: '' })).toMatchObject({ kind: 'error', text: zh['preview.cannotGenerate'] })
    expect(h.remake).not.toHaveBeenCalled()
    expect(h.send).not.toHaveBeenCalled()
    expect(h.store.getSnapshot().demoResult?.styleTitle).toBe(zh['template.hat'])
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

  it('offers named duration presets without a custom range', () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    expect(screen.queryByRole('button', { name: zh['composer.references'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    fireEvent.click(screen.getByRole('button', { name: '15 秒' }))
    expect(h.store.getSnapshot().durationPick).toBe(15)
    act(() => { h.store.actions.setResolutionPick('1080p') })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    expect(screen.getByRole('button', { name: '15 秒' })).toBeTruthy()
    expect(screen.queryByRole('spinbutton')).toBeNull()
  })

  it('does not open the shared attachment picker from the video entry', () => {
    const h = harness()
    const pickAttachments = vi.fn()
    render(<VideoChip {...h.seats} pickAttachments={pickAttachments} />)
    expect(screen.queryByRole('button', { name: zh['composer.references'] })).toBeNull()
    expect(pickAttachments).not.toHaveBeenCalled()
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
  it('selects styles and local placeholders without uploading files or writing the chat draft', () => {
    const store = createVideoStore().create()
    const draftStore = createSnapshotStore(input)
    const setDraft = vi.fn()
    const onAddFiles = vi.fn()
    const props: VideoWorkbenchProps = {
      ...standard,
      useInput: bindSnapshotSelector(draftStore),
      inputActions: { ...inputActions, setDraft },
      attachments: [],
      canAcceptDrop: true,
      canSubmit: true,
      locked: false,
      uploads: {},
      onAddFiles,
      onRemoveAttachment: vi.fn(),
      onRetryFile: vi.fn(),
      uploadFailureText: reason => reason,
      pickAttachments: vi.fn(),
      useStore: bindSnapshotSelector(store),
      actions: store.actions,
      t,
    }

    const { container } = render(<VideoWorkbench {...props} />)
    expect(VIDEO_STYLE_SPECS.length).toBeGreaterThanOrEqual(12)
    expect(container.querySelector('input[type="file"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['material.product'] }))
    expect(store.getSnapshot().materials).toEqual(['product'])
    expect(onAddFiles).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '更换风格' }))
    const modal = screen.getByRole('dialog', { name: '选择风格' })
    expect(within(modal).getByText(zh['preview.cannotGenerate'])).toBeTruthy()
    fireEvent.click(within(modal).getByRole('tab', { name: '种草口播' }))
    fireEvent.click(within(modal).getByText('口播推荐种草视频'))
    expect(store.getSnapshot().template).toBe('talking-review')
    expect(store.getSnapshot().duration).toBe(5)
    expect(setDraft).not.toHaveBeenCalled()
    expect(draftStore.getSnapshot().draft).toBe('')

    fireEvent.click(screen.getByRole('button', { name: '更换风格' }))
    const hatModal = screen.getByRole('dialog', { name: '选择风格' })
    fireEvent.click(within(hatModal).getByRole('tab', { name: '种草口播' }))
    fireEvent.click(within(hatModal).getByText('帽子视频仿拍'))
    expect(store.getSnapshot().template).toBe('hat-reference-v1')
    expect(screen.getByRole('button', { name: zh['material.product'] })).toBeTruthy()
    expect(screen.getByRole('button', { name: zh['material.sourceVideo'] })).toBeTruthy()
    expect(container.querySelector('input[type="file"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['material.sourceVideo'] }))
    expect(store.getSnapshot().materials).toEqual(['product', 'source-video'])
  })
})
