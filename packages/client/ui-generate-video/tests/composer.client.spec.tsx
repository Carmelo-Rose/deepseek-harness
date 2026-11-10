// @vitest-environment jsdom
/** Video input validation, mode ownership, and reusable prompt handoff. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, DraftAttachmentId, InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { VideoChip, type VideoChipProps } from '../src/client/VideoChip.tsx'
import { VideoDock } from '../src/client/VideoDock.tsx'
import { VideoUsePrompt } from '../src/client/VideoUsePrompt.tsx'
import { VIDEO_TOOL_ID, audioReferences, createVideoStore, videoDraftOf } from '../src/client/settings.ts'
import { zh } from '../src/client/locales.ts'
import { apply } from '../src/client/index.ts'
import type { VideoChipInjected } from '../src/client/VideoChip.tsx'
import { SessionInputShell } from '../../ui-conversation/src/client/input/facade.ts'
import type { DirectVideoRequest } from '@deepseek-ai/dsh-tool-generate-video/types'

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

function harness() {
  const store = createVideoStore().create()
  const focus = createSnapshotStore<string | null>(VIDEO_TOOL_ID)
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
    useToolRoster: bindSnapshotSelector(createSnapshotStore([{ id: VIDEO_TOOL_ID, label: zh['chip.label'] }])),
    registerActivation: (callback) => { activate = callback; return () => { activate = undefined } },
    setFocus: (next) => { focus.set(next) }, setPlaceholder, imageCount, send, remake, t,
    registerSubmitInterceptor: (fn) => { interceptor = fn; return unregister },
  }
  return {
    store, focus, seats, send, remake, imageCount, setPlaceholder, unregister,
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
    await waitFor(() => { expect(screen.getByRole('button', { name: '退出生成视频模式' })).toBeTruthy() })
  })

  it('checks the current focus before invoking a captured video handler, even before React updates', async () => {
    const focus = createSnapshotStore<string | null>(VIDEO_TOOL_ID)
    let registered: ComposerSubmitInterceptor | undefined
    const entries: Array<{ inject?: (sessionId: SessionId) => unknown }> = []
    apply({
      effect: (start: () => unknown) => { start() },
      locale: { register: () => () => {}, bind: () => t },
      slots: {
        inject: (_name: string, callback: () => unknown) => callback(),
        register: (entry: typeof entries[number]) => { entries.push(entry); return () => {} },
      },
      uiConversation: { events: { register: () => () => {} } },
      conversation: {
        composerToolChip: () => ({ hooks: { toolFocus: focus, toolRoster: createSnapshotStore([]) } }),
        toolFocus: { storeFor: () => focus },
        registerSubmitInterceptor: (_sessionId: SessionId, interceptor: ComposerSubmitInterceptor) => {
          registered = interceptor
          return () => {}
        },
      },
    } as never)
    const injected = entries[0]?.inject?.(sid) as VideoChipInjected
    const staleHandler = vi.fn(async () => ({ kind: 'success' as const }))
    injected.registerSubmitInterceptor(staleHandler)
    focus.set(null)
    await expect(registered?.({
      sessionId: sid, text: 'original', draftText: 'original', references: [], attachmentIds: [],
      mode: 'queue', signal: new AbortController().signal, composerFocus: { id: VIDEO_TOOL_ID, direct: true },
    })).resolves.toEqual({ kind: 'error', text: zh['submit.modeChanged'] })
    expect(staleHandler).not.toHaveBeenCalled()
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

  it('names the chip 视频生成 while the accessible names keep 生成视频', () => {
    const h = harness()
    h.focus.set(null)
    const view = render(<VideoChip {...h.seats} />)
    const idle = screen.getByRole('button', { name: zh['composer.open'] })
    expect(idle.textContent).toContain('视频生成')
    expect(zh['composer.open']).toBe('打开生成视频模式')
    act(() => { h.focus.set(VIDEO_TOOL_ID) })
    const focused = screen.getByRole('button', { name: zh.title })
    expect(focused.textContent).toBe('视频生成')
    expect(zh.title).toBe('生成视频')
    view.unmount()
  })

  // Sibling media chips dropped ModeChip.Back; video kept a leftover per-chip
  // roster switch that could not activate Image2's focusImage2. Exit restores
  // the idle tool row so the user picks 图片生成 from that shared list.
  it('has no per-chip tool switcher and releases focus so the idle tool row can open Image2', () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    expect(screen.queryByRole('button', { name: '切换工具' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '图片生成' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.close'] }))
    expect(h.focus.getSnapshot()).toBeNull()
    expect(screen.getByRole('button', { name: zh['composer.open'] })).toBeTruthy()
  })

  it('constrains duration after selecting 1080p and preserves draft when leaving the mode', async () => {
    const h = harness()
    h.store.actions.setDuration(15)
    render(<VideoChip {...h.seats} />)
    act(() => { h.store.actions.setResolution('1080p') })
    expect(screen.getByRole('button', { name: zh['composer.duration'] }).textContent).toContain('10 秒')
    await h.submit()
    const [, args, images] = h.send.mock.calls[0]!
    expect(args).toMatchObject({ resolution: '1080p', duration: 10, prompt: '纸飞机掠过云层', referenceAudioUrls: [] })
    expect(images).toBe(true)
    const draft = vi.spyOn(h.seats.inputActions, 'setDraft')
    fireEvent.click(screen.getByRole('button', { name: zh['composer.close'] }))
    expect(draft).not.toHaveBeenCalled()
    expect(h.setPlaceholder).toHaveBeenLastCalledWith(null)
    expect(await h.submit()).toBeNull()
  })

  it('refuses blank prompts, non-image files, excessive references, and malformed audio', async () => {
    const h = harness()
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

  it('selects the fixed hat preview template and accepts an empty optional note', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.template'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: zh['template.hat'] }))
    expect(h.store.getSnapshot().template).toBe('hat-reference-v1')
    expect(screen.getByText(zh['composer.auto'])).toBeTruthy()
    expect(screen.getByText('480p')).toBeTruthy()
    expect(screen.getByText(t('composer.seconds', { n: 10 }))).toBeTruthy()
    expect(h.setPlaceholder).toHaveBeenLastCalledWith(zh['composer.hatPlaceholder'])

    const request: ComposerSubmitRequest = {
      sessionId: sid, text: '', draftText: '', references: [],
      attachmentIds: ['image' as DraftAttachmentId, 'video' as DraftAttachmentId],
      mode: 'queue', signal: new AbortController().signal,
    }
    expect(await h.submit(request)).toEqual({ kind: 'success' })
    expect(h.remake).toHaveBeenCalledWith(request, '')
    expect(h.send).not.toHaveBeenCalled()
  })

  it('restores ordinary video submission behavior after leaving the hat template', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.template'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: zh['template.hat'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['composer.template'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: zh['template.standard'] }))

    expect(h.store.getSnapshot().template).toBe('standard')
    expect(await h.submit({ text: '普通视频描述', draftText: '普通视频描述' })).toEqual({ kind: 'success' })
    expect(h.send).toHaveBeenCalledOnce()
    expect(h.remake).not.toHaveBeenCalled()
  })

  it('validates audio next to the field and stages a reverse prompt without sending', () => {
    const h = harness()
    render(<VideoDock useStore={h.seats.useStore} actions={h.seats.actions} t={t} pickAttachments={vi.fn()} />)
    fireEvent.change(screen.getByRole('textbox', { name: zh['composer.audio'] }), { target: { value: 'file:///private.mp3' } })
    expect(screen.getByRole('alert').textContent).toBe(zh['submit.audioInvalid'])
    const activate = vi.fn()
    const setDraft = vi.fn()
    render(<VideoUsePrompt {...standard} inputActions={{ ...inputActions, setDraft }} actions={h.seats.actions} prompt="一镜到底的商品展示" activate={activate} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: zh.handoff }))
    expect(setDraft).toHaveBeenCalledWith('一镜到底的商品展示')
    expect(activate).toHaveBeenCalledOnce()
    expect(h.send).not.toHaveBeenCalled()
  })

  it('prefills the composer from a segment but never a whole-video duration', () => {
    const h = harness()
    const activate = vi.fn()
    const setDraft = vi.fn()
    const inputs = { ...inputActions, setDraft }

    // A whole-video prompt reports an orientation and deliberately no duration:
    // no single generation covers a whole video, so a number would claim one.
    const whole = render(<VideoUsePrompt {...standard} inputActions={inputs} actions={h.seats.actions}
      prompt="整片提示词" aspectRatio="portrait" activate={activate} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: zh.handoff }))
    expect(h.store.getSnapshot()).toMatchObject({ aspectRatio: 'portrait', duration: 5 })
    whole.unmount()

    // A generation-sized segment carries both, and restoring drops the earlier
    // draft's resolution rather than pairing 12 seconds with a 10-second cap.
    h.seats.actions.setResolution('1080p')
    expect(h.store.getSnapshot().resolution).toBe('1080p')
    render(<VideoUsePrompt {...standard} inputActions={inputs} actions={h.seats.actions}
      prompt="第一组提示词" aspectRatio="landscape" durationSeconds={12} activate={activate} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: zh.handoff }))
    expect(h.store.getSnapshot())
      .toMatchObject({ aspectRatio: 'landscape', resolution: '768p', duration: 12, template: 'standard' })
    expect(setDraft).toHaveBeenLastCalledWith('第一组提示词')
    expect(activate).toHaveBeenCalledTimes(2)
    expect(h.send).not.toHaveBeenCalled()
  })

  it('rejects incomplete or unsupported recorded settings', () => {
    expect(videoDraftOf('{')).toBeNull()
    expect(videoDraftOf('null')).toBeNull()
    expect(videoDraftOf('{"prompt":"video","duration":15,"resolution":"1080p"}')).toBeNull()
    expect(audioReferences('https://example.com/a\n\nhttp://example.com/b')).toEqual(['https://example.com/a', 'http://example.com/b'])
  })

  it('keeps reference settings behind the chip and selects custom or preset durations', () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.references'] }))
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(true)
    fireEvent.keyDown(screen.getByRole('checkbox'), { key: 'Escape' })
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '7' } })
    expect(h.store.getSnapshot().duration).toBe(7)
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '16' } })
    expect(screen.getByRole('spinbutton').getAttribute('aria-invalid')).toBe('true')
    expect(h.store.getSnapshot().duration).toBe(7)
    fireEvent.click(screen.getByRole('menuitemradio', { name: '15 秒' }))
    expect(h.store.getSnapshot().duration).toBe(15)
    act(() => { h.store.actions.setResolution('1080p') })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    expect(screen.getByRole('spinbutton').getAttribute('max')).toBe('10')
    expect(screen.queryByRole('menuitemradio', { name: '15 秒' })).toBeNull()
  })

  it('previews templates without changing a draft and applies one only on explicit use', () => {
    const h = harness()
    const setDraft = vi.fn()
    render(<VideoChip {...h.seats} inputActions={{ ...h.seats.inputActions, setDraft }} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.templates'] }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: zh['template.lifestyle'] }))
    expect(setDraft).not.toHaveBeenCalled()
    expect(h.store.getSnapshot().template).toBe('standard')
    fireEvent.click(screen.getByRole('button', { name: zh['template.use'] }))
    expect(setDraft).toHaveBeenCalledWith(zh['template.lifestyle.prompt'])
    expect(h.store.getSnapshot().template).toBe('lifestyle')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(h.send).not.toHaveBeenCalled()
  })

  it('warns before replacing a populated draft and keeps output settings', () => {
    const h = harness()
    const setDraft = vi.fn()
    render(<VideoChip {...h.seats} useInput={bindSnapshotSelector(createSnapshotStore({ ...input, draft: '已有描述' }))}
      inputActions={{ ...h.seats.inputActions, setDraft }} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.templates'] }))
    expect(screen.getByText(zh['template.replaceHint'])).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('menuitemradio', { name: zh['template.product'] }), { key: 'Escape' })
    expect(setDraft).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.templates'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['template.replace'] }))
    expect(setDraft).toHaveBeenCalledWith(zh['template.product.prompt'])
    expect(h.store.getSnapshot()).toMatchObject({ aspectRatio: 'landscape', resolution: '768p', duration: 5 })
  })

  it('opens the shared attachment picker and enables selected image references', () => {
    const h = harness()
    h.store.actions.setUseImages(false)
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.references'] }))
    expect(screen.getByText(zh['reference.imagesHint'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['reference.addImages'] }))
    expect(h.seats.pickAttachments).toHaveBeenCalledWith(expect.any(Function))
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
