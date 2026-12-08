// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply } from '../src/client/index.ts'
import { VideoChip, type VideoChipProps } from '../src/client/VideoChip.tsx'
import { VideoDock } from '../src/client/VideoDock.tsx'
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
const inputActions: InputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertText: () => false, insertQuote: () => false,
  setDraft: vi.fn(), persistDraft: vi.fn(), addAttachments: () => true,
  removeAttachment: vi.fn(), pruneAttachments: vi.fn(), submit: vi.fn(),
}
const catalog: VideoModelCatalog = {
  models: configuredVideoModels({ model: 'minimax-h3', enabledModels: ['minimax-h3', 'wan-3.0'] }),
  defaultModel: videoModel('minimax-h3').id, configured: true,
}
const standard: StandardPropsOf<'conversation.input.left'> = {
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
  const remake = vi.fn<VideoChipProps['remake']>(async () => ({ kind: 'success' }))
  const setPlaceholder = vi.fn()
  const setPresentation = vi.fn()
  let activate: (() => void) | undefined
  const seats: VideoChipProps = {
    ...standard, pickAttachments: vi.fn(), useStore: bindSnapshotSelector(store), actions: store.actions,
    useToolFocus: bindSnapshotSelector(focus),
    useToolRoster: bindSnapshotSelector(createSnapshotStore([{ id: VIDEO_TOOL_ID, label: zh['chip.label'] }])),
    useResource: (() => ({ status: 'live', value: catalog, failure: undefined })) as VideoChipProps['useResource'],
    reloadModels: vi.fn(), registerActivation: (callback) => { activate = callback; return () => { activate = undefined } },
    setFocus: (next) => { focus.set(next) }, setPlaceholder, setPresentation, send, remake, t,
    registerSubmitInterceptor: (fn) => { interceptor = fn; return unregister },
  }
  return {
    store, focus, seats, send, remake, setPlaceholder, setPresentation, unregister,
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

  it('uses the leading attachment layout and opens the model and duration menus separately', () => {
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
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    const wan = screen.getByRole('button', { name: /Wan 3.0/u })
    expect(wan).toBeTruthy()
    expect(screen.queryByRole('spinbutton', { name: zh['duration.custom'] })).toBeNull()
    fireEvent.keyDown(wan, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('button', { name: /MiniMax H3/u }))
    expect(h.store.getSnapshot().model).toBe('minimax-h3')
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    expect(screen.queryByRole('spinbutton', { name: zh['duration.custom'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    const duration = screen.getByRole('spinbutton', { name: zh['duration.custom'] })
    expect(duration).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Wan 3.0/u })).toBeNull()
    fireEvent.keyDown(duration, { key: 'ArrowLeft' })
    fireEvent.keyDown(duration, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: zh['materials.mode'] }))
    const materialMode = screen.getByRole('combobox', { name: zh['materials.mode'] })
    fireEvent.keyDown(materialMode, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: zh['materials.mode'] }))
    act(() => { h.store.actions.setUseImages(false) })
    fireEvent.click(screen.getByRole('button', { name: zh['materials.add'] }))
    const arm = vi.mocked(h.seats.pickAttachments).mock.calls[0]?.[0]
    arm?.()
    expect(h.store.getSnapshot().useImages).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.format'] }))
    fireEvent.change(screen.getByRole('combobox', { name: zh['composer.orientation'] }), { target: { value: '9:16' } })
    fireEvent.change(screen.getByRole('combobox', { name: zh['composer.resolution'] }), { target: { value: '1080p' } })
    fireEvent.change(screen.getByRole('textbox', { name: zh['parameters.seed'] }), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('checkbox', { name: zh['parameters.optimize'] }))
    expect(h.store.getSnapshot()).toMatchObject({ aspectRatio: '9:16', resolution: '1080p', seed: '7', promptSkill: false })
    fireEvent.click(screen.getByRole('button', { name: zh['template.use'] }))
    expect(inputActions.setDraft).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.format'] }))
    fireEvent.change(screen.getByRole('combobox', { name: zh['parameters.workflow'] }), { target: { value: 'hat-reference-v1' } })
    expect(screen.getByText(zh['template.hat.output'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    expect(screen.getAllByText(zh['template.hat.output']).length).toBeGreaterThan(0)
    expect(screen.queryByRole('spinbutton', { name: zh['duration.custom'] })).toBeNull()
    fireEvent.keyDown(screen.getByText(zh['template.hat.output']), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.format'] }))
    fireEvent.keyDown(screen.getByText(zh['template.hat.output']), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.close'] }))
    expect(h.setPresentation).toHaveBeenLastCalledWith({ kind: 'rail' })
  })

  it('does not capture another mode’s Send or submit after leaving video mode', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    expect(await h.submit({ composerFocus: { id: 'image-to-prompt', direct: true } })).toBeNull()
    act(() => { h.focus.set(null) })
    expect(await h.submit({ composerFocus: { id: VIDEO_TOOL_ID, direct: true } })).toMatchObject({ kind: 'error' })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('confirms incompatible output settings before switching models and keeps materials', async () => {
    const h = harness()
    h.store.actions.setResolution('768p')
    h.store.actions.setAudioUrls('https://example.com/voice.mp3')
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('button', { name: /Wan 3.0/u }))
    expect(h.store.getSnapshot().model).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['models.apply'] }))
    expect(h.store.getSnapshot()).toMatchObject({ model: 'wan-3.0', resolution: '480p', audioUrls: 'https://example.com/voice.mp3' })
    await h.submit()
    expect(h.send.mock.calls[0]?.[1]).toMatchObject({ model: 'wan-3.0', duration: 5, resolution: '480p' })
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
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    fireEvent.change(screen.getByRole('spinbutton', { name: zh['duration.custom'] }), { target: { value: '16' } })
    expect(h.store.getSnapshot().duration).toBe(16)
    expect(await h.submit()).toMatchObject({ kind: 'error' })
    expect(h.send).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('spinbutton', { name: zh['duration.custom'] }), { target: { value: '7' } })
    expect(await h.submit()).toEqual({ kind: 'success' })
  })

  it('retains video materials when switching to an unsupported model', async () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    h.store.actions.setInputMode('video-reference')
    h.store.actions.setModel(videoModel('minimax-h3'))
    render(<VideoChip {...h.seats} />)
    expect(h.store.getSnapshot().inputMode).toBe('video-reference')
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

  it('refuses a cited video while first and last frames are selected', async () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    h.store.actions.setInputMode('frames')
    render(<VideoChip {...h.seats} />)
    const cited = { source: GENERATE_VIDEO_REFERENCE_SOURCE, ref: 'clip', offset: 0, length: 9, serializedText: '@clip.mp4' }
    expect(await h.submit({ references: [cited] })).toEqual({ kind: 'error', text: zh['mention.frames'] })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('switches reference materials to reference video when Wan can use the cited MP4', () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    const draft = createSnapshotStore({
      ...input,
      occurrences: [{
        occurrenceId: 1, source: GENERATE_VIDEO_REFERENCE_SOURCE, ref: 'clip', offset: 0, length: 9,
        label: 'clip.mp4', clipboardText: '@clip.mp4',
      }],
    })
    render(<VideoChip {...h.seats} useInput={bindSnapshotSelector(draft)} />)
    expect(h.store.getSnapshot().inputMode).toBe('video-reference')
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

  it('keeps the fixed hat workflow separate from prompt templates', async () => {
    const h = harness()
    h.store.actions.setWorkflow('hat-reference-v1')
    h.store.actions.setTemplate('lifestyle')
    render(<VideoChip {...h.seats} />)
    expect(await h.submit({ text: '' })).toEqual({ kind: 'success' })
    expect(h.remake).toHaveBeenCalledOnce()
    expect(h.send).not.toHaveBeenCalled()
    act(() => { h.store.actions.setWorkflow('standard') })
    expect(await h.submit()).toEqual({ kind: 'success' })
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
    fireEvent.click(screen.getByRole('button', { name: zh['composer.duration'] }))
    expect(screen.getByText(zh['models.unavailable'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.format'] }))
    expect(screen.queryByRole('combobox', { name: zh['composer.orientation'] })).toBeNull()
    expect(await h.submit()).toEqual({ kind: 'error', text: zh['models.unavailable'] })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('shows audio validation and video controls only in their respective material modes', () => {
    const h = harness()
    const view = render(<VideoDock useStore={h.seats.useStore} actions={h.seats.actions} t={t} pickAttachments={vi.fn()} model={videoModel('wan-3.0')} attachmentCount={0} />)
    fireEvent.change(screen.getByRole('textbox', { name: zh['composer.audio'] }), { target: { value: 'file:///private.mp3' } })
    expect(screen.getByRole('alert').textContent).toBe(t('materials.audioInvalid', { n: 5 }))
    act(() => { h.store.actions.setAudioUrls(''); h.store.actions.setInputMode('video-reference') })
    expect(screen.getByRole('checkbox', { name: zh['materials.sound'] })).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: zh['composer.audio'] })).toBeNull()
    view.unmount()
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
    fireEvent.click(screen.getByRole('button', { name: /MiniMax H3/u }))
    expect(screen.getByText(t('models.adjust', { model: 'MiniMax H3', ratio: '9:16', resolution: '480p', duration: 5 }))).toBeTruthy()
  })

  it('shows a catalog retry when models are unavailable', () => {
    const h = harness()
    render(<VideoChip {...h.seats} useResource={() => ({ status: 'error', value: undefined, failure: undefined })} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.retry'] }))
    expect(h.seats.reloadModels).toHaveBeenCalledOnce()
  })

  it('writes the leading presentation from the registered composer entry', () => {
    const set = vi.fn()
    const register = vi.fn(() => () => undefined)
    apply({
      effect: vi.fn(),
      on: vi.fn(),
      locale: { register: vi.fn(), bind: () => t },
      resources: { register: () => () => undefined },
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
    const entry = register.mock.calls.map(call => call[0] as { id?: string; inject?: (sessionId: SessionId) => { setPresentation: (presentation: { kind: string }) => void } })
      .find(options => options.id === VIDEO_TOOL_ID)
    entry?.inject?.(sid).setPresentation({ kind: 'leading' })
    expect(set).toHaveBeenCalledWith(sid, { kind: 'leading' })
  })

  it('parses audio counts and incomplete recorded arguments', () => {
    expect(videoDraftOf('{')).toBeNull()
    expect(videoDraftOf('null')).toBeNull()
    expect(audioReferences('https://example.com/a\nhttp://example.com/b', 2)).toHaveLength(2)
    expect(audioReferences('https://example.com/a\nhttp://example.com/b', 1)).toBeNull()
  })
})
