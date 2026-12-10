// @vitest-environment jsdom
/**
 * Edit again fills the composer from one history row and does not send.
 * History reuse calls the same function.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Image2HistoryItem, Image2InspirationUse, Image2JobId, Image2SavedTemplateId } from '@deepseek-ai/dsh-image2-mode/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply as applyComposer } from '../src/client/composer.ts'
import { zh } from '../src/client/locales.ts'
import {
  image2ComposerOccupied,   refillImage2Composer, type Image2ComposerOccupancy, type Image2RefillDeps,
  type Image2RefillDraft, type Image2RefillSettings,
} from '../src/client/reedit.ts'
import { createImage2Store } from '../src/client/stores.ts'

const t = makeTranslate(zh)
const JOB = 'job-1' as Image2JobId
const SID = 's1' as SessionId

const image = (id: string): ImageAttachmentRef => ({
  attachmentId: id as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 4,
  width: 8,
  height: 8,
})

const row = (over: Partial<Image2HistoryItem> = {}): Image2HistoryItem => ({
  jobId: JOB,
  createdAt: 1,
  sessionId: SID,
  prompt: '原提示',
  generationPrompt: '编译后的提示',
  model: { model: 'gpt-image-2.5', quality: 'standard' },
  aspectRatio: '1:1',
  variants: 4,
  includeReferenceModels: true,
  referenceModels: ['gpt-image-2'],
  snapshot: { slots: [], succeeded: 0, failed: 0, stopped: false, model: 'gpt-image-2.5' },
  references: [image('sha256:a'), image('sha256:b')],
  inspiration: { id: 'tpl-design-to-photo', origin: 'builtin', name: '设计稿转实拍' },
  favorite: false,
  ...over,
})

interface Harness {
  deps: Image2RefillDeps
  store: ReturnType<ReturnType<typeof createImage2Store>['create']>
  attached: ImageAttachmentRef[]
  generate: ReturnType<typeof vi.fn>
  focused: { value: boolean }
  notices: { kind: string; count?: number }[]
  drafts: (string | Image2RefillDraft)[]
  log: string[]
  composer: Image2ComposerOccupancy
}

function harness(
  item: Image2HistoryItem | undefined,
  composer: Image2ComposerOccupancy,
  over: { subjectNamed?: Image2RefillDeps['subjectNamed'] } = {},
): Harness {
  const store = createImage2Store().create(`reedit-${String(Math.random())}`)
  const before = store.getSnapshot()
  const attached: ImageAttachmentRef[] = []
  const notices: { kind: string; count?: number }[] = []
  const drafts: (string | Image2RefillDraft)[] = []
  const log: string[] = []
  const generate = vi.fn()
  const focused = { value: false }
  const deps: Image2RefillDeps = {
    loadItem: async (jobId) => {
      expect(jobId).toBe(JOB)
      return item
    },
    readComposer: () => composer,
    clearComposer: () => { log.push('clear') },
    setDraft: (draft) => {
      drafts.push(draft)
      log.push(`draft:${typeof draft === 'string' ? draft : draft.text}`)
    },
    restore: (next) => {
      log.push('restore')
      store.actions.restore(next)
    },
    attachReference: async (ref) => {
      if (ref.attachmentId === 'sha256:bad') throw new Error('resolveImage failed')
      attached.push(ref)
    },
    focus: () => { focused.value = true },
    templateAvailable: async (use: Image2InspirationUse) => use.id !== 'saved-gone' && use.id !== 'builtin-gone',
    subjectNamed: over.subjectNamed ?? (() => undefined),
    notify: (notice) => { notices.push(notice) },
  }
  void before
  return { deps, store, attached, generate, focused, notices, drafts, log, composer }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('refillImage2Composer', () => {
  it('fills an empty composer from the history row and does not send', async () => {
    const item = row()
    const env = harness(item, { draft: '', attachmentIds: [], toolFocus: null })
    const result = await refillImage2Composer(JOB, env.deps)
    expect(result).toEqual({ kind: 'filled', skippedReferences: 0 })
    expect(env.log).toEqual(['restore', 'draft:原提示'])
    expect(env.log.join(' ')).not.toContain('编译后的提示')
    expect(env.attached.map(ref => ref.attachmentId)).toEqual(['sha256:a', 'sha256:b'])
    expect(env.store.getSnapshot()).toMatchObject({
      templateId: 'tpl-design-to-photo',
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
      aspectRatio: '1:1',
      variants: 4,
      includeReferenceModels: true,
      referenceModels: ['gpt-image-2'],
    })
    expect(env.focused.value).toBe(true)
    expect(env.generate).not.toHaveBeenCalled()
    expect(env.notices).toEqual([])
    expect(image2ComposerOccupied({ draft: '  ', attachmentIds: [], toolFocus: 'image2' })).toBe(false)
  })

  it('restores every source image of an each-image row and keeps the count menu on a menu value', async () => {
    const item = row({
      prompt: '换不同的背景',
      generationPrompt: '换不同的背景',
      variants: 3,
      eachImage: true,
      includeReferenceModels: false,
      references: [image('sha256:a'), image('sha256:b'), image('sha256:c')],
    })
    const env = harness(item, { draft: '', attachmentIds: [], toolFocus: null })
    expect(await refillImage2Composer(JOB, env.deps)).toEqual({ kind: 'filled', skippedReferences: 0 })
    expect(env.attached.map(ref => ref.attachmentId)).toEqual(['sha256:a', 'sha256:b', 'sha256:c'])
    expect(env.store.getSnapshot()).toMatchObject({ variants: 1 })
    expect(env.generate).not.toHaveBeenCalled()
  })

  it('asks before replacing a draft, attachments, or another tool, and cancel writes nothing', async () => {
    const item = row()
    const cases: Image2ComposerOccupancy[] = [
      { draft: '未发送', attachmentIds: [], toolFocus: 'image2' },
      { draft: '', attachmentIds: ['draft-1'], toolFocus: null },
      { draft: '', attachmentIds: [], toolFocus: 'video' },
    ]
    for (const composer of cases) {
      const env = harness(item, composer)
      const snapshot = env.store.getSnapshot()
      await expect(refillImage2Composer(JOB, env.deps)).resolves.toEqual({ kind: 'needs-confirm' })
      expect(env.log).toEqual([])
      expect(env.attached).toEqual([])
      expect(env.focused.value).toBe(false)
      expect(env.store.getSnapshot()).toEqual(snapshot)
      expect(env.generate).not.toHaveBeenCalled()
    }
  })

  it('clears an occupied composer only after replace is confirmed', async () => {
    const env = harness(row(), { draft: '未发送', attachmentIds: ['draft-1'], toolFocus: 'video' })
    const result = await refillImage2Composer(JOB, env.deps, { replace: true })
    expect(result.kind).toBe('filled')
    expect(env.log[0]).toBe('clear')
    expect(env.log).toContain('draft:原提示')
    expect(env.attached).toHaveLength(2)
  })

  it('skips a reference resolveImage cannot read and still fills the rest', async () => {
    const env = harness(row({ references: [image('sha256:a'), image('sha256:bad')] }), {
      draft: '', attachmentIds: [], toolFocus: 'image2',
    })
    const result = await refillImage2Composer(JOB, env.deps)
    expect(result).toEqual({ kind: 'filled', skippedReferences: 1 })
    expect(env.attached.map(ref => ref.attachmentId)).toEqual(['sha256:a'])
    expect(env.notices).toEqual([{ kind: 'skipped', count: 1 }])
    expect(env.log).toContain('draft:原提示')
  })

  it('reports a deleted history row and leaves the composer unchanged', async () => {
    const env = harness(undefined, { draft: '留下', attachmentIds: ['draft-1'], toolFocus: 'video' })
    const snapshot = env.store.getSnapshot()
    await expect(refillImage2Composer(JOB, env.deps, { replace: true })).resolves.toEqual({ kind: 'missing' })
    expect(env.notices).toEqual([{ kind: 'missing' }])
    expect(env.log).toEqual([])
    expect(env.store.getSnapshot()).toEqual(snapshot)
    expect(env.focused.value).toBe(false)
  })

  it('drops a deleted saved template and still fills the prompt and references', async () => {
    const { includeReferenceModels: _include, referenceModels: _models, ...bare } = row({
      inspiration: { id: 'saved-gone', origin: 'saved' },
    })
    const env = harness(bare, { draft: '', attachmentIds: [], toolFocus: null })
    await refillImage2Composer(JOB, env.deps)
    expect(env.store.getSnapshot()).toMatchObject({
      templateId: null,
      includeReferenceModels: false,
      referenceModels: null,
    })
    expect(env.log).toContain('draft:原提示')
    expect(env.attached).toHaveLength(2)
  })

  it('leaves the template unset when the recorded built-in id is gone', async () => {
    const env = harness(row({ inspiration: { id: 'builtin-gone', origin: 'builtin' }, references: [] }), {
      draft: '', attachmentIds: [], toolFocus: null,
    })
    await refillImage2Composer(JOB, env.deps)
    expect(env.store.getSnapshot().templateId).toBeNull()
    expect(env.attached).toEqual([])
  })

  it('restores a live @subject as a chip and rewrites a deleted one as plain text', async () => {
    const prompt = '看 @猫 ，再看 @狗'
    const item = row({
      prompt,
      generationPrompt: '看 参考图2（猫） ，再看 参考图3（狗）',
      references: [image('sha256:rail'), image('sha256:cat'), image('sha256:dog')],
    })
    const env = harness(item, { draft: '', attachmentIds: [], toolFocus: null }, {
      subjectNamed: name => name === '猫'
        ? { id: 'sub-cat', name: '猫', thumbnailUrl: 'blob:cat' }
        : undefined,
    })
    const chip = {
      source: 'image2-subject',
      ref: 'sub-cat',
      offset: prompt.indexOf('@猫'),
      length: '@猫'.length,
      label: '猫',
      clipboardText: '@猫',
      thumbnailUrl: 'blob:cat',
    }
    const again = await refillImage2Composer(JOB, env.deps)
    const reuse = await refillImage2Composer(JOB, env.deps)
    expect(again).toEqual({ kind: 'filled', skippedReferences: 0 })
    expect(reuse).toEqual(again)
    expect(env.drafts).toEqual([
      { text: prompt, references: [chip] },
      { text: prompt, references: [chip] },
    ])
    expect(env.attached.map(ref => ref.attachmentId)).toEqual([
      'sha256:rail', 'sha256:dog', 'sha256:rail', 'sha256:dog',
    ])
    expect(env.notices).toEqual([{ kind: 'subjects', count: 1 }, { kind: 'subjects', count: 1 }])
    expect(prompt.slice(chip.offset, chip.offset + chip.length)).toBe('@猫')
  })

  it('places an English mention after a per-slot master prefix', async () => {
    const prompt = '@cat and @dog'
    const item = row({
      prompt,
      generationPrompt: 'reference image 2 (cat) and reference image 3 (dog)',
      slotMasterCount: 4,
      references: [
        image('sha256:m1'), image('sha256:m2'), image('sha256:m3'), image('sha256:m4'),
        image('sha256:cat'), image('sha256:dog'),
      ],
    })
    const env = harness(item, { draft: '', attachmentIds: [], toolFocus: 'image2' }, {
      subjectNamed: name => name === 'cat'
        ? { id: 'sub-cat', name: 'cat', thumbnailUrl: 'blob:cat' }
        : undefined,
    })
    await refillImage2Composer(JOB, env.deps)
    const written = env.drafts[0]
    expect(written).toMatchObject({
      text: prompt,
      references: [{ offset: 0, length: '@cat'.length, ref: 'sub-cat', clipboardText: '@cat' }],
    })
    expect(env.attached.map(ref => ref.attachmentId)).toEqual([
      'sha256:m1', 'sha256:m2', 'sha256:m3', 'sha256:m4', 'sha256:dog',
    ])
    expect(env.notices).toEqual([{ kind: 'subjects', count: 1 }])
  })

  it('keeps ordinary text when a compiled mention does not sit on an @name', async () => {
    const prompt = '普通文字 @猫'
    const item = row({
      prompt,
      generationPrompt: '参考图1（猫） 参考图9（猫）',
      references: [image('sha256:rail')],
    })
    const env = harness(item, { draft: '', attachmentIds: [], toolFocus: null }, {
      subjectNamed: () => ({ id: 'sub-cat', name: '猫', thumbnailUrl: 'blob:cat' }),
    })
    await refillImage2Composer(JOB, env.deps)
    expect(env.drafts).toEqual([prompt])
    expect(env.attached.map(ref => ref.attachmentId)).toEqual(['sha256:rail'])
    expect(env.notices).toEqual([])
  })

  it('keeps a chip when the mention number falls outside the reference list', async () => {
    const prompt = '@猫'
    const env = harness(row({
      prompt,
      generationPrompt: '参考图9（猫）',
      references: [image('sha256:rail')],
    }), { draft: '', attachmentIds: [], toolFocus: null }, {
      subjectNamed: () => ({ id: 'sub-cat', name: '猫', thumbnailUrl: 'blob:cat' }),
    })
    await refillImage2Composer(JOB, env.deps)
    expect(env.drafts[0]).toMatchObject({
      text: prompt,
      references: [{ ref: 'sub-cat', offset: 0, clipboardText: '@猫' }],
    })
    expect(env.attached.map(ref => ref.attachmentId)).toEqual(['sha256:rail'])
  })
})

describe('composer edit-again verb', () => {
  interface Registered {
    name?: string
    key?: string
    inject?: (sessionId: SessionId) => {
      reedit?: (jobId: Image2JobId, options?: { readonly replace?: boolean }) => Promise<unknown>
      bindRefill?: (restore: (next: Image2RefillSettings) => void) => () => void
    }
  }

  function boot(over: {
    scope?: () => object | undefined
    list?: ReturnType<typeof vi.fn>
    listTemplates?: ReturnType<typeof vi.fn>
    resolveImage?: Mock<(sessionId: SessionId, ref: ImageAttachmentRef) => Promise<string>>
    createDrafts?: ReturnType<typeof vi.fn>
    draft?: string
    attachmentIds?: string[]
    toolFocus?: string | null
  } = {}) {
    const register = vi.fn((_options: Registered, _component: unknown) => () => undefined)
    const slots = { inject: vi.fn((_name: string, callback: () => unknown) => callback()), register }
    let draft = over.draft ?? ''
    let attachmentIds = [...(over.attachmentIds ?? [])]
    const notify = vi.fn()
    const focus = vi.fn()
    const setDraft = vi.fn((next: string | { text: string }) => {
      draft = typeof next === 'string' ? next : next.text
    })
    const removeAttachment = vi.fn((id: string) => { attachmentIds = attachmentIds.filter(item => item !== id) })
    const addAttachments = vi.fn(() => true)
    const createDrafts = over.createDrafts ?? vi.fn(() => [{ kind: 'image' as const, id: 'd1' }])
    const resolveImage = over.resolveImage
      ?? vi.fn(async (_sessionId: SessionId, _ref: ImageAttachmentRef) => 'blob:ref')
    const generate = vi.fn()
    const list = over.list ?? vi.fn(async () => ({ ok: true, value: { value: { items: [] } } }))
    const listTemplates = over.listTemplates ?? vi.fn(async () => ({
      ok: true, value: { value: { items: [], order: { ids: [] } } },
    }))
    const setToolFocus = vi.fn()
    const toolFocus = createSnapshotStore<string | null>(over.toolFocus ?? null)
    const scope = vi.fn(over.scope ?? (() => ({ effect: vi.fn() })))
    const input = {
      state: { getSnapshot: () => ({ draft, attachmentIds }) },
      setDraft,
      removeAttachment,
      addAttachments,
      notify,
      focus,
    }
    applyComposer({
      slots,
      uiConversation: { events: { register: vi.fn() } },
      locale: { bind: () => t },
      sessions: { scope },
      conversation: {
        attachmentPresentation: { set: vi.fn() },
        toolFocus: { set: setToolFocus, storeFor: () => toolFocus },
        toolPlaceholder: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
        registerSubmitInterceptor: vi.fn(),
        serializeDraftAttachments: vi.fn(async () => ({ attachments: [] })),
        releaseDraftAttachment: vi.fn(),
        releaseDraftAttachments: vi.fn(),
        resolveImage,
        createDrafts,
        resolveDraftAttachments: () => [],
        input: { for: () => input },
      },
      effect: (start: () => unknown) => { start() },
      get: (name: string) => name === 'inputTriggers' ? { registerSource: () => () => undefined } : undefined,
      remote: {
        $on: () => () => undefined,
        image2: {
          generate, list, listTemplates,
          setFavorite: vi.fn(), delete: vi.fn(), regenerate: vi.fn(), retrySlot: vi.fn(),
          saveTemplate: vi.fn(), renameTemplate: vi.fn(), deleteTemplate: vi.fn(), setTemplateOrder: vi.fn(),
        },
      },
    } as never)
    const entry = (name: string, key?: string) => register.mock.calls
      .map(call => call[0])
      .find(options => options.name === name && (key === undefined || options.key === key))
    const dock = entry('conversation.input.dock')?.inject?.(SID)
    const job = entry('conversation.chat.node', 'image2-job')?.inject?.(SID)
    return {
      dock, job, generate, notify, focus, setDraft, removeAttachment, resolveImage, createDrafts,
      setToolFocus, read: () => ({ draft, attachmentIds }),
    }
  }

  it('refuses before the dock binds the mode store', async () => {
    const { job, notify, setDraft } = boot({ scope: () => undefined })
    await expect(job?.reedit?.(JOB)).resolves.toEqual({
      kind: 'failed', message: '图片输入框还没准备好，无法重新编辑',
    })
    expect(notify).not.toHaveBeenCalled()
    expect(setDraft).not.toHaveBeenCalled()
  })

  it('reports a list failure and a non-error rejection without touching the composer', async () => {
    const failed = boot({ list: vi.fn(async () => ({ ok: false, error: { code: 'down' } })) })
    failed.dock?.bindRefill?.(() => undefined)
    await expect(failed.job?.reedit?.(JOB)).resolves.toEqual({ kind: 'failed', message: 'image2.list failed' })
    expect(failed.notify).toHaveBeenCalledWith('info', 'image2.list failed')

    const thrown = boot({ list: vi.fn(async () => { throw 'offline' }) })
    thrown.dock?.bindRefill?.(() => undefined)
    await expect(thrown.job?.reedit?.(JOB)).resolves.toEqual({ kind: 'failed', message: 'offline' })
    expect(thrown.notify).toHaveBeenCalledWith('info', 'offline')
  })

  it('fills through the job verb, skips a broken reference, and focuses Image2', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['x']) })))
    const item = row({ references: [image('sha256:a'), image('sha256:bad')] })
    const env = boot({
      list: vi.fn(async () => ({ ok: true, value: { value: { items: [item] } } })),
      resolveImage: vi.fn(async (_sessionId: SessionId, ref: ImageAttachmentRef) => {
        if (ref.attachmentId === 'sha256:bad') throw new Error('gone')
        return 'blob:ok'
      }),
    })
    const restored: Image2RefillSettings[] = []
    env.dock?.bindRefill?.((next) => { restored.push(next) })
    await expect(env.job?.reedit?.(JOB)).resolves.toEqual({ kind: 'filled', skippedReferences: 1 })
    expect(env.setDraft).toHaveBeenCalledWith('原提示')
    expect(restored[0]).toMatchObject({ templateId: 'tpl-design-to-photo', variants: 4, aspectRatio: '1:1' })
    expect(env.createDrafts).toHaveBeenCalledOnce()
    expect(env.notify).toHaveBeenCalledWith('info', t('reedit.skipped', { count: 1 }))
    expect(env.generate).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(env.focus).toHaveBeenCalled()
    expect(env.setToolFocus).toHaveBeenCalledWith(SID, 'image2', { hidesModelSeat: true })
  })

  it('restores a live subject chip and rewrites a deleted subject through the job verb', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['x']) })))
    const prompt = '看 @猫 ，再看 @狗'
    const item = row({
      prompt,
      generationPrompt: '看 参考图2（猫） ，再看 参考图3（狗）',
      references: [image('sha256:rail'), image('sha256:cat'), image('sha256:dog')],
    })
    const env = boot({
      list: vi.fn(async () => ({ ok: true, value: { value: { items: [item] } } })),
      createDrafts: vi.fn(() => [{ kind: 'image' as const, id: 'd-cat', previewUrl: 'blob:cat' }]),
    })
    const dock = env.dock as {
      bindRefill?: (restore: (next: Image2RefillSettings) => void) => void
      createSubject?: (name: string, pick: { kind: 'upload'; file: File }) => void
    }
    dock.bindRefill?.(() => undefined)
    dock.createSubject?.('猫', { kind: 'upload', file: new File(['cat'], 'cat.png', { type: 'image/png' }) })
    await expect(env.job?.reedit?.(JOB)).resolves.toEqual({ kind: 'filled', skippedReferences: 0 })
    expect(env.setDraft).toHaveBeenCalledWith(expect.objectContaining({
      text: prompt,
      references: [expect.objectContaining({
        source: 'image2-subject',
        ref: 'image2-subject-1',
        label: '猫',
        offset: prompt.indexOf('@猫'),
        clipboardText: '@猫',
        thumbnailUrl: 'blob:cat',
      })],
    }))
    expect(env.resolveImage.mock.calls.map(call => call[1].attachmentId)).toEqual(['sha256:rail', 'sha256:dog'])
    expect(env.notify).toHaveBeenCalledWith('info', '有 1 个 @ 主体已不存在，已改为普通文字')
    expect(env.generate).not.toHaveBeenCalled()
  })

  it('asks when the composer is occupied, then replace clears the rail', async () => {
    const { inspiration: _inspiration, ...item } = row({ references: [] })
    const env = boot({
      draft: '未发送',
      attachmentIds: ['keep'],
      toolFocus: 'video',
      list: vi.fn(async () => ({ ok: true, value: { value: { items: [item] } } })),
    })
    env.dock?.bindRefill?.(() => undefined)
    await expect(env.job?.reedit?.(JOB)).resolves.toEqual({ kind: 'needs-confirm' })
    expect(env.setDraft).not.toHaveBeenCalled()
    await expect(env.job?.reedit?.(JOB, { replace: true })).resolves.toMatchObject({ kind: 'filled' })
    expect(env.removeAttachment).toHaveBeenCalledWith('keep')
    expect(env.setDraft).toHaveBeenCalledWith('')
    expect(env.setDraft).toHaveBeenCalledWith('原提示')
  })

  it('reports a missing row and skips a saved template the host no longer has', async () => {
    const missing = boot({ list: vi.fn(async () => ({ ok: true, value: { value: { items: [] } } })) })
    missing.dock?.bindRefill?.(() => undefined)
    await expect(missing.job?.reedit?.(JOB)).resolves.toEqual({ kind: 'missing' })
    expect(missing.notify).toHaveBeenCalledWith('info', zh['reedit.missing'])
    expect(missing.setDraft).not.toHaveBeenCalled()

    const gone = row({ inspiration: { id: 'saved-1', origin: 'saved' }, references: [] })
    const dropped = boot({
      list: vi.fn(async () => ({ ok: true, value: { value: { items: [gone] } } })),
      listTemplates: vi.fn(async () => ({ ok: false, error: { code: 'templates-down' } })),
    })
    const restored: Image2RefillSettings[] = []
    dropped.dock?.bindRefill?.((next) => { restored.push(next) })
    await dropped.job?.reedit?.(JOB)
    expect(restored[0]?.templateId).toBeNull()
    expect(dropped.setDraft).toHaveBeenCalledWith('原提示')

    const kept = row({ inspiration: { id: 'saved-1', origin: 'saved' }, references: [] })
    const available = boot({
      list: vi.fn(async () => ({ ok: true, value: { value: { items: [kept] } } })),
      listTemplates: vi.fn(async () => ({
        ok: true,
        value: {
          value: {
            items: [{
              id: 'saved-1' as Image2SavedTemplateId,
              createdAt: 1,
              title: '我的',
              prompt: '存下的',
            }],
            order: { ids: ['saved-1'] },
          },
        },
      })),
    })
    const selected: Image2RefillSettings[] = []
    const unbindFirst = available.dock?.bindRefill?.(() => undefined)
    available.dock?.bindRefill?.((next) => { selected.push(next) })
    unbindFirst?.()
    await available.job?.reedit?.(JOB)
    expect(selected[0]?.templateId).toBe('saved-1')
    const unbindCurrent = available.dock?.bindRefill?.((next) => { selected.push(next) })
    unbindCurrent?.()
    await expect(available.job?.reedit?.(JOB)).resolves.toEqual({
      kind: 'failed', message: '图片输入框还没准备好，无法重新编辑',
    })
  })

  it('still fills when the session scope disappears after the dock bound restore', async () => {
    const item = row({ references: [image('sha256:a')], inspiration: { id: 'builtin-gone', origin: 'builtin' } })
    let live = true
    const env = boot({
      scope: () => live ? { effect: vi.fn() } : undefined,
      list: vi.fn(async () => ({ ok: true, value: { value: { items: [item] } } })),
    })
    const restored: Image2RefillSettings[] = []
    env.dock?.bindRefill?.((next) => { restored.push(next) })
    live = false
    await expect(env.job?.reedit?.(JOB, { replace: true })).resolves.toEqual({
      kind: 'filled', skippedReferences: 1,
    })
    expect(restored[0]?.templateId).toBeNull()
    expect(env.setDraft).not.toHaveBeenCalled()
    expect(env.notify).not.toHaveBeenCalled()
    expect(env.focus).not.toHaveBeenCalled()
  })
})
