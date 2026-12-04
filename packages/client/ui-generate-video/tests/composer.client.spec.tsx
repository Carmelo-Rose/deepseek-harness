// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { VideoGenerationIdentityOwner } from '../src/client/index.ts'
import { VideoChip, type VideoChipProps } from '../src/client/VideoChip.tsx'
import { VideoDock } from '../src/client/VideoDock.tsx'
import { VideoUsePrompt } from '../src/client/VideoUsePrompt.tsx'
import { VIDEO_TOOL_ID, audioReferences, createVideoStore, videoDraftOf } from '../src/client/settings.ts'
import { zh } from '../src/client/locales.ts'
import { configuredVideoModels, videoModel } from '../../../media/tool-generate-video/src/models.ts'
import type { VideoModelCatalog } from '@deepseek-ai/dsh-tool-generate-video/types'

afterEach(cleanup)
const t = makeTranslate(zh)

function isVideoIdentityOwner(owner: unknown): owner is VideoGenerationIdentityOwner {
  return typeof owner === 'object' && owner !== null && 'expanded' in owner && typeof owner.expanded === 'boolean'
}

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
  let activate: (() => void) | undefined
  const seats: VideoChipProps = {
    ...standard, pickAttachments: vi.fn(), useStore: bindSnapshotSelector(store), actions: store.actions,
    useToolFocus: bindSnapshotSelector(focus),
    useToolRoster: bindSnapshotSelector(createSnapshotStore([{ id: VIDEO_TOOL_ID, label: zh['chip.label'] }])),
    useResource: (() => ({ status: 'live', value: catalog, failure: undefined })) as VideoChipProps['useResource'],
    reloadModels: vi.fn(), registerActivation: (callback) => { activate = callback; return () => { activate = undefined } },
    setFocus: (next) => { focus.set(next) }, setPlaceholder, send, remake, t,
    renderSlot: {}, renderSlotChain: (_key, _owner, options) => options?.fallback,
    SessionProvider: ({ children }) => children,
    registerSubmitInterceptor: (fn) => { interceptor = fn; return unregister },
  }
  return {
    store, focus, seats, send, remake, setPlaceholder, unregister,
    activate: () => { activate?.() },
    submit: (over: Partial<ComposerSubmitRequest> = {}) => {
      if (interceptor === undefined) throw new Error('input interceptor not mounted')
      return interceptor({ sessionId: sid, text: '纸飞机掠过云层', draftText: '纸飞机掠过云层', references: [],
        attachmentIds: [], mode: 'queue', signal: new AbortController().signal, ...over })
    },
  }
}

describe('video composer', () => {
  it('opens the native composer and sends a new portrait video without the remake plugin', async () => {
    const h = harness()
    h.focus.set(null)
    render(<VideoChip {...h.seats} />)
    expect(screen.getByRole('button', { name: zh['composer.open'] }).textContent).toContain('视频生成')
    act(() => { h.activate() })
    expect(h.focus.getSnapshot()).toBe(VIDEO_TOOL_ID)
    expect(screen.getByRole('button', { name: zh['models.label'] })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh.title }))
    expect(screen.getByRole('combobox', { name: zh['parameters.workflow'] })).toBeTruthy()
    expect(await h.submit()).toEqual({ kind: 'success' })
    expect(h.send.mock.calls[0]?.[1]).toMatchObject({ model: 'minimax-h3', aspectRatio: '9:16' })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.close'] }))
    expect(h.focus.getSnapshot()).toBeNull()
  })

  it('keeps direct generation available alongside the optional remake menu', async () => {
    const h = harness()
    h.focus.set(null)
    render(<VideoChip {...h.seats} renderSlotChain={(_key, owner, options) => isVideoIdentityOwner(owner) && owner.expanded
      ? <div role="menu">视频复刻</div> : options?.fallback} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.open'] }))
    fireEvent.click(screen.getByRole('button', { name: zh.title }))
    expect(screen.getByRole('menu').textContent).toBe('视频复刻')
    expect(screen.getByRole('button', { name: zh['composer.settings'] })).toBeTruthy()
    expect(await h.submit()).toEqual({ kind: 'success' })
    expect(h.send).toHaveBeenCalledOnce()
    expect(h.remake).not.toHaveBeenCalled()
  })

  it('returns direct generation controls when a recorded video is restored', () => {
    const h = harness()
    h.focus.set(null)
    render(<VideoChip {...h.seats} />)
    act(() => { h.activate() })
    act(() => { h.store.actions.restore(videoDraftOf('{"prompt":"video"}')!) })
    expect(screen.getByRole('button', { name: zh['models.label'] })).toBeTruthy()
    expect(screen.getByRole('button', { name: zh['composer.settings'] }).textContent).toContain('16:9')
  })

  it('does not capture another mode’s Send or submit after leaving video mode', async () => {
    const h = harness()
    render(<VideoChip {...h.seats} />)
    expect(await h.submit({ composerFocus: { id: 'image-to-prompt', direct: true } })).toBeNull()
    act(() => { h.focus.set(null) })
    expect(await h.submit({ composerFocus: { id: VIDEO_TOOL_ID, direct: true } })).toMatchObject({ kind: 'error' })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('switches models immediately, adjusts incompatible settings and keeps materials', async () => {
    const h = harness()
    h.store.actions.setAspectRatio('16:9')
    h.store.actions.setAudioUrls('https://example.com/voice.mp3')
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['MiniMax H3', 'Wan 3.0'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Wan 3.0' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(h.store.getSnapshot()).toMatchObject({ model: 'wan-3.0', aspectRatio: '16:9', resolution: '720p', audioUrls: 'https://example.com/voice.mp3' })
    await h.submit()
    expect(h.send.mock.calls[0]?.[1]).toMatchObject({ model: 'wan-3.0', aspectRatio: '16:9', duration: 5, resolution: '720p' })
    expect(h.send.mock.calls[0]?.[1]).not.toHaveProperty('promptSkill')
  })

  it.each(['minimax-h3', 'wan-3.0'] as const)('shows numeric ratios and opens the %s attachment picker from the chip', async (modelId) => {
    const h = harness()
    h.store.actions.setModel(videoModel(modelId))
    render(<VideoChip {...h.seats} />)
    const settings = screen.getByRole('button', { name: zh['composer.settings'] })
    expect(settings.textContent).toContain('9:16')
    fireEvent.click(settings)
    expect(screen.getByRole('button', { name: '9:16' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '16:9' }))
    expect(settings.textContent).toContain('16:9')
    fireEvent.click(screen.getByRole('button', { name: zh['materials.add'] }))
    expect(h.seats.pickAttachments).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
    await h.submit()
    expect(h.send.mock.calls[0]?.[1]).toMatchObject({ aspectRatio: '16:9' })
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

  it('retains a duration that needs correction after choosing another resolution', async () => {
    const h = harness()
    h.store.actions.setDuration(15)
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['composer.settings'] }))
    fireEvent.change(screen.getByRole('combobox', { name: zh['composer.resolution'] }), { target: { value: '1080p' } })
    const duration = screen.getByRole('combobox', { name: zh['composer.duration'] })
    expect(duration.getAttribute('aria-invalid')).toBe('true')
    expect(h.store.getSnapshot().duration).toBe(15)
    expect(await h.submit()).toMatchObject({ kind: 'error' })
    expect(h.send).not.toHaveBeenCalled()
    fireEvent.change(duration, { target: { value: '7' } })
    expect(await h.submit()).toEqual({ kind: 'success' })
  })

  it('retains video materials when switching to an unsupported model', async () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    h.store.actions.setInputMode('video-reference')
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: /MiniMax H3/u }))
    expect(h.store.getSnapshot().inputMode).toBe('video-reference')
    expect(screen.getByRole('alert').textContent).toBe(zh['materials.unsupported'])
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

  it('keeps the fixed hat workflow separate from prompt templates', async () => {
    const h = harness()
    h.store.actions.setTemplate('lifestyle')
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh.title }))
    const workflow = screen.getByRole('combobox', { name: zh['parameters.workflow'] })
    expect(document.activeElement).toBe(workflow)
    fireEvent.change(workflow, { target: { value: 'hat-reference-v1' } })
    expect(await h.submit({ text: '' })).toEqual({ kind: 'success' })
    expect(h.remake).toHaveBeenCalledOnce()
    expect(h.send).not.toHaveBeenCalled()
    fireEvent.change(workflow, { target: { value: 'standard' } })
    expect(await h.submit()).toEqual({ kind: 'success' })
    expect(h.send).toHaveBeenCalledOnce()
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

  it('shows audio validation and video controls only in their respective material modes', () => {
    const h = harness()
    const view = render(<VideoDock useStore={h.seats.useStore} actions={h.seats.actions} t={t} model={videoModel('wan-3.0')} attachmentCount={0} />)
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

  it('parses audio counts and incomplete recorded arguments', () => {
    expect(videoDraftOf('{')).toBeNull()
    expect(videoDraftOf('null')).toBeNull()
    expect(audioReferences('https://example.com/a\nhttp://example.com/b', 2)).toHaveLength(2)
    expect(audioReferences('https://example.com/a\nhttp://example.com/b', 1)).toBeNull()
  })
})
