/**
 * Image2 `@subject` model: the Session-scoped library, the model-switch
 * rules, submission planning (numbering, dedupe, the six-image cap), and the
 * trigger source that offers and refuses subjects.
 */
import { describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ClientSessionContext } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type {
  ComposerImageAttachment, ComposerSubmitReference, DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { IMAGE2_SUBJECT_SOURCE } from '../src/client/constants.ts'
import { zh } from '../src/client/locales.ts'
import { image2ModelLabel, image2SelectEffort, image2SelectModel, image2SelectQuality } from '../src/client/models.ts'
import { planImage2Submission } from '../src/client/prompt.ts'
import { createImage2SubjectSource } from '../src/client/subject-source.ts'
import {
  image2AttachmentOrigin, image2DraftOrigin, image2UnclaimedAttachments,
  Image2SubjectRegistry, normalizeImage2SubjectName,
} from '../src/client/subjects.ts'

const t = makeTranslate(zh)
const SESSION = { sessionId: 's1' as SessionId } satisfies ClientSessionContext

function makeRegistry(releaseDraftImage = vi.fn()) {
  let seq = 0
  return {
    releaseDraftImage,
    registry: new Image2SubjectRegistry({
      releaseDraftImage,
      fallbackName: (ordinal: number) => t('subject.fallbackName', { n: ordinal }),
      mintId: () => {
        seq += 1
        return `subject-${String(seq)}`
      },
    }),
  }
}

function attachment(id: string, name: string): ComposerImageAttachment {
  return {
    kind: 'image',
    id: id as DraftAttachmentId,
    file: new File(['x'], name, { type: 'image/png' }),
    previewUrl: `blob:${id}`,
  }
}

const REF: ImageAttachmentRef = {
  attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 8,
  height: 8,
}

describe('model selection rules', () => {
  it('carries the standard quality across a model switch', () => {
    const standard = { model: 'gpt-image-2.5', quality: 'standard' } as const
    expect(image2SelectModel(standard, 'gpt-image-2.5'))
      .toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
  })

  it('carries the HD size across a model switch when the target accepts it', () => {
    const hd = { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' } as const
    expect(image2SelectModel(hd, 'gpt-image-2.5'))
      .toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
  })

  it('lands GPT Image 2.6 on HD 1K and keeps other sizes off that model', () => {
    expect(image2SelectModel({ model: 'gpt-image-2.5', quality: 'standard' }, 'gpt-image-2.6'))
      .toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    expect(image2SelectModel(
      { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' },
      'gpt-image-2.6',
    )).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    expect(image2SelectQuality({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' }, '4K'))
      .toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    expect(image2SelectQuality({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' }, 'standard'))
      .toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    expect(image2ModelLabel({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' }, t)).toBe('GPT Image 2.6 · 标准')
    expect(image2ModelLabel({ model: 'gpt-image-2', quality: 'hd', size: '4K' }, t)).toBe('GPT Image 2 · 高清 4K')
    expect(image2ModelLabel({ model: 'nano-banana-2.1', quality: 'hd', size: '2K' }, t)).toBe('Nano Banana 2.1 · 高清 2K')
    expect(image2ModelLabel({ model: 'gpt-image-2.5', quality: 'standard' }, t)).toBe('GPT Image 2.5 · 标准')
  })

  it.each(['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] as const)(
    'lands %s on HD 2K, keeps 1K off that model, and carries a legal size and effort',
    (model) => {
      expect(image2SelectModel({ model: 'gpt-image-2.5', quality: 'standard' }, model))
        .toEqual({ model, quality: 'hd', size: '2K' })
      expect(image2SelectModel({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' }, model))
        .toEqual({ model, quality: 'hd', size: '2K' })
      expect(image2SelectModel({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' }, model))
        .toEqual({ model, quality: 'hd', size: '4K', effort: 'high' })
      // 2.5 Sunburst's `xhigh` / `max` are not tiers of these routes, so they do not carry.
      expect(image2SelectModel({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'max' }, model))
        .toEqual({ model, quality: 'hd', size: '2K' })
      expect(image2SelectQuality({ model, quality: 'hd', size: '2K' }, '1K'))
        .toEqual({ model, quality: 'hd', size: '2K' })
      expect(image2SelectQuality({ model, quality: 'hd', size: '4K' }, '2K'))
        .toEqual({ model, quality: 'hd', size: '2K' })
      expect(image2SelectQuality({ model, quality: 'hd', size: '2K' }, 'standard'))
        .toEqual({ model, quality: 'hd', size: '2K' })
      expect(image2SelectEffort({ model, quality: 'hd', size: '2K' }, 'xhigh'))
        .toEqual({ model, quality: 'hd', size: '2K' })
      expect(image2SelectEffort({ model, quality: 'hd', size: '2K', effort: 'low' }, 'auto'))
        .toEqual({ model, quality: 'hd', size: '2K' })
      expect(image2ModelLabel({ model, quality: 'hd', size: '2K' }, t)).toContain('高清 2K')
    },
  )

  it('defaults Nano Banana 2.1 to 2K and retains an available 4K selection', () => {
    expect(image2SelectModel({ model: 'gpt-image-2.5', quality: 'standard' }, 'nano-banana-2.1'))
      .toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '2K' })
    expect(image2SelectModel({ model: 'gpt-image-2', quality: 'hd', size: '4K' }, 'nano-banana-2.1'))
      .toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '4K' })
  })

  it('toggles one model between standard and HD sizes it accepts', () => {
    const standard = { model: 'gpt-image-2.5', quality: 'standard' } as const
    expect(image2SelectQuality(standard, '4K'))
      .toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    expect(image2SelectQuality({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' }, 'standard'))
      .toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' })
    expect(image2SelectQuality({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' }, '4K'))
      .toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' })
  })

  it('clamps to standard when the target model has no HD tier', () => {
    const hd = { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' } as const
    expect(image2SelectModel(hd, 'gpt-image-2.5'))
      .toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    expect(image2SelectQuality({ model: 'gpt-image-2.5', quality: 'standard' }, '2K'))
      .toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
  })

  it('clamps to the first HD size when the target model has no standard tier', () => {
    const standard = { model: 'gpt-image-2.5', quality: 'standard' } as const
    expect(image2SelectModel(standard, 'gpt-image-2.5-sunburst'))
      .toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' })
    expect(image2SelectQuality({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K' }, 'standard'))
      .toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' })
  })

  it('carries an HD size the target offers, and falls back to default otherwise', () => {
    const sunburst4k = { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' } as const
    expect(image2SelectModel(sunburst4k, 'gpt-image-2.5-sunburst'))
      .toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' })
    expect(image2SelectModel(sunburst4k, 'gpt-image-2.5'))
      .toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    expect(image2SelectModel({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K' }, 'gpt-image-2.5'))
      .toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    expect(image2SelectQuality(sunburst4k, '2K'))
      .toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' })
  })

  it('sets the effort tier, and treats auto as clearing it', () => {
    const bare = { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K' } as const
    expect(image2SelectEffort(bare, 'max'))
      .toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'max' })
    expect(image2SelectEffort({ ...bare, effort: 'max' }, 'auto')).toEqual(bare)
    const standard = { model: 'gpt-image-2.5', quality: 'standard' } as const
    expect(image2SelectEffort(standard, 'max')).toEqual(standard)
  })

  it('carries the effort tier across a switch only to another effort-capable model', () => {
    const withEffort = { model: 'gpt-image-2.5', quality: 'standard', effort: 'high' } as const
    expect(image2SelectModel(withEffort, 'gpt-image-2.5-sunburst'))
      .toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' })
    expect(image2SelectModel(withEffort, 'gpt-image-2.5'))
      .toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
  })

  it('carries a transparent background across every switch and quality change', () => {
    const transparent = {
      model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent', effort: 'high',
    } as const
    expect(image2SelectModel(transparent, 'gpt-image-2.5'))
      .toEqual({ model: 'gpt-image-2.5', quality: 'standard', background: 'transparent' })
    expect(image2SelectQuality(transparent, 'standard'))
      .toEqual({
        model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', background: 'transparent', effort: 'high',
      })
  })
})

describe('Image2SubjectRegistry', () => {
  it('normalizes names and falls back to the file name, then a numbered name', () => {
    expect(normalizeImage2SubjectName('  @红色  帽子 ')).toBe('红色 帽子')
    expect(normalizeImage2SubjectName('x'.repeat(60))).toHaveLength(40)
    const { registry } = makeRegistry()
    const named = registry.create({
      name: '@猫 咪',
      thumbnailUrl: 'blob:1',
      image: { kind: 'draft', draftId: 'd1' as DraftAttachmentId },
      originKey: image2DraftOrigin('d1' as DraftAttachmentId),
      owned: false,
    })
    expect(named.name).toBe('猫 咪')
    const byFile = registry.create({
      name: '   ',
      fallbackName: 'hat.png',
      thumbnailUrl: 'blob:2',
      image: { kind: 'draft', draftId: 'd2' as DraftAttachmentId },
      originKey: image2DraftOrigin('d2' as DraftAttachmentId),
      owned: false,
    })
    expect(byFile.name).toBe('hat.png')
    const numbered = registry.create({
      name: '',
      thumbnailUrl: 'blob:3',
      image: { kind: 'attachment', ref: REF },
      originKey: image2AttachmentOrigin(REF),
      owned: false,
    })
    expect(numbered.name).toBe('主体3')
    expect(registry.get(numbered.id)).toBe(numbered)
    expect(registry.get('absent')).toBeUndefined()
  })

  it('converges two creations from one source image on a single subject', () => {
    const { registry } = makeRegistry()
    const first = registry.create({
      name: 'a',
      thumbnailUrl: 'blob:1',
      image: { kind: 'draft', draftId: 'd1' as DraftAttachmentId },
      originKey: image2DraftOrigin('d1' as DraftAttachmentId),
      owned: false,
    })
    const second = registry.create({
      name: 'b',
      thumbnailUrl: 'blob:1',
      image: { kind: 'draft', draftId: 'd1' as DraftAttachmentId },
      originKey: image2DraftOrigin('d1' as DraftAttachmentId),
      owned: false,
    })
    expect(second).toBe(first)
    expect(registry.getSnapshot()).toHaveLength(1)
  })

  it('notifies subscribers, exposes the panel flag, and publishes the block reason', () => {
    const { registry } = makeRegistry()
    const listener = vi.fn()
    const off = registry.subscribe(listener)
    expect(registry.isActive()).toBe(false)
    expect(registry.blockedBecause()).toBe('inactive')
    registry.setBlock(undefined)
    registry.setBlock(undefined)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(registry.isActive()).toBe(true)
    expect(registry.panel.getSnapshot()).toBe(false)
    const panelListener = vi.fn()
    const offPanel = registry.panel.subscribe(panelListener)
    registry.setPanelOpen(true)
    registry.setPanelOpen(true)
    expect(registry.panel.getSnapshot()).toBe(true)
    expect(panelListener).toHaveBeenCalledTimes(1)
    off()
    offPanel()
    registry.setBlock('structured')
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('releases only the draft images it owns, on removal and on teardown', () => {
    const release = vi.fn()
    const { registry } = makeRegistry(release)
    registry.create({
      name: 'rail',
      thumbnailUrl: 'blob:1',
      image: { kind: 'draft', draftId: 'd1' as DraftAttachmentId },
      originKey: image2DraftOrigin('d1' as DraftAttachmentId),
      owned: false,
    })
    registry.create({
      name: 'upload',
      thumbnailUrl: 'blob:2',
      image: { kind: 'draft', draftId: 'd2' as DraftAttachmentId },
      originKey: image2DraftOrigin('d2' as DraftAttachmentId),
      owned: true,
    })
    registry.create({
      name: 'history',
      thumbnailUrl: 'blob:3',
      image: { kind: 'attachment', ref: REF },
      originKey: image2AttachmentOrigin(REF),
      owned: true,
    })
    expect(registry.removeByOrigin('draft:absent')).toEqual([])
    const removed = registry.removeByOrigin(image2DraftOrigin('d1' as DraftAttachmentId))
    expect(removed).toHaveLength(1)
    expect(release).not.toHaveBeenCalled()
    registry.dispose()
    registry.dispose()
    expect(release).toHaveBeenCalledExactlyOnceWith('d2')
    expect(registry.getSnapshot()).toEqual([])
  })

  it('lists the rail images no subject stands for yet', () => {
    const { registry } = makeRegistry()
    const rail = [attachment('d1', 'a.png'), attachment('d2', 'b.png')]
    registry.create({
      name: 'a',
      thumbnailUrl: 'blob:d1',
      image: { kind: 'draft', draftId: 'd1' as DraftAttachmentId },
      originKey: image2DraftOrigin('d1' as DraftAttachmentId),
      owned: false,
    })
    expect(image2UnclaimedAttachments(rail, registry.getSnapshot()).map(item => item.id)).toEqual(['d2'])
  })
})

describe('planImage2Submission', () => {
  const subjectRef = (offset: number, ref: string, text: string): ComposerSubmitReference => ({
    source: IMAGE2_SUBJECT_SOURCE,
    ref,
    offset,
    length: text.length,
    serializedText: text,
  })

  const mention = (index: number, name: string) => t('subject.mention', { index, name })
  const note = (count: number) => t('subject.note', { count })

  it('numbers a subject by the slot it actually occupies and appends the note', () => {
    const { registry } = makeRegistry()
    const subject = registry.create({
      name: '帽子',
      thumbnailUrl: 'blob:u',
      image: { kind: 'attachment', ref: REF },
      originKey: image2AttachmentOrigin(REF),
      owned: false,
    })
    const draftText = '把 @帽子 放到桌上'
    const plan = planImage2Submission({
      draftText,
      references: [subjectRef(draftText.indexOf('@帽子'), subject.id, '@帽子')],
      imageIds: ['d1' as DraftAttachmentId],
      subjectOf: ref => registry.get(ref),
      mention,
      note,
    })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.slots).toEqual([
      { kind: 'draft', draftId: 'd1' },
      { kind: 'attachment', ref: REF },
    ])
    expect(plan.subjectSlots).toBe(1)
    expect(plan.generationPrompt).toBe(`把 参考图2（帽子） 放到桌上\n\n${note(2)}`)

    const withBase = planImage2Submission({
      draftText,
      references: [subjectRef(draftText.indexOf('@帽子'), subject.id, '@帽子')],
      imageIds: ['d1' as DraftAttachmentId],
      subjectOf: ref => registry.get(ref),
      mention,
      note,
      leadingSlotCount: 1,
    })
    expect(withBase.ok).toBe(true)
    if (!withBase.ok) return
    expect(withBase.generationPrompt).toBe(`把 参考图3（帽子） 放到桌上\n\n${note(3)}`)
  })

  it('reuses the rail slot of a subject already attached and keeps other codecs verbatim', () => {
    const { registry } = makeRegistry()
    const subject = registry.create({
      name: '产品',
      thumbnailUrl: 'blob:d1',
      image: { kind: 'draft', draftId: 'd1' as DraftAttachmentId },
      originKey: image2DraftOrigin('d1' as DraftAttachmentId),
      owned: false,
    })
    const draftText = '@产品 与 @产品 见 @a.ts'
    const first = draftText.indexOf('@产品')
    const second = draftText.indexOf('@产品', first + 1)
    const file = draftText.indexOf('@a.ts')
    const plan = planImage2Submission({
      draftText,
      references: [
        subjectRef(first, subject.id, '@产品'),
        subjectRef(second, subject.id, '@产品'),
        { source: 'reference', ref: '@a.ts', offset: file, length: 5, serializedText: '@src/a.ts' },
      ],
      imageIds: ['d1' as DraftAttachmentId],
      subjectOf: ref => registry.get(ref),
      mention,
      note,
    })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    // One picture, one slot: the second mention names the same position.
    expect(plan.slots).toEqual([{ kind: 'draft', draftId: 'd1' }])
    expect(plan.subjectSlots).toBe(0)
    expect(plan.generationPrompt.startsWith('参考图1（产品） 与 参考图1（产品） 见 @src/a.ts')).toBe(true)
  })

  it('trims a chip-free draft and adds no note', () => {
    const plan = planImage2Submission({
      draftText: '  只是文字  ',
      references: [],
      imageIds: [],
      subjectOf: () => undefined,
      mention,
      note,
    })
    expect(plan).toEqual({ ok: true, generationPrompt: '只是文字', slots: [], subjectSlots: 0 })
  })

  it('refuses a chip whose subject is gone and a merge over the six-image cap', () => {
    const { registry } = makeRegistry()
    const missing = planImage2Submission({
      draftText: '@x',
      references: [subjectRef(0, 'absent', '@x')],
      imageIds: [],
      subjectOf: ref => registry.get(ref),
      mention,
      note,
    })
    expect(missing).toEqual({ ok: false, reason: 'subject-missing', count: 0 })

    const subject = registry.create({
      name: '第七张',
      thumbnailUrl: 'blob:u',
      image: { kind: 'attachment', ref: REF },
      originKey: image2AttachmentOrigin(REF),
      owned: false,
    })
    const overflow = planImage2Submission({
      draftText: '@第七张',
      references: [subjectRef(0, subject.id, '@第七张')],
      imageIds: ['a', 'b', 'c', 'd', 'e', 'f'].map((id): DraftAttachmentId => id as DraftAttachmentId),
      subjectOf: ref => registry.get(ref),
      mention,
      note,
    })
    expect(overflow).toEqual({ ok: false, reason: 'too-many-images', count: 7 })

    const reserved = planImage2Submission({
      draftText: '围巾',
      references: [],
      imageIds: ['a', 'b', 'c', 'd', 'e', 'f'].map((id): DraftAttachmentId => id as DraftAttachmentId),
      subjectOf: () => undefined,
      mention,
      note,
      leadingSlotCount: 1,
    })
    expect(reserved).toEqual({ ok: false, reason: 'too-many-images', count: 7 })
  })
})

describe('the @subject trigger source', () => {
  function makeSource(overrides: Partial<Parameters<typeof createImage2SubjectSource>[0]> = {}) {
    const { registry } = makeRegistry()
    const rail = [attachment('d1', 'hat.png')]
    const openCreatePanel = vi.fn()
    const beginSend = vi.fn()
    const source = createImage2SubjectSource({
      registryOf: () => registry,
      attachmentsOf: () => rail,
      resolve: ref => registry.get(ref),
      blockOf: ref => registry.get(ref) === undefined ? 'missing' : registry.blockedBecause(),
      beginSend,
      openCreatePanel,
      t,
      ...overrides,
    })
    return { registry, rail, source, openCreatePanel, beginSend }
  }

  const request = (query: string) => ({
    query,
    position: 'inline' as const,
    drilled: false,
    signal: new AbortController().signal,
  })

  it('offers nothing until the chip says subjects are live', async () => {
    const { registry, source } = makeSource()
    await expect(source.candidates(SESSION, request(''))).resolves.toEqual([])
    registry.setBlock(undefined)
    const rows = await source.candidates(SESSION, request(''))
    expect(rows.map(row => row.name)).toEqual(['hat.png', '创建主体'])
    expect(rows[0]?.thumbnailUrl).toBe('blob:d1')
  })

  it('offers no candidates at all when the Session has no registry yet', async () => {
    const { source } = makeSource({ registryOf: () => undefined })
    await expect(source.candidates(SESSION, request(''))).resolves.toEqual([])
  })

  it('adopts a rail image on pick, then lists it as a library subject', async () => {
    const { registry, source } = makeSource()
    registry.setBlock(undefined)
    const rows = await source.candidates(SESSION, request('hat'))
    const outcome = source.onPick({
      candidate: rows[0]!,
      session: SESSION,
      position: 'inline',
      via: 'menu',
      action: 'pick',
      span: { start: 0, end: 4, draftRev: 1 },
    })
    expect(outcome).toEqual({
      insert: {
        source: IMAGE2_SUBJECT_SOURCE,
        ref: registry.getSnapshot()[0]?.id,
        label: 'hat.png',
        thumbnailUrl: 'blob:d1',
        clipboardText: '@hat.png',
      },
    })
    // The rail image is now a library subject, so it is offered once, not twice.
    const again = await source.candidates(SESSION, request(''))
    expect(again.map(row => [row.section, row.name])).toEqual([
      ['会话主体', 'hat.png'],
      ['会话主体', '创建主体'],
    ])
    const picked = source.onPick({
      candidate: again[0]!,
      session: SESSION,
      position: 'inline',
      via: 'menu',
      action: 'pick',
      span: { start: 0, end: 4, draftRev: 1 },
    })
    expect(picked).toEqual(outcome)
  })

  it('routes the create row to the panel and ignores rows whose target vanished', async () => {
    const { registry, source, openCreatePanel } = makeSource()
    registry.setBlock(undefined)
    const rows = await source.candidates(SESSION, request(''))
    const create = rows.at(-1)!
    const pick = {
      session: SESSION,
      position: 'inline' as const,
      via: 'menu' as const,
      action: 'pick' as const,
      span: { start: 0, end: 1, draftRev: 1 },
    }
    expect(source.onPick({ ...pick, candidate: create })).toBe('handled')
    expect(openCreatePanel).toHaveBeenCalledWith(SESSION.sessionId)
    expect(source.onPick({ ...pick, candidate: { name: 'x' } })).toBeUndefined()
    expect(source.onPick({
      ...pick,
      candidate: { name: 'x', value: JSON.stringify({ kind: 'subject', id: 'absent' }) },
    })).toBeUndefined()
    expect(source.onPick({
      ...pick,
      candidate: { name: 'x', value: JSON.stringify({ kind: 'attachment', draftId: 'absent' }) },
    })).toBeUndefined()
  })

  it('serializes a live subject and refuses one that may not be sent', async () => {
    const { registry, source, beginSend } = makeSource()
    const codec = source.codec
    expect(codec).toBeDefined()
    if (codec === undefined) return
    const subject = registry.create({
      name: '帽子',
      thumbnailUrl: 'blob:d1',
      image: { kind: 'draft', draftId: 'd1' as DraftAttachmentId },
      originKey: image2DraftOrigin('d1' as DraftAttachmentId),
      owned: false,
    })
    expect(codec.clipboardText(subject.id)).toBe('@帽子')
    expect(codec.clipboardText('absent')).toBe('@')
    const signal = new AbortController().signal
    await expect(codec.serialize(subject.id, signal))
      .rejects.toThrow('Image2：@主体 只能在生成图片模式中发送')
    registry.setBlock('structured')
    await expect(codec.serialize(subject.id, signal))
      .rejects.toThrow('Image2：结构化模板不支持 @主体')
    await expect(codec.serialize('absent', signal))
      .rejects.toThrow('Image2：有主体已被删除')
    // A refused serialize never marks the subject as being sent.
    expect(beginSend).not.toHaveBeenCalled()
    registry.setBlock(undefined)
    await expect(codec.serialize(subject.id, signal)).resolves.toBe('@帽子')
    // The accepted serialize marks it, so the chip's rail-clear teardown skips it.
    expect(beginSend).toHaveBeenCalledWith(subject.id)
  })

  it('surfaces cross-session library subjects, adopts on pick, and deduplicates by attachment ref', async () => {
    const libraryItems = [
      { id: 'lib-fav', name: '常用墨镜', thumbnailUrl: '/api/media-library/content?id=lib-fav', ref: REF, frequent: true },
      { id: 'lib-1', name: '黑墨镜', thumbnailUrl: '/api/media-library/content?id=lib-1', ref: { ...REF, attachmentId: 'sha256:b' as ImageAttachmentRef['attachmentId'] } },
      { id: 'lib-dup', name: '重复墨镜', thumbnailUrl: '/api/media-library/content?id=lib-dup', ref: REF },
    ]
    const { registry, source } = makeSource({ librarySubjects: () => libraryItems })
    registry.setBlock(undefined)
    const rows = await source.candidates(SESSION, request('墨镜'))
    expect(rows.map(row => [row.section, row.name])).toEqual([
      ['库 · 常用', '常用墨镜'],
      ['库 · 最近', '黑墨镜'],
      ['会话主体', '创建主体'],
    ])
    const pick = {
      session: SESSION,
      position: 'inline' as const,
      via: 'menu' as const,
      action: 'pick' as const,
      span: { start: 0, end: 3, draftRev: 1 },
    }
    const outcome = source.onPick({ ...pick, candidate: rows[0]! })
    expect(outcome).toEqual({
      insert: {
        source: IMAGE2_SUBJECT_SOURCE,
        ref: registry.getSnapshot()[0]?.id,
        label: '常用墨镜',
        thumbnailUrl: '/api/media-library/content?id=lib-fav',
        clipboardText: '@常用墨镜',
      },
    })
    expect(registry.getSnapshot()[0]?.image).toEqual({ kind: 'attachment', ref: REF })
    // Once adopted into the Session registry, the external library copy is deduplicated.
    const again = await source.candidates(SESSION, request('墨镜'))
    expect(again.map(row => row.name)).toEqual(['常用墨镜', '黑墨镜', '创建主体'])
    // Missing external library id returns undefined cleanly.
    expect(source.onPick({
      ...pick,
      candidate: { name: 'gone', value: JSON.stringify({ kind: 'library-subject', id: 'absent' }) },
    })).toBeUndefined()
  })

  it('registers the source without a group title so its own sections label the rows', () => {
    const { source } = makeSource()
    expect(source.trigger).toBe('@')
    expect(source.name).toBe(IMAGE2_SUBJECT_SOURCE)
    expect(source.showGroupTitle).toBe(false)
  })
})
