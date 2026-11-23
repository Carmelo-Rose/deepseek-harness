// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, DraftAttachmentId, InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { VideoChip, type VideoChipProps } from '../src/client/VideoChip.tsx'
import { VideoDock } from '../src/client/VideoDock.tsx'
import { VideoUsePrompt } from '../src/client/VideoUsePrompt.tsx'
import { VIDEO_TOOL_ID, audioReferences, createVideoStore, frameRoleDecision, videoDraftOf } from '../src/client/settings.ts'
import { zh } from '../src/client/locales.ts'
import { configuredVideoModels, videoModel } from '../../../media/tool-generate-video/src/models.ts'
import type { VideoModelCatalog } from '@deepseek-ai/dsh-tool-generate-video/types'

afterEach(cleanup)
const t = makeTranslate(zh)
const sid = SessionId('video-composer-test')
const unused = (): never => { throw new Error('unused framework seat') }
const input: InputState = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
const setDraft = vi.fn()
const removeAttachment = vi.fn()
const inputActions: InputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertText: () => false, insertQuote: () => false,
  setDraft, persistDraft: vi.fn(), addAttachments: () => true,
  removeAttachment, pruneAttachments: vi.fn(), submit: vi.fn(),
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

  it('writes Wan settings immediately when leaving MiniMax H3 and keeps materials', async () => {
    const h = harness()
    const reference = 'reference-image' as DraftAttachmentId
    h.store.actions.setAudioUrls('https://example.com/voice.mp3')
    h.store.actions.addReference(reference)
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('button', { name: /Wan 3.0/u }))
    expect(screen.queryByRole('button', { name: zh['models.apply'] })).toBeNull()
    expect(h.store.getSnapshot()).toMatchObject({
      model: 'wan-3.0', resolution: '720p', duration: 5, promptSkill: true,
      audioUrls: 'https://example.com/voice.mp3', referenceItems: [{ attachmentId: reference, n: 1 }],
    })
    expect(screen.getByRole('status').textContent).toContain('768p')
    expect(screen.getByRole('status').textContent).toContain('720p')
    expect(screen.getByRole('status').textContent).toContain(zh['models.promptSkillKept'])
    expect(h.send).not.toHaveBeenCalled()
    await h.submit()
    expect(h.send.mock.calls[0]?.[1]).toMatchObject({ model: 'wan-3.0', duration: 5, resolution: '720p' })
    expect(h.send.mock.calls[0]?.[1]).not.toHaveProperty('promptSkill')
  })

  it('keeps an already legal 480p duration boundary and clamps one or two seconds to three', () => {
    const h = harness()
    h.store.actions.setResolution('1080p')
    h.store.actions.setDuration(2)
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('button', { name: /Wan 3.0/u }))
    expect(screen.queryByRole('button', { name: zh['models.apply'] })).toBeNull()
    expect(h.store.getSnapshot()).toMatchObject({ model: 'wan-3.0', resolution: '1080p', duration: 3 })
    expect(screen.getByRole('status').textContent).toContain('1080p')
    expect(screen.getByRole('status').textContent).toContain('2 秒')
    expect(screen.getByRole('status').textContent).toContain('3 秒')
    expect(h.send).not.toHaveBeenCalled()
  })

  it('still asks before an incompatible switch from Wan back to MiniMax and restores prompt optimization', () => {
    const h = harness()
    h.store.actions.setModel(videoModel('wan-3.0'))
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['models.label'] }))
    fireEvent.click(screen.getByRole('button', { name: /MiniMax H3/u }))
    expect(h.store.getSnapshot().model).toBe('wan-3.0')
    fireEvent.click(screen.getByRole('button', { name: zh['models.apply'] }))
    expect(h.store.getSnapshot()).toMatchObject({ model: 'minimax-h3', promptSkill: true })
    expect(h.send).not.toHaveBeenCalled()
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
    fireEvent.click(screen.getByRole('button', { name: zh['composer.settings'] }))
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
    expect(await h.submit()).toEqual({ kind: 'error', text: zh['models.unavailable'] })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('shows audio validation and video controls only in their respective material modes', () => {
    const h = harness()
    const view = render(<VideoDock useStore={h.seats.useStore} actions={h.seats.actions} t={t} pickAttachments={vi.fn()} model={videoModel('wan-3.0')} />)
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
    const promptSetDraft = vi.fn()
    render(<VideoUsePrompt {...standard} inputActions={{ ...inputActions, setDraft: promptSetDraft }} prompt="商品展示" activate={activate} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: zh.handoff }))
    expect(promptSetDraft).toHaveBeenCalledWith('商品展示')
    expect(activate).toHaveBeenCalledOnce()
    expect(h.send).not.toHaveBeenCalled()
  })

  it('keeps the description and both material lists across mode changes and exit', () => {
    const h = harness()
    const reference = 'kept-reference' as DraftAttachmentId
    const first = 'kept-first' as DraftAttachmentId
    h.store.actions.addReference(reference)
    h.store.actions.setFrame('first', first)
    setDraft.mockClear()
    render(<VideoChip {...h.seats} />)
    fireEvent.click(screen.getByRole('button', { name: zh['materials.frames'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['materials.references'] }))
    expect(setDraft).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: zh['composer.close'] }))
    expect(h.focus.getSnapshot()).toBeNull()
    expect(h.store.getSnapshot()).toMatchObject({
      inputMode: 'references', referenceItems: [{ attachmentId: reference, n: 1 }], frameFirstId: first,
    })
    act(() => { h.activate() })
    expect(h.store.getSnapshot().referenceItems).toEqual([{ attachmentId: reference, n: 1 }])
    expect(h.store.getSnapshot().frameFirstId).toBe(first)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: zh['materials.references'], pressed: true }))
  })

  it('submits only the active mode’s bound attachments and omits the other mode', async () => {
    const h = harness()
    const reference = 'mode-reference' as DraftAttachmentId
    const first = 'mode-first' as DraftAttachmentId
    const last = 'mode-last' as DraftAttachmentId
    const loose = 'mode-loose' as DraftAttachmentId
    h.store.actions.addReference(reference)
    h.store.actions.setFrame('first', first)
    h.store.actions.setFrame('last', last)
    render(<VideoChip {...h.seats} />)
    await h.submit({ attachmentIds: [last, first, reference, loose] })
    expect(h.send.mock.calls[0]?.[0].attachmentIds).toEqual([reference, loose])
    h.send.mockClear()
    act(() => { h.store.actions.setInputMode('frames') })
    await h.submit({ attachmentIds: [last, first, reference, loose] })
    expect(h.send.mock.calls[0]?.[0].attachmentIds).toEqual([first, last, loose])
    expect(h.send.mock.calls[0]?.[2]).toMatchObject({ frameFirstId: first, frameLastId: last })
  })

  it('keeps saved frame roles and refuses to guess a pair that is not those ids', async () => {
    const h = harness()
    const first = 'role-first' as DraftAttachmentId
    const last = 'role-last' as DraftAttachmentId
    const looseA = 'role-loose-a' as DraftAttachmentId
    const looseB = 'role-loose-b' as DraftAttachmentId
    render(<VideoChip {...h.seats} />)
    act(() => { h.store.actions.setInputMode('frames') })
    setDraft.mockClear()
    removeAttachment.mockClear()

    act(() => {
      h.store.actions.setFrame('last', last)
    })
    expect(frameRoleDecision(h.store.getSnapshot(), [last, looseA])).toEqual({ ok: false, reason: 'roles' })
    expect(await h.submit({ text: '保留描述', draftText: '保留描述', attachmentIds: [last, looseA] })).toMatchObject({
      kind: 'error', text: zh['materials.framesRoles'],
    })
    expect(h.send).not.toHaveBeenCalled()
    expect(h.store.getSnapshot()).toMatchObject({ frameFirstId: null, frameLastId: last })

    act(() => {
      h.store.actions.clearFrame('last')
      h.store.actions.setFrame('first', first)
    })
    expect(frameRoleDecision(h.store.getSnapshot(), [first, looseA])).toEqual({ ok: false, reason: 'roles' })
    expect(await h.submit({ attachmentIds: [first, looseA] })).toMatchObject({ kind: 'error', text: zh['materials.framesRoles'] })
    expect(h.send).not.toHaveBeenCalled()
    expect(h.store.getSnapshot().frameFirstId).toBe(first)

    act(() => {
      h.store.actions.clearFrame('first')
    })
    expect(frameRoleDecision({ frameFirstId: null, frameLastId: null }, [looseA, looseB])).toEqual({ ok: false, reason: 'roles' })
    expect(await h.submit({ attachmentIds: [looseA, looseB] })).toMatchObject({ kind: 'error', text: zh['materials.framesRoles'] })
    expect(h.send).not.toHaveBeenCalled()

    act(() => {
      h.store.actions.setFrame('first', first)
      h.store.actions.setFrame('last', last)
    })
    expect(frameRoleDecision(h.store.getSnapshot(), [last, first])).toEqual({ ok: true, firstId: first, lastId: last })
    expect(frameRoleDecision(h.store.getSnapshot(), [first, last, looseA])).toEqual({ ok: false, reason: 'count' })
    expect(await h.submit({ attachmentIds: [last, first] })).toMatchObject({ kind: 'success' })
    expect(h.send).toHaveBeenCalledOnce()
    expect(h.send.mock.calls[0]?.[0].attachmentIds).toEqual([first, last])
    expect(h.send.mock.calls[0]?.[2]).toMatchObject({ frameFirstId: first, frameLastId: last })
    expect(h.store.getSnapshot()).toMatchObject({ frameFirstId: first, frameLastId: last })
    expect(setDraft).not.toHaveBeenCalled()
    expect(removeAttachment).not.toHaveBeenCalled()
  })

  it('parses audio counts and incomplete recorded arguments', () => {
    expect(videoDraftOf('{')).toBeNull()
    expect(videoDraftOf('null')).toBeNull()
    expect(audioReferences('https://example.com/a\nhttp://example.com/b', 2)).toHaveLength(2)
    expect(audioReferences('https://example.com/a\nhttp://example.com/b', 1)).toBeNull()
  })
})
