// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { VideoChip, type VideoChipProps } from '../src/client/VideoChip.tsx'
import { VideoWorkbench, type VideoWorkbenchProps } from '../src/client/VideoWorkbench.tsx'
import { VideoUsePrompt } from '../src/client/VideoUsePrompt.tsx'
import { VIDEO_TOOL_ID, audioReferences, createVideoStore, videoDraftOf } from '../src/client/settings.ts'
import { zh } from '../src/client/locales.ts'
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
  models: configuredVideoModels({ model: 'minimax-h3', enabledModels: ['minimax-h3', 'wan-3.0', 'agnes-video-2.5'] }),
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
  const checkMaterials = vi.fn<VideoChipProps['checkMaterials']>(() => ({ ok: true, images: 0, files: 0 }))
  let activate: (() => void) | undefined
  const seats: VideoChipProps = {
    ...standard, pickAttachments: vi.fn(), useStore: bindSnapshotSelector(store), actions: store.actions,
    useToolFocus: bindSnapshotSelector(focus),
    useToolRoster: bindSnapshotSelector(createSnapshotStore([{ id: VIDEO_TOOL_ID, label: zh['chip.label'] }])),
    useResource: (() => ({ status: 'live', value: catalog, failure: undefined })) as VideoChipProps['useResource'],
    reloadModels: vi.fn(), registerActivation: (callback) => { activate = callback; return () => { activate = undefined } },
    setFocus: (next) => { focus.set(next) }, setPlaceholder, send, remake, checkMaterials, generationEnabled: true, t,
    registerSubmitInterceptor: (fn) => { interceptor = fn; return unregister },
  }
  return {
    store, focus, seats, send, remake, setPlaceholder, unregister, checkMaterials,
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
    h.store.actions.setAudioUrls('https://example.com/voice.mp3')
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('button', { name: /Wan 3.0/u }))
    expect(h.store.getSnapshot().model).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['models.apply'] }))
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

  it('runs the hat style through remake and other styles through direct generation', async () => {
    const h = harness()
    h.store.actions.setTemplate('hat-reference-v1')
    render(<VideoChip {...h.seats} />)
    expect(await h.submit({ text: '' })).toEqual({ kind: 'success' })
    expect(h.remake).toHaveBeenCalledOnce()
    expect(h.send).not.toHaveBeenCalled()
    act(() => { h.store.actions.setTemplate('lifestyle') })
    expect(await h.submit()).toEqual({ kind: 'success' })
    expect(h.send).toHaveBeenCalledOnce()
  })

  it('defaults to 9:16 and records a preview instead of generating while generation is disabled', async () => {
    const h = harness()
    h.checkMaterials.mockReturnValue({ ok: true, images: 2, files: 0 })
    render(<VideoChip {...h.seats} generationEnabled={false} />)
    expect(screen.getByRole('button', { name: zh['studio.spec'] }).textContent).toContain('9:16')
    expect(await h.submit()).toEqual({ kind: 'error', text: zh['preview.cannotGenerate'] })
    expect(h.send).not.toHaveBeenCalled()
    expect(h.remake).not.toHaveBeenCalled()
    expect(h.store.getSnapshot().demoResult).toMatchObject({ model: 'MiniMax H3', aspectRatio: '9:16', resolution: '768p', duration: 5 })
    expect(screen.getByText(zh['demo.kicker'])).toBeTruthy()
  })

  it('still refuses invalid materials before recording a preview', async () => {
    const h = harness()
    h.checkMaterials.mockReturnValue({ ok: false, text: zh['materials.framesRequired'] })
    render(<VideoChip {...h.seats} generationEnabled={false} />)
    expect(await h.submit()).toEqual({ kind: 'error', text: zh['materials.framesRequired'] })
    expect(h.store.getSnapshot().demoResult).toBeNull()
  })

  it.each([[4, true], [12, true], [3, false], [13, false]])('bounds Agnes 2k duration %s', async (duration, ok) => {
    const h = harness()
    h.store.actions.setModel(videoModel('agnes-video-2.5'))
    h.store.actions.setResolution('2k')
    h.store.actions.setDuration(duration)
    render(<VideoChip {...h.seats} />)
    expect(await h.submit()).toMatchObject({ kind: ok ? 'success' : 'error' })
    if (ok) expect(h.send.mock.calls[0]?.[1]).toMatchObject({ model: 'agnes-video-2.5', resolution: '2k', aspectRatio: '9:16', duration })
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
    expect(await h.submit()).toEqual({ kind: 'error', text: zh['models.unavailable'] })
    expect(h.send).not.toHaveBeenCalled()
  })

  function workbench(h: ReturnType<typeof harness>, over: Partial<VideoWorkbenchProps> = {}) {
    const props = {
      ...standard, useStore: h.seats.useStore, actions: h.seats.actions, t, locked: false, attachments: [],
      canAcceptDrop: true, canSubmit: true, onAddFiles: vi.fn(), onRemoveAttachment: vi.fn(), uploads: new Map(),
      onRetryFile: vi.fn(), uploadFailureText: () => '', pickAttachments: vi.fn(),
      useResource: h.seats.useResource, ...over,
    } as unknown as VideoWorkbenchProps
    return render(<VideoWorkbench {...props} />)
  }

  it('offers only the material modes and image count the selected model supports', () => {
    const h = harness()
    const view = workbench(h)
    expect(screen.getAllByRole('radio').map(item => item.textContent)).toEqual([zh['materials.references'], zh['materials.frames']])
    expect(screen.getByText(t('studio.slot.count', { n: 0, max: 9 }))).toBeTruthy()
    view.unmount()
    act(() => { h.store.actions.setModel(videoModel('agnes-video-2.5')) })
    workbench(h)
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    expect(screen.getByText(t('studio.slot.count', { n: 0, max: 5 }))).toBeTruthy()
  })

  it('shows audio validation and video controls only in their respective material modes', () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    workbench(h)
    fireEvent.change(screen.getByRole('textbox', { name: zh['composer.audio'] }), { target: { value: 'file:///private.mp3' } })
    expect(screen.getByRole('alert').textContent).toBe(t('materials.audioInvalid', { n: 5 }))
    act(() => { h.store.actions.setAudioUrls('') })
    fireEvent.click(screen.getByRole('radio', { name: zh['materials.video-reference'] }))
    expect(screen.getByRole('checkbox', { name: zh['materials.sound'] })).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: zh['composer.audio'] })).toBeNull()
  })

  it('writes a style prompt only into an empty or untouched draft', () => {
    const h = harness()
    const setDraft = vi.fn()
    workbench(h, { inputActions: { ...inputActions, setDraft } })
    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(zh['style.change'], 'u') })[0]!)
    fireEvent.click(screen.getByText(zh['style.product-360.title']))
    expect(h.store.getSnapshot().template).toBe('product-360')
    expect(setDraft).toHaveBeenCalledWith(zh['style.product-360.prompt'])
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

  it('parses audio counts and incomplete recorded arguments', () => {
    expect(videoDraftOf('{')).toBeNull()
    expect(videoDraftOf('null')).toBeNull()
    expect(audioReferences('https://example.com/a\nhttp://example.com/b', 2)).toHaveLength(2)
    expect(audioReferences('https://example.com/a\nhttp://example.com/b', 1)).toBeNull()
  })
})
