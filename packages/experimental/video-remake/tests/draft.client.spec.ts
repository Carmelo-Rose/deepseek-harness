// @vitest-environment jsdom
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ComposerAttachment, DraftAttachmentId, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, expect, it, vi } from 'vitest'
import { createRemakeDraft } from '../src/client/draft.ts'
import { zh } from '../src/client/locales.ts'
import type { RemakeLibraryAsset } from '../src/client/library-bridge.ts'

afterEach(() => { vi.unstubAllGlobals() })

function videoAsset(id: string): RemakeLibraryAsset {
  return { id, sourceId: 'local', kind: 'video', role: 'footage', name: `${id}.mp4`, version: '1',
    favorite: true, pinnedSubject: false, tags: [], createdAt: 1, updatedAt: 1, storage: { kind: 'local' } }
}

function videoFile(name: string): File {
  return new File(['video'], name, { type: 'video/mp4' })
}

function draftBench(fetchVideo: (asset: RemakeLibraryAsset, signal?: AbortSignal) => Promise<File>) {
  const sessionId = SessionId('video-remake-draft-test')
  const binding = { sessionId } as SessionBinding
  Object.assign(binding, { ctx: {}, session: { getSnapshot: () => ({ subagent: null }) } })
  const focus = createSnapshotStore<string | null>(null)
  const inputState = createSnapshotStore<InputState>({ draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] })
  const input = {
    state: inputState,
    get draftSnapshot() { return inputState.getSnapshot().draft },
    setDraft: (draft: string) => { inputState.set({ ...inputState.getSnapshot(), draft }) },
    addAttachments: (ids: readonly DraftAttachmentId[]) => {
      inputState.set({ ...inputState.getSnapshot(), attachmentIds: [...inputState.getSnapshot().attachmentIds, ...ids] })
      return true
    },
    removeAttachment: (id: DraftAttachmentId) => {
      inputState.set({ ...inputState.getSnapshot(), attachmentIds: inputState.getSnapshot().attachmentIds.filter(item => item !== id) })
    },
  }
  let sequence = 0
  const release = vi.fn()
  const conversation = {
    toolFocus: { storeFor: () => focus, set: (_id: typeof sessionId, value: string | null) => { focus.set(value) } },
    toolPlaceholder: { storeFor: () => createSnapshotStore<string | null>(null), set: () => undefined },
    input: { for: () => input },
    createDrafts: (_id: typeof sessionId, files: readonly File[]): ComposerAttachment[] => files.map(file => ({
      kind: 'file', id: `attachment-${String(++sequence)}` as DraftAttachmentId, file,
    })),
    resolveDraftAttachments: () => [],
    releaseDraftAttachment: release,
    releaseDraftAttachments: () => undefined,
    registerSubmitInterceptor: () => () => undefined,
  }
  const ctx = Object.assign({} as Context, { sessions: { binding: () => binding }, conversation })
  const draft = createRemakeDraft(ctx, binding, makeTranslate(zh), undefined, fetchVideo)
  expect(draft.openRemake(() => undefined)).toBe(true)
  expect(draft.select('both')).toBe(true)
  return { draft, inputState, release }
}

it('does not submit the previous source after a replacement download fails', async () => {
  const a = videoFile('A.mp4')
  const b = videoFile('B.mp4')
  const fetchVideo = vi.fn<(asset: RemakeLibraryAsset, signal?: AbortSignal) => Promise<File>>()
    .mockResolvedValueOnce(a).mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce(b)
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({ stage: 'pending' }) }))
  vi.stubGlobal('fetch', fetch)
  const { draft, inputState } = draftBench(fetchVideo)
  const product = new File(['product'], 'product.png', { type: 'image/png' })
  const person = new File(['person'], 'person.png', { type: 'image/png' })
  try {
    await draft.pickVideo(videoAsset('A'))
    expect(draft.replace('product', [product])).toBe(true)
    expect(draft.replace('person', [person])).toBe(true)
    await draft.pickVideo(videoAsset('B'))
    expect(draft.state.getSnapshot().submitError).toBe(zh.studioVideoFailed)
    expect(draft.state.getSnapshot().materials.map(item => item.file)).toEqual([product, person])
    expect(inputState.getSnapshot().attachmentIds).toHaveLength(2)
    expect((await draft.submit('')).kind).toBe('error')
    expect(fetch).not.toHaveBeenCalled()
    await draft.pickVideo(videoAsset('B'))
    expect((await draft.submit('')).kind).toBe('success')
    const request = fetch.mock.calls[0]?.[1] as RequestInit
    const body: unknown = JSON.parse(request.body as string)
    expect(body).toMatchObject({ files: [{ name: 'B.mp4' }, { name: 'product.png' }, { name: 'person.png' }] })
  } finally {
    draft.dispose()
  }
})

it('ignores a late failed download after a manual source replacement', async () => {
  let rejectDownload!: (reason: Error) => void
  const fetchVideo = vi.fn((_asset: RemakeLibraryAsset, _signal?: AbortSignal) =>
    new Promise<File>((_resolve, reject) => { rejectDownload = reject }))
  const { draft } = draftBench(fetchVideo)
  const manual = videoFile('manual.mp4')
  try {
    const pending = draft.pickVideo(videoAsset('B'))
    expect(draft.replace('source', [manual])).toBe(true)
    rejectDownload(new Error('late failure'))
    await pending
    expect(draft.state.getSnapshot().materials.map(item => item.file)).toEqual([manual])
    expect(draft.state.getSnapshot().submitError).toBeUndefined()
    expect(fetchVideo.mock.calls[0]?.[1]?.aborted).toBe(true)
  } finally {
    draft.dispose()
  }
})
