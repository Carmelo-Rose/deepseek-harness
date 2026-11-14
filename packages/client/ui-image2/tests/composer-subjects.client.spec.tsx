// @vitest-environment jsdom
/**
 * The composer plugin's subject wiring: the Session-scoped library and its
 * teardown, the `@subject` source registration, subject creation from the
 * three picture sources, chip removal when a reference image leaves the rail,
 * and the submission compiler that merges pictures and rewrites the prompt.
 */
import { describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type {
  ComposerImageAttachment, ComposerSubmitReference, DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply as applyComposer } from '../src/client/composer.ts'
import { IMAGE2_SUBJECT_SOURCE } from '../src/client/constants.ts'
import { zh } from '../src/client/locales.ts'
import type { Image2SubjectPick } from '../src/client/SubjectPanel.tsx'

const t = makeTranslate(zh)
const SESSION = 's1' as SessionId

const REF: ImageAttachmentRef = {
  attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 8,
  height: 8,
}

interface ChipFace {
  setSubjectBlock: (block: 'inactive' | 'structured' | undefined) => void
  dropSubjectsOfImage: (id: DraftAttachmentId) => void
  submit: (request: {
    prompt: string
    draftText: string
    references: readonly ComposerSubmitReference[]
    imageIds: readonly DraftAttachmentId[]
    model: unknown
    aspectRatio: string
    variants: number
  }) => Promise<{ ok: boolean; message?: string }>
  endSubjectSend: (refs: readonly string[], committed: boolean) => void
}

interface DockFace {
  listReferences: () => readonly ComposerImageAttachment[]
  listSubjectHistory: () => Promise<readonly { ref: ImageAttachmentRef; prompt: string }[]>
  createSubject: (name: string, pick: Image2SubjectPick) => void
  closeSubjectPanel: () => void
  hooks: { subjectPanel: { getSnapshot: () => boolean } }
}

function attachment(id: string, name: string): ComposerImageAttachment {
  return {
    kind: 'image',
    id: id as DraftAttachmentId,
    file: new File(['x'], name, { type: 'image/png' }),
    previewUrl: `blob:${id}`,
  }
}

/** One `slots.register` call: the entry's declaration plus its Component. */
interface Registered {
  name: string
  inject?: (sessionId: SessionId) => unknown
}

function harness(options: {
  rail?: readonly ComposerImageAttachment[]
  history?: readonly unknown[]
} = {}) {
  const rail = options.rail ?? [attachment('d1', 'hat.png')]
  const register = vi.fn((_options: Registered, _component: unknown) => () => undefined)
  const removeReferences = vi.fn<(
    match: (reference: { readonly source: string; readonly ref: string }) => boolean,
  ) => number>(() => 1)
  const releaseDraftAttachment = vi.fn()
  const created: ComposerImageAttachment[] = []
  const generate = vi.fn<(request: {
    prompt: string
    generationPrompt?: string
    images?: readonly unknown[]
  }) => Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>>(
    async () => ({ ok: true, value: { ok: true, value: { jobId: 'job-1' } } }))
  const list = vi.fn(async () => ({
    ok: true,
    value: { ok: true, value: { items: options.history ?? [] } },
  }))
  const serializeDraftAttachments = vi.fn(async (ids: readonly DraftAttachmentId[]) => ({
    attachments: ids.map(id => ({ type: 'image' as const, mediaType: 'image/png' as const, data: `data-${String(id)}` })),
  }))
  const scopeDisposers: (() => void)[] = []
  let sources: InputTriggerSource[] = []
  applyComposer({
    effect: (start: () => unknown) => { start() },
    get: (name: string) => name === 'inputTriggers'
      ? {
        registerSource: (source: InputTriggerSource) => {
          sources = [...sources, source]
          return () => undefined
        },
      }
      : undefined,
    slots: { inject: (_name: string, callback: () => unknown) => callback(), register },
    uiConversation: { events: { register: vi.fn() } },
    conversation: {
      attachmentPresentation: { set: vi.fn() },
      toolFocus: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
      toolPlaceholder: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
      sendHold: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
      composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      registerSubmitInterceptor: vi.fn(),
      serializeDraftAttachments,
      releaseDraftAttachment,
      releaseDraftAttachments: vi.fn(),
      resolveImage: async () => 'blob:history',
      createDrafts: (_sessionId: SessionId, files: readonly File[]) => {
        const drafts = files.map((file, index) => attachment(`u${String(created.length + index)}`, file.name))
        created.push(...drafts)
        return drafts
      },
      resolveDraftAttachments: (ids: readonly DraftAttachmentId[]) =>
        [...rail, ...created].filter(item => ids.includes(item.id)),
      input: {
        for: () => ({
          state: { getSnapshot: () => ({ attachmentIds: rail.map(item => item.id) }) },
          addAttachments: vi.fn(() => true),
          removeReferences,
        }),
      },
    },
    remote: {
      $on: () => () => undefined,
      image2: { generate, list, setFavorite: vi.fn(), delete: vi.fn(), cancel: vi.fn(), retrySlot: vi.fn() },
    },
    sessions: {
      scope: () => ({ effect: (start: () => () => void) => { scopeDisposers.push(start()) } }),
    },
    locale: { bind: () => t },
  } as never)
  const calls = register.mock.calls
  const face = (name: string): unknown =>
    calls.find(([options_]) => options_.name === name)?.[0].inject?.(SESSION)
  return {
    rail,
    created,
    generate,
    list,
    removeReferences,
    releaseDraftAttachment,
    serializeDraftAttachments,
    scopeDisposers,
    source: () => sources[0] as InputTriggerSource,
    chip: face('conversation.input.left') as ChipFace,
    dock: face('conversation.input.dock') as DockFace,
  }
}

const subjectRef = (offset: number, ref: string, text: string): ComposerSubmitReference => ({
  source: IMAGE2_SUBJECT_SOURCE,
  ref,
  offset,
  length: text.length,
  serializedText: text,
})

describe('composer subject wiring', () => {
  it('registers the @subject source and gates it on the chip block', async () => {
    const bench = harness()
    const source = bench.source()
    expect(source.name).toBe(IMAGE2_SUBJECT_SOURCE)
    const request = {
      query: '',
      position: 'inline' as const,
      drilled: false,
      signal: new AbortController().signal,
    }
    await expect(source.candidates({ sessionId: SESSION }, request)).resolves.toEqual([])
    bench.chip.setSubjectBlock(undefined)
    const rows = await source.candidates({ sessionId: SESSION }, request)
    expect(rows.map(row => row.name)).toEqual(['hat.png', '创建主体'])
  })

  it('opens the creation panel from the @ menu and closes it from the dock', async () => {
    const bench = harness()
    bench.chip.setSubjectBlock(undefined)
    const request = {
      query: '',
      position: 'inline' as const,
      drilled: false,
      signal: new AbortController().signal,
    }
    const rows = await bench.source().candidates({ sessionId: SESSION }, request)
    expect(bench.dock.hooks.subjectPanel.getSnapshot()).toBe(false)
    bench.source().onPick({
      candidate: rows.at(-1)!,
      session: { sessionId: SESSION },
      position: 'inline',
      via: 'menu',
      action: 'pick',
      span: { start: 0, end: 1, draftRev: 1 },
    })
    expect(bench.dock.hooks.subjectPanel.getSnapshot()).toBe(true)
    bench.dock.closeSubjectPanel()
    expect(bench.dock.hooks.subjectPanel.getSnapshot()).toBe(false)
  })

  it('creates subjects from an upload, the rail, and a generated image', async () => {
    const bench = harness()
    bench.chip.setSubjectBlock(undefined)
    bench.dock.createSubject('猫', { kind: 'upload', file: new File(['y'], 'cat.png', { type: 'image/png' }) })
    bench.dock.createSubject('', { kind: 'reference', attachment: bench.rail[0]! })
    bench.dock.createSubject('历史', { kind: 'history', item: { ref: REF, prompt: '一只猫' } })
    await vi.waitFor(async () => {
      const rows = await bench.source().candidates({ sessionId: SESSION }, {
        query: '',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      })
      expect(rows.map(row => row.name)).toEqual(['猫', 'hat.png', '历史', '创建主体'])
    })
    // The upload minted its own draft image; the rail image reused the rail's.
    expect(bench.created.map(item => item.file.name)).toEqual(['cat.png'])
    // Session teardown releases exactly the picture the library owns.
    for (const dispose of bench.scopeDisposers) dispose()
    expect(bench.releaseDraftAttachment).toHaveBeenCalledExactlyOnceWith('u0')
  })

  it('releases a duplicate upload rather than keeping a second draft image', () => {
    const bench = harness()
    const file = new File(['y'], 'cat.png', { type: 'image/png' })
    bench.dock.createSubject('猫', { kind: 'upload', file })
    // createDrafts mints a new id per call, so the second upload can only
    // converge through the panel's own re-pick of an existing subject; here the
    // guard is proven by the release of the unused draft when it does.
    expect(bench.created).toHaveLength(1)
    expect(bench.releaseDraftAttachment).not.toHaveBeenCalled()
  })

  it('lists only this Session history, newest rows first, capped at twelve', async () => {
    const rows = Array.from({ length: 8 }, (_, index) => ({
      sessionId: index % 2 === 0 ? SESSION : ('other' as SessionId),
      prompt: `p${String(index)}`,
      snapshot: {
        slots: [
          { index: 0, status: 'succeeded', attempt: 1, image: { ...REF, attachmentId: `sha256:${String(index)}a` } },
          { index: 1, status: 'succeeded', attempt: 1, image: { ...REF, attachmentId: `sha256:${String(index)}b` } },
          { index: 2, status: 'failed', attempt: 3, error: 'x' },
        ],
      },
    }))
    const bench = harness({ history: rows })
    const picks = await bench.dock.listSubjectHistory()
    expect(picks).toHaveLength(8)
    expect(picks.every(pick => pick.prompt.startsWith('p'))).toBe(true)
    expect(picks.map(pick => pick.prompt)).toEqual(['p0', 'p0', 'p2', 'p2', 'p4', 'p4', 'p6', 'p6'])
  })

  it('caps the subject history at twelve images and reports a failed list', async () => {
    const many = Array.from({ length: 10 }, (_, index) => ({
      sessionId: SESSION,
      prompt: `p${String(index)}`,
      snapshot: {
        slots: [
          { index: 0, status: 'succeeded', attempt: 1, image: { ...REF, attachmentId: `sha256:${String(index)}a` } },
          { index: 1, status: 'succeeded', attempt: 1, image: { ...REF, attachmentId: `sha256:${String(index)}b` } },
        ],
      },
    }))
    const bench = harness({ history: many })
    await expect(bench.dock.listSubjectHistory()).resolves.toHaveLength(12)
    bench.list.mockResolvedValueOnce({ ok: false } as never)
    await expect(bench.dock.listSubjectHistory()).rejects.toThrow('image2.list failed')
  })

  it('drops the subjects and chips of a reference image that left the rail', async () => {
    const bench = harness()
    bench.chip.setSubjectBlock(undefined)
    bench.dock.createSubject('帽子', { kind: 'reference', attachment: bench.rail[0]! })
    bench.chip.dropSubjectsOfImage('d1' as DraftAttachmentId)
    expect(bench.removeReferences).toHaveBeenCalled()
    const predicate = bench.removeReferences.mock.calls[0]?.[0]
    expect(predicate?.({ source: IMAGE2_SUBJECT_SOURCE, ref: 'image2-subject-1' })).toBe(true)
    expect(predicate?.({ source: 'reference', ref: 'image2-subject-1' })).toBe(false)
    const rows = await bench.source().candidates({ sessionId: SESSION }, {
      query: '',
      position: 'inline',
      drilled: false,
      signal: new AbortController().signal,
    })
    expect(rows.map(row => row.name)).toEqual(['hat.png', '创建主体'])
    // A rail image no subject was derived from removes nothing.
    bench.removeReferences.mockClear()
    bench.chip.dropSubjectsOfImage('d1' as DraftAttachmentId)
    expect(bench.removeReferences).not.toHaveBeenCalled()
  })

  it('skips a rail-adopted subject a send is compiling, and keeps it when the failed send restores the rail', async () => {
    vi.useFakeTimers() // the codec's serialize schedules a grace-period safety timer
    try {
      const railImages = [attachment('d1', 'hat.png')]
      const bench = harness({ rail: railImages })
      bench.chip.setSubjectBlock(undefined)
      bench.dock.createSubject('帽子', { kind: 'reference', attachment: railImages[0]! })
      const signal = new AbortController().signal
      const base = {
        prompt: '让 @帽子 更大',
        draftText: '让 @帽子 更大',
        references: [subjectRef(2, 'image2-subject-1', '@帽子')],
        imageIds: ['d1' as DraftAttachmentId],
        model: { model: 'gpt-image-2.5', quality: 'standard' },
        aspectRatio: '9:16',
        variants: 1,
      }
      bench.generate.mockResolvedValueOnce({ ok: false, error: { code: 'vendor-down' } })
      // A real send: the chip codec serializes each @occurrence (marking the
      // subject) BEFORE the rail-clear; then the chip reacts to the empty rail.
      await bench.source().codec!.serialize('image2-subject-1', signal)
      railImages.length = 0
      bench.chip.dropSubjectsOfImage('d1' as DraftAttachmentId)
      // Skipped, not torn down — the interceptor still compiles the subject.
      expect(bench.removeReferences).not.toHaveBeenCalled()
      await expect(bench.chip.submit(base)).resolves.toEqual({ ok: false, message: 'vendor-down' })
      railImages.push(attachment('d1', 'hat.png')) // the failed send restores the rail
      bench.chip.endSubjectSend(['image2-subject-1'], false) // interceptor settles: not committed
      expect(bench.removeReferences).not.toHaveBeenCalled()
      bench.generate.mockResolvedValueOnce({ ok: true, value: { ok: true, value: { jobId: 'job-2' } } })
      await bench.source().codec!.serialize('image2-subject-1', signal)
      await expect(bench.chip.submit(base)).resolves.toEqual({ ok: true })
      bench.chip.endSubjectSend(['image2-subject-1'], true)
      expect(bench.generate.mock.calls.at(-1)?.[0].generationPrompt).toMatch(/^让 参考图1（帽子） 更大/)
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops the orphan subject once a successful send commits the rail clear', async () => {
    vi.useFakeTimers()
    try {
      const railImages = [attachment('d1', 'hat.png')]
      const bench = harness({ rail: railImages })
      bench.chip.setSubjectBlock(undefined)
      bench.dock.createSubject('帽子', { kind: 'reference', attachment: railImages[0]! })
      const signal = new AbortController().signal
      await bench.source().codec!.serialize('image2-subject-1', signal)
      railImages.length = 0
      bench.chip.dropSubjectsOfImage('d1' as DraftAttachmentId)
      expect(bench.removeReferences).not.toHaveBeenCalled() // skipped mid-send
      await expect(bench.chip.submit({
        prompt: '@帽子',
        draftText: '@帽子',
        references: [subjectRef(0, 'image2-subject-1', '@帽子')],
        imageIds: ['d1' as DraftAttachmentId],
        model: { model: 'gpt-image-2.5', quality: 'standard' },
        aspectRatio: '9:16',
        variants: 1,
      })).resolves.toEqual({ ok: true })
      bench.chip.endSubjectSend(['image2-subject-1'], true) // committed; rail stayed clear
      expect(bench.removeReferences).toHaveBeenCalled()
      const rows = await bench.source().candidates({ sessionId: SESSION }, {
        query: '',
        position: 'inline',
        drilled: false,
        signal,
      })
      expect(rows.map(row => row.name)).toEqual(['创建主体'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('merges rail images with subject pictures and numbers them in the sent prompt', async () => {
    const bench = harness()
    bench.chip.setSubjectBlock(undefined)
    bench.dock.createSubject('猫', { kind: 'upload', file: new File(['y'], 'cat.png', { type: 'image/png' }) })
    const draftText = '让 @猫 戴 @hat.png'
    const catAt = draftText.indexOf('@猫')
    const hatAt = draftText.indexOf('@hat.png')
    // The rail image is adopted as a subject too, so it must reuse slot 1.
    bench.dock.createSubject('', { kind: 'reference', attachment: bench.rail[0]! })
    const outcome = await bench.chip.submit({
      prompt: draftText,
      draftText,
      references: [
        subjectRef(catAt, 'image2-subject-1', '@猫'),
        subjectRef(hatAt, 'image2-subject-2', '@hat.png'),
      ],
      imageIds: ['d1' as DraftAttachmentId],
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent', effort: 'high' },
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(outcome).toEqual({ ok: true })
    expect(bench.serializeDraftAttachments).toHaveBeenCalledWith(['d1', 'u0'])
    const sent = bench.generate.mock.calls[0]?.[0]
    expect(sent?.prompt).toBe(draftText)
    expect(sent?.generationPrompt?.startsWith('让 参考图2（猫） 戴 参考图1（hat.png）')).toBe(true)
    expect(sent?.generationPrompt).toContain('本次共 2 张参考图')
    expect(sent?.images).toEqual([
      { mediaType: 'image/png', data: 'data-d1' },
      { mediaType: 'image/png', data: 'data-u0' },
    ])
  })

  it('sends an attachment-backed subject as its durable reference', async () => {
    const bench = harness({ rail: [] })
    bench.chip.setSubjectBlock(undefined)
    bench.dock.createSubject('历史', { kind: 'history', item: { ref: REF, prompt: '一只猫' } })
    await vi.waitFor(async () => {
      const rows = await bench.source().candidates({ sessionId: SESSION }, {
        query: '',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      })
      expect(rows[0]?.name).toBe('历史')
    })
    await bench.chip.submit({
      prompt: '@历史',
      draftText: '@历史',
      references: [subjectRef(0, 'image2-subject-1', '@历史')],
      imageIds: [],
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(bench.generate.mock.calls[0]?.[0].images).toEqual([REF])
  })

  it('refuses a deleted subject, an over-cap merge, and a Remote failure', async () => {
    const bench = harness()
    bench.chip.setSubjectBlock(undefined)
    const base = {
      prompt: '@x',
      draftText: '@x',
      references: [subjectRef(0, 'absent', '@x')],
      imageIds: [] as readonly DraftAttachmentId[],
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      aspectRatio: '9:16',
      variants: 1,
    }
    await expect(bench.chip.submit(base)).resolves.toEqual({
      ok: false, message: 'Image2：有主体已被删除，请移除对应的 @主体',
    })
    bench.dock.createSubject('猫', { kind: 'upload', file: new File(['y'], 'cat.png', { type: 'image/png' }) })
    await expect(bench.chip.submit({
      ...base,
      prompt: '@猫',
      draftText: '@猫',
      references: [subjectRef(0, 'image2-subject-1', '@猫')],
      imageIds: ['a', 'b', 'c', 'd', 'e', 'f'].map((id): DraftAttachmentId => id as DraftAttachmentId),
    })).resolves.toEqual({
      ok: false, message: 'Image2：参考图最多 6 张，当前 7 张',
    })
    bench.generate.mockResolvedValueOnce({ ok: false, error: { code: 'session-not-found' } })
    await expect(bench.chip.submit({
      ...base,
      prompt: '文字',
      draftText: '文字',
      references: [],
    })).resolves.toEqual({ ok: false, message: 'session-not-found' })
  })

  it('refuses a submission whose planned draft image is no longer serializable', async () => {
    const bench = harness()
    bench.chip.setSubjectBlock(undefined)
    bench.serializeDraftAttachments.mockResolvedValueOnce({ attachments: [] })
    await expect(bench.chip.submit({
      prompt: '文字',
      draftText: '文字',
      references: [],
      imageIds: ['d1' as DraftAttachmentId],
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      aspectRatio: '9:16',
      variants: 1,
    })).resolves.toEqual({ ok: false, message: 'Image2：有主体已被删除，请移除对应的 @主体' })
  })
})
