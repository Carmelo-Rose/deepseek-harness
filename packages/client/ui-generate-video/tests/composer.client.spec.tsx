// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { responsiveHooks, themeHooks, allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, DraftAttachmentId, InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { OwnerOf, StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply } from '../src/client/index.ts'
import { VideoChip, type VideoChipProps } from '../src/client/VideoChip.tsx'
import { VideoUsePrompt } from '../src/client/VideoUsePrompt.tsx'
import { VIDEO_TOOL_ID, audioReferences, createVideoStore, videoDraftOf } from '../src/client/settings.ts'
import { GENERATE_VIDEO_REFERENCE_SOURCE } from '../src/client/video-reference-source.ts'
import { en, zh } from '../src/client/locales.ts'
import { configuredVideoModels, videoModel } from '../../../media/tool-generate-video/src/models.ts'
import type { VideoModelCatalog } from '@deepseek-ai/dsh-tool-generate-video/types'

afterEach(cleanup)
const t = makeTranslate(zh)
const sid = SessionId('video-composer-test')
const unused = (): never => { throw new Error('unused framework seat') }
const input: InputState = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
const setDraft = vi.fn()
const inputActions: InputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertText: () => false, insertQuote: () => false,
  setDraft, persistDraft: vi.fn(), addAttachments: () => true,
  removeAttachment: vi.fn(), pruneAttachments: vi.fn(), submit: vi.fn(),
}
const catalog: VideoModelCatalog = {
  models: configuredVideoModels({ model: 'minimax-h3', enabledModels: ['minimax-h3', 'wan-3.0'] }),
  defaultModel: videoModel('minimax-h3').id, configured: true,
}
const standard: StandardPropsOf<'conversation.input.left'> = {
  ...responsiveHooks(), ...themeHooks(),
  sessionId: sid, useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot(sid))),
  useContextMenu: contextMenuHook(),
  useProjection: () => undefined, useConversation: unused, useInput: bindSnapshotSelector(createSnapshotStore(input)),
  inputActions, useChat: unused, useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused,
  usePanelInfo: unused, useTrajectory: unused, useWorkspaces: unused, useResource: unused, ...allowAllAccess,
}
function harness() {
  const store = createVideoStore().create()
  const focus = createSnapshotStore<string | null>(VIDEO_TOOL_ID)
  let interceptor: ComposerSubmitInterceptor | undefined
  const unregister = vi.fn()
  const send = vi.fn<VideoChipProps['send']>(async () => ({ kind: 'success' }))
  const setPlaceholder = vi.fn()
  const setPresentation = vi.fn()
  let activate: (() => void) | undefined
  const seats: VideoChipProps = {
    ...standard, pickAttachments: vi.fn(), useStore: bindSnapshotSelector(store), actions: store.actions,
    useToolFocus: bindSnapshotSelector(focus),
    useToolRoster: bindSnapshotSelector(createSnapshotStore([{ id: VIDEO_TOOL_ID, label: zh['chip.label'] }])),
    useResource: (() => ({ status: 'live', value: catalog, failure: undefined })) as VideoChipProps['useResource'],
    reloadModels: vi.fn(), registerActivation: (callback) => { activate = callback; return () => { activate = undefined } },
    setFocus: (next) => { focus.set(next) }, setPlaceholder, setPresentation, send, t,
    renderSlot: {},
    renderSlotChain: (_key, _owner, options) => options?.fallback,
    SessionProvider: ({ children }) => children,
    registerSubmitInterceptor: (fn) => { interceptor = fn; return unregister },
  }
  return {
    store, focus, seats, send, setPlaceholder, setPresentation, unregister,
    activate: () => { activate?.() },
    submit: (over: Partial<ComposerSubmitRequest> = {}) => {
      if (interceptor === undefined) throw new Error('input interceptor not mounted')
      return interceptor({ sessionId: sid, text: '纸飞机掠过云层', draftText: '纸飞机掠过云层', references: [],
        attachmentIds: [], mode: 'queue', signal: new AbortController().signal, ...over })
    },
  }
}

describe('video composer', () => {
  it('activates one video entry and releases focus without replacing the draft', () => {
    const h = harness()
    h.focus.set(null)
    render(<VideoChip {...h.seats} />)
    expect(screen.getByRole('button', { name: zh['composer.open'] }).textContent).toContain('视频生成')
    act(() => { h.activate() })
    expect(h.focus.getSnapshot()).toBe(VIDEO_TOOL_ID)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.close'] }))
    expect(h.focus.getSnapshot()).toBeNull()
  })

  it('uses the leading attachment layout and one output menu for ratio, resolution, and duration', () => {
    const h = harness()
    h.focus.set(null)
    render(<VideoChip {...h.seats} />)
    expect(h.setPresentation).not.toHaveBeenCalled()
    expect(zh['composer.placeholder']).toBe('写明主体、动作、场景和运镜，参考图从左侧添加。\n例如：女孩在麦田转身，风吹起头发，镜头缓缓推进。')
    expect(en['composer.placeholder']).toBe('Describe the subject, action, and camera move. Add reference images on the left.\nExample: a girl turns in a field as the camera moves in.')
    act(() => { h.activate() })
    expect(h.focus.getSnapshot()).toBe(VIDEO_TOOL_ID)
    expect(h.setPresentation).toHaveBeenCalledWith({ kind: 'leading' })
    expect(h.setPlaceholder).toHaveBeenCalledWith(zh['composer.placeholder'])
    const modelMenu = screen.getByRole('button', { name: zh['models.label'] })
    fireEvent.click(modelMenu)
    fireEvent.click(modelMenu)
    expect(screen.queryByRole('menuitem', { name: 'Wan 3.0' })).toBeNull()
    fireEvent.click(modelMenu)
    const wan = screen.getByRole('menuitem', { name: 'Wan 3.0' })
    expect(wan).toBeTruthy()
    expect(screen.queryByText(zh['models.upTo'].replace('{n}', '15'))).toBeNull()
    fireEvent.keyDown(wan, { key: 'Escape' })
    fireEvent.click(modelMenu)
    fireEvent.click(screen.getByRole('menuitem', { name: 'MiniMax H3' }))
    expect(h.store.getSnapshot().model).toBe('minimax-h3')
    const settings = screen.getByRole('button', { name: zh['composer.settings'] })
    expect(settings.textContent).toContain('9:16')
    expect(settings.textContent).toContain('768p')
    fireEvent.click(settings)
    fireEvent.click(settings)
    expect(screen.queryByRole('slider', { name: zh['composer.duration'] })).toBeNull()
    fireEvent.click(settings)
    const duration = screen.getByRole('slider', { name: zh['composer.duration'] })
    expect(duration).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Wan 3.0' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: zh['parameters.workflow'] })).toBeNull()
    expect(screen.queryByText(zh['composer.templates'])).toBeNull()
    expect(screen.queryByRole('button', { name: '添加素材' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '9:16' }))
    fireEvent.click(screen.getByRole('tab', { name: '1080p' }))
    fireEvent.keyDown(duration, { key: 'ArrowLeft' })
    fireEvent.keyDown(duration, { key: 'Escape' })
    expect(h.store.getSnapshot()).toMatchObject({ aspectRatio: '9:16', resolution: '1080p' })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.close'] }))
    expect(h.setPresentation).toHaveBeenLastCalledWith({ kind: 'rail' })
  })

  it('opens the identity menu from the video chip', () => {
    const h = harness()
    const isVideoIdentity = (key: string, owner: object): owner is OwnerOf<'conversation.video-generation.identity'> =>
      key === 'conversation.video-generation.identity' && 'onToggle' in owner
    const renderSlotChain: VideoChipProps['renderSlotChain'] = (key, owner, options) => {
      if (!isVideoIdentity(key, owner)) return options?.fallback
      return <>
        <button type="button" aria-expanded={owner.expanded} onClick={owner.onToggle}>identity</button>
        <button type="button" onClick={owner.onClose}>close identity</button>
      </>
    }
    render(<VideoChip {...h.seats} renderSlotChain={renderSlotChain} />)
    const identity = screen.getByRole('button', { name: 'identity' })
    expect(identity.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(identity)
    expect(screen.getByRole('button', { name: 'identity' }).getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'identity' }))
    expect(screen.getByRole('button', { name: 'identity' }).getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'identity' }))
    fireEvent.click(screen.getByRole('button', { name: 'close identity' }))
    expect(screen.getByRole('button', { name: 'identity' }).getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    expect(screen.getByRole('button', { name: 'identity' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('does not capture another mode’s Send or submit after leaving video mode', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    expect(await h.submit({ composerFocus: { id: 'image-to-prompt', direct: true } })).toBeNull()
    act(() => { h.focus.set(null) })
    expect(await h.submit({ composerFocus: { id: VIDEO_TOOL_ID, direct: true } })).toMatchObject({ kind: 'error' })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('applies a model immediately and keeps materials when the resolution changes', async () => {
    const h = harness()
    h.store.actions.setResolution('768p')
    h.store.actions.setAudioUrls('https://example.com/voice.mp3')
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Wan 3.0' }))
    // Wan has no 768p; the switch keeps materials and lands on Wan's default resolution.
    expect(h.store.getSnapshot()).toMatchObject({ model: 'wan-3.0', resolution: '720p', audioUrls: 'https://example.com/voice.mp3' })
    await h.submit()
    expect(h.send.mock.calls[0]?.[1]).toMatchObject({ model: 'wan-3.0', duration: 5, resolution: '720p' })
    expect(h.send.mock.calls[0]?.[1]).not.toHaveProperty('promptSkill')
  })

  it.each([2, 16])('refuses Wan duration %s without sending', async (duration) => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    h.store.actions.setDuration(duration)
    render(<VideoChip {...h.seats} />)
    expect(await h.submit()).toMatchObject({ kind: 'error' })
    expect(h.send).not.toHaveBeenCalled()
  })

  it.each([3, 15])('accepts Wan duration %s at 1080p', async (duration) => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    h.store.actions.setResolution('1080p')
    h.store.actions.setDuration(duration)
    render(<VideoChip {...h.seats} />)
    expect(await h.submit()).toEqual({ kind: 'success' })
    expect(h.send.mock.calls[0]?.[1]).toMatchObject({ duration, resolution: '1080p' })
  })

  it('retains an invalid duration for correction instead of sending an older value', async () => {
    const h = harness()
    // Seed an out-of-range duration; the slider marks invalid until corrected instead of silently clamping.
    h.store.actions.setDuration(16)
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.settings'] }))
    const duration = screen.getByRole('slider', { name: zh['composer.duration'] })
    expect(duration.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText(zh['duration.choose'])).toBeTruthy()
    expect(h.store.getSnapshot().duration).toBe(16)
    expect(await h.submit()).toMatchObject({ kind: 'error' })
    expect(h.send).not.toHaveBeenCalled()
    fireEvent.change(duration, { target: { value: '7' } })
    expect(h.store.getSnapshot().duration).toBe(7)
    expect(await h.submit()).toEqual({ kind: 'success' })
  })

  it('supports fixed single-second duration models on the slider', () => {
    const h = harness()
    const base = videoModel('minimax-h3')
    const fixedModel = {
      ...base,
      resolutions: [{ id: '768p' as const, minSeconds: 5, maxSeconds: 5 }],
    }
    const fixedCatalog: VideoModelCatalog = { ...catalog, models: [fixedModel] }
    render(<VideoChip {...h.seats}
      useResource={(() => ({ status: 'live', value: fixedCatalog, failure: undefined })) as VideoChipProps['useResource']} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.settings'] }))
    const duration = screen.getByRole('slider', { name: zh['composer.duration'] }) as HTMLInputElement
    expect(duration.style.getPropertyValue('--dsh-slider-pct')).toBe('100%')
  })

  it('returns video-reference mode to references when switching to H3', async () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    h.store.actions.setInputMode('video-reference')
    h.store.actions.setStartSeconds(3)
    h.store.actions.setRequireAudio(true)
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'MiniMax H3' }))
    expect(h.store.getSnapshot()).toMatchObject({
      model: 'minimax-h3', inputMode: 'references', startSeconds: 0, requireAudio: false,
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(await h.submit()).toEqual({ kind: 'success' })
  })

  it('retains unsupported mode when switching to a model without reference materials', async () => {
    const h = harness()
    const framesOnly = { ...videoModel('minimax-h3'), inputModes: ['frames'] as const }
    const limitedCatalog: VideoModelCatalog = { ...catalog, models: [framesOnly, videoModel('wan-3.0')] }
    h.store.actions.setModel(videoModel('wan-3.0'))
    const useResource = (() => ({
      status: 'live', value: limitedCatalog, failure: undefined,
    })) as VideoChipProps['useResource']
    render(<VideoChip {...h.seats} useResource={useResource} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'MiniMax H3' }))
    expect(h.store.getSnapshot().inputMode).toBe('references')
    expect(screen.getByRole('alert').textContent).toBe(zh['materials.unsupported'])
    expect(await h.submit()).toEqual({ kind: 'error', text: zh['materials.unsupported'] })
  })

  it('sends one cited MP4 as the reference video without leaving reference materials first', async () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    render(<VideoChip {...h.seats} />)
    const cited = { source: GENERATE_VIDEO_REFERENCE_SOURCE, ref: 'clip', offset: 0, length: 9, serializedText: '@clip.mp4' }
    expect(await h.submit({ references: [cited] })).toEqual({ kind: 'success' })
    expect(h.send.mock.calls[0]?.[2]).toMatchObject({ inputMode: 'video-reference' })
  })

  it('refuses a cited video when the model has no reference-video mode', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    const cited = { source: GENERATE_VIDEO_REFERENCE_SOURCE, ref: 'clip', offset: 0, length: 9, serializedText: '@clip.mp4' }
    expect(await h.submit({ references: [cited] })).toEqual({ kind: 'error', text: zh['materials.unsupported'] })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('refuses a second cited video', async () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    render(<VideoChip {...h.seats} />)
    const cited = { source: GENERATE_VIDEO_REFERENCE_SOURCE, ref: 'clip', offset: 0, length: 9, serializedText: '@clip.mp4' }
    expect(await h.submit({ references: [cited, { ...cited, ref: 'other', serializedText: '@other.mp4' }] })).toEqual({ kind: 'error', text: zh['mention.one'] })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('does not mount the duplicate paperclip segment inside the chip', () => {
    const h = harness()
    const draft = createSnapshotStore({ ...input, attachmentIds: ['clip' as DraftAttachmentId] })
    render(<VideoChip {...h.seats} useInput={bindSnapshotSelector(draft)} />)
    expect(screen.queryByRole('button', { name: '添加素材' })).toBeNull()
  })

  it('leaves the draft unchanged when the chosen model is no longer listed', () => {
    const h = harness()
    const models = [...catalog.models]
    render(<VideoChip {...h.seats} useResource={(() => ({ status: 'live', value: { ...catalog, models }, failure: undefined })) as VideoChipProps['useResource']} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    models.splice(0, models.length)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Wan 3.0' }))
    expect(h.store.getSnapshot().model).toBeNull()
  })

  it('refuses a cited video while first and last frames are selected', async () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    h.store.actions.setInputMode('frames')
    render(<VideoChip {...h.seats} />)
    const cited = { source: GENERATE_VIDEO_REFERENCE_SOURCE, ref: 'clip', offset: 0, length: 9, serializedText: '@clip.mp4' }
    expect(await h.submit({ references: [cited] })).toEqual({ kind: 'error', text: zh['mention.frames'] })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('switches reference materials for a cited MP4 and resets when cleared or switching to H3', () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    const cited = {
      occurrenceId: 1, source: GENERATE_VIDEO_REFERENCE_SOURCE, ref: 'clip', offset: 0, length: 9,
      label: 'clip.mp4', clipboardText: '@clip.mp4',
    }
    const draft = createSnapshotStore({ ...input, occurrences: [cited] })
    render(<VideoChip {...h.seats} useInput={bindSnapshotSelector(draft)} />)
    expect(h.store.getSnapshot().inputMode).toBe('video-reference')
    act(() => { draft.set({ ...input, occurrences: [] }) })
    expect(h.store.getSnapshot().inputMode).toBe('references')
    act(() => { draft.set({ ...input, occurrences: [cited] }) })
    expect(h.store.getSnapshot().inputMode).toBe('video-reference')
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'MiniMax H3' }))
    expect(h.store.getSnapshot().inputMode).toBe('references')
    expect(screen.getByRole('alert').textContent).toBe(zh['materials.unsupported'])
    act(() => { draft.set({ ...input, occurrences: [] }) })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps reference materials when the selected model cannot use a reference video', () => {
    const h = harness()
    const draft = createSnapshotStore({
      ...input,
      occurrences: [{
        occurrenceId: 1, source: GENERATE_VIDEO_REFERENCE_SOURCE, ref: 'clip', offset: 0, length: 9,
        label: 'clip.mp4', clipboardText: '@clip.mp4',
      }],
    })
    render(<VideoChip {...h.seats} useInput={bindSnapshotSelector(draft)} />)
    expect(h.store.getSnapshot().inputMode).toBe('references')
    expect(screen.getByRole('alert').textContent).toBe(zh['materials.unsupported'])
  })

  it('resets historical material mode when restoring a past video request for editing', async () => {
    const h = harness()
    const restored = videoDraftOf(
      '{"prompt":"video","model":"wan-3.0","inputMode":"video-reference","startSeconds":3,"requireAudio":true}',
    )!
    h.store.actions.restore(restored)
    expect(h.store.getSnapshot()).toMatchObject({ model: 'wan-3.0', inputMode: 'references', startSeconds: 0, requireAudio: false })
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'MiniMax H3' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(await h.submit()).toEqual({ kind: 'success' })
  })

  it('captures the model and material options before asynchronous sending', async () => {
    const h = harness()
    const gate = Promise.withResolvers<{ kind: 'success' }>()
    h.send.mockReturnValue(gate.promise)
    h.store.actions.setModel(videoModel('wan-3.0'))
    h.store.actions.setInputMode('video-reference')
    render(<VideoChip {...h.seats} />)
    const pending = h.submit()
    act(() => { h.store.actions.setModel(videoModel('minimax-h3')); h.store.actions.setRequireAudio(true) })
    gate.resolve({ kind: 'success' })
    await pending
    expect(h.send.mock.calls[0]?.[1].model).toBe('wan-3.0')
    expect(h.send.mock.calls[0]?.[2]).toMatchObject({ inputMode: 'video-reference', requireAudio: false, startSeconds: 0 })
  })

  it('keeps blank prompt, audio and seed errors out of the provider', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    expect(await h.submit({ text: '' })).toMatchObject({ kind: 'error' })
    act(() => { h.store.actions.setAudioUrls('file:///private.mp3') })
    expect(await h.submit()).toMatchObject({ kind: 'error' })
    act(() => { h.store.actions.setAudioUrls(''); h.store.actions.setSeed('1.5') })
    expect(await h.submit()).toMatchObject({ kind: 'error' })
    expect(h.send).not.toHaveBeenCalled()
  })


  it('requires a model selection when restoring an unattributed historical record', async () => {
    const h = harness()
    h.store.actions.restore(videoDraftOf('{"prompt":"video"}')!)
    render(<VideoChip {...h.seats} />)
    expect(await h.submit()).toEqual({ kind: 'error', text: zh['models.choose'] })
  })

  it('refuses submission while the model catalog is unavailable', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} useResource={() => ({ status: 'loading', value: undefined, failure: undefined })} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.settings'] }))
    expect(screen.queryByRole('combobox', { name: zh['composer.orientation'] })).toBeNull()
    expect(await h.submit()).toEqual({ kind: 'error', text: zh['models.unavailable'] })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('stages a reverse prompt without generating and releases the interceptor on unmount', () => {
    const h = harness()
    const view = render(<VideoChip {...h.seats} />)
    view.unmount()
    expect(h.unregister).toHaveBeenCalledOnce()
    const activate = vi.fn()
    const setDraft = vi.fn()
    render(<VideoUsePrompt {...standard} inputActions={{ ...inputActions, setDraft }} prompt="商品展示" activate={activate} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: zh.handoff }))
    expect(setDraft).toHaveBeenCalledWith('商品展示')
    expect(activate).toHaveBeenCalledOnce()
    expect(h.send).not.toHaveBeenCalled()
  })

  it('hides the entry while another mode is focused and ignores a plain Send', async () => {
    const h = harness()
    h.focus.set('image-to-prompt')
    render(<VideoChip {...h.seats} />)
    expect(screen.queryByRole('button', { name: zh['composer.open'] })).toBeNull()
    expect(await h.submit()).toBeNull()
  })

  it('rejects exclusive audio and an invalid start time, then sends an integer seed', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    act(() => { h.store.actions.setInputMode('frames'); h.store.actions.setAudioUrls('https://example.com/a.mp3') })
    expect(await h.submit()).toEqual({ kind: 'error', text: zh['materials.exclusive'] })
    act(() => { h.store.actions.setInputMode('references'); h.store.actions.setAudioUrls(''); h.store.actions.setStartSeconds(-1) })
    expect(await h.submit()).toEqual({ kind: 'error', text: zh['parameters.invalid'] })
    act(() => { h.store.actions.setStartSeconds(0); h.store.actions.setSeed('4') })
    expect(await h.submit()).toEqual({ kind: 'success' })
    expect(h.send.mock.calls.at(-1)?.[1]).toMatchObject({ seed: 4 })
  })

  it('offers the next model defaults when the current ratio is unsupported', () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    h.store.actions.setAspectRatio('1:1')
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'MiniMax H3' }))
    expect(h.store.getSnapshot()).toMatchObject({ model: 'minimax-h3', aspectRatio: '9:16', resolution: '768p', duration: 5 })
  })

  it('shows a catalog retry when models are unavailable', () => {
    const h = harness()
    render(<VideoChip {...h.seats} useResource={() => ({ status: 'failed', value: undefined, failure: undefined })} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.retry'] }))
    expect(h.seats.reloadModels).toHaveBeenCalledOnce()
  })

  it('writes the leading presentation from the registered composer entry', () => {
    type Entry = { id?: string; inject?: (sessionId: SessionId) => { setPresentation: (presentation: { kind: string }) => void } }
    const set = vi.fn()
    const register = vi.fn((_options: Entry) => () => undefined)
    apply({
      effect: (fn: () => unknown) => { fn(); return () => undefined },
      on: vi.fn(),
      locale: { register: vi.fn(), bind: () => t },
      resources: { register: () => () => undefined },
      inputTriggers: { registerSource: vi.fn(() => () => undefined) },
      uiConversation: { events: { register: vi.fn() } },
      slots: { inject: (_name: string, callback: () => unknown) => callback(), register },
      conversation: {
        attachmentPresentation: { set },
        toolFocus: { set: vi.fn(), release: vi.fn(), storeFor: () => ({ getSnapshot: () => null }) },
        toolPlaceholder: { set: vi.fn() },
        registerSubmitInterceptor: vi.fn(() => () => undefined),
        composerToolChip: () => ({}),
      },
    } as never)
    const entry = register.mock.calls
      .map(([options]) => options)
      .find(options => options.id === VIDEO_TOOL_ID)
    expect(entry?.inject).toEqual(expect.any(Function))
    entry!.inject!(sid).setPresentation({ kind: 'leading' })
    expect(set).toHaveBeenCalledWith(sid, { kind: 'leading' })
  })

  it('parses audio counts and incomplete recorded arguments', () => {
    expect(videoDraftOf('{')).toBeNull()
    expect(videoDraftOf('null')).toBeNull()
    expect(audioReferences('https://example.com/a\nhttp://example.com/b', 2)).toHaveLength(2)
    expect(audioReferences('https://example.com/a\nhttp://example.com/b', 1)).toBeNull()
  })
})
