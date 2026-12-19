/**
 * Image2 composer-mode nested plugin: mode pill, dock, structured attachments,
 * job Node, history, `@subject` references, and reverse-prompt handoff.
 * Injects `remote.image2` so the generate_image toolview on the parent plugin
 * still loads without it.
 *
 * This module owns the two facts no single component can: the per-Session
 * subject library (born with the Session scope, released with it) and the
 * compilation of one submission — merging rail images with subject pictures,
 * numbering them, and rewriting the prompt the vendor receives.
 */

import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {
  EncodedImageAttachment, ImageAttachmentRef, ImageDisplayVariant,
} from '@deepseek-ai/dsh-attachment'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {
  ComposerAttachment, ComposerImageAttachment, ComposerSubmitReference, DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { InputTriggerServiceContract } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { GrsaiModelStatusSnapshot } from '@deepseek-ai/dsh-grsai-model-status/types'
import { IMAGE2_MINISO_LOGO_TEMPLATE_ID, image2SelectionForNewRun } from '@deepseek-ai/dsh-image2-mode/types'
import { createUiActionRecorder, uiActionSender } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type {
  Image2AspectRatio, Image2CharacterGenerateRequest,
  Image2EdgeStyle, Image2GenerateImage, Image2HistoryItem, Image2InspirationUse, Image2JobId,
  Image2LayerTask, Image2LogoOperation, Image2ModelSelection, Image2PanelBox,
  Image2ReferenceModelChoice, Image2SavedTemplateId, Image2VariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'
import { CharacterDesk } from './CharacterDesk.tsx'
import { CharacterDeskChip, CHARACTER_DESK_TOOL_ID } from './CharacterDeskChip.tsx'
import { Image2Chip } from './Image2Chip.tsx'
import { Image2Dock } from './Image2Dock.tsx'
import { Image2TemplateSaveToast } from './Image2TemplateSaveToast.tsx'
import { Image2JobNode, type Image2JobInjected } from './Image2JobNode.tsx'
import { Image2SplitNode } from './Image2SplitNode.tsx'
import { Image2UsePrompt } from './Image2UsePrompt.tsx'
import { StructuredAttachments } from './StructuredAttachments.tsx'
import { image2JobDefinition } from './image2-job-definition.ts'
import { image2SplitDefinition } from './image2-split-definition.ts'
import { Image2LayerNode, image2LayersDefinition } from './Image2LayerNode.tsx'
import {
  IMAGE2_MAX_IMAGES, IMAGE2_SUBJECT_HISTORY_LIMIT, IMAGE2_SUBJECT_SOURCE, IMAGE2_TOOL_ID,
} from './constants.ts'
import { planImage2Submission } from './prompt.ts'
import { attachImageAsReference, attachImagesAsReferences, focusImage2Composer, useImagesAsReferences } from './reference-handoff.ts'
import { refillImage2Composer, type Image2ReeditResult, type Image2RefillSettings } from './reedit.ts'
import { createImage2SubjectSource, type Image2LibrarySubject } from './subject-source.ts'
import { createImage2Store } from './stores.ts'
import { image2Template, type Image2EdgeMode } from './templates.ts'
import { createImage2SavedTemplatesStore } from './saved-templates.ts'
import { createImage2TemplateSaveNotice } from './template-save-notice.ts'
import { placeImage2TemplateFirst } from './template-cards.ts'
import type { Image2SaveTemplateDraft } from './SaveTemplateDialog.tsx'
import type { Image2HistoryPick, Image2SubjectPick } from './SubjectPanel.tsx'
import {
  image2AttachmentOrigin, image2DraftOrigin, Image2SubjectRegistry, type Image2Subject,
  type Image2SubjectBlock,
} from './subjects.ts'

const NS = 'image2'

interface ExternalMediaLibraryAsset {
  readonly id: string
  readonly sourceId: string
  readonly kind: string
  readonly name: string
  readonly version: string
  readonly favorite?: boolean
  readonly pinnedSubject?: boolean
  readonly storage: { readonly kind: string; readonly ref?: ImageAttachmentRef }
}

interface ExternalMediaLibraryService {
  readonly assets?: { readonly getSnapshot: () => readonly ExternalMediaLibraryAsset[] }
  readonly subjects?: { readonly getSnapshot: () => readonly ExternalMediaLibraryAsset[] }
}

/** Narrow generic composer drafts to the images Image2 can submit. */
function isImageDraft(attachment: ComposerAttachment): attachment is ComposerImageAttachment {
  return attachment.kind === 'image'
}

/** Services required by the composer-mode nested plugin. */
export const inject = [
  'slots', 'remote', 'remote.image2', 'conversation', 'uiConversation', 'locale', 'sessions',
  'inputTriggers', 'connection',
]

/**
 * Register the mode pill, dock, structured dual slots, job Node, `@subject`
 * source, and prompt handoff.
 * @param ctx - client root with the Image2 Remote mounted.
 */
export function apply(ctx: Context): void {
  const recordUiAction = createUiActionRecorder(uiActionSender(ctx.remote))
  const image2Store = createImage2Store()
  // Root-scope instance: saved templates are workspace-level, so every Session
  // of this tab reads the one cache rather than each asking the Remote.
  const savedTemplates = createImage2SavedTemplatesStore().create()
  const templateSaveNotice = createImage2TemplateSaveNotice()
  const t = ctx.locale.bind(NS)
  const emptyConnectionState = createSnapshotStore<string | undefined>(undefined)
  const connectionState = (ctx.get('connection') as {
    readonly state: ObservableSnapshot<string | undefined>
  } | undefined)?.state ?? emptyConnectionState
  ctx.uiConversation.events.register(image2JobDefinition)
  ctx.uiConversation.events.register(image2SplitDefinition)
  ctx.uiConversation.events.register(image2LayersDefinition)

  // Subject ids must be unique across every live Session: the reference codec
  // is session-less, so a per-Session counter would let two Sessions mint the
  // same id and resolve each other's subjects.
  let subjectSeq = 0
  const registries = new Map<SessionId, Image2SubjectRegistry>()

  /**
   * Resolve — creating on first use — the subject library of one Session. The
   * Session scope disposes it, so uploads and their previews die with the
   * Session rather than leaking for the life of the tab.
   * @param sessionId - session whose library is wanted.
   * @returns the live registry, or undefined before the session scope exists.
   */
  const registryOf = (sessionId: SessionId): Image2SubjectRegistry | undefined => {
    const existing = registries.get(sessionId)
    if (existing !== undefined) return existing
    const actx = ctx.sessions.scope(sessionId)
    if (actx === undefined) return undefined
    const registry = new Image2SubjectRegistry({
      releaseDraftImage: (id: DraftAttachmentId) => { ctx.conversation.releaseDraftAttachment(id) },
      fallbackName: (ordinal: number) => t('subject.fallbackName', { n: ordinal }),
      mintId: () => {
        subjectSeq += 1
        return `image2-subject-${String(subjectSeq)}`
      },
    })
    registries.set(sessionId, registry)
    actx.effect(() => () => {
      registry.dispose()
      registries.delete(sessionId)
      skippedSubjectDrops.delete(sessionId)
    }, 'ui-image2: subject registry')
    return registry
  }

  /** The composer rail of one Session, as draft-image descriptors. */
  const attachmentsOf = (sessionId: SessionId): readonly ComposerImageAttachment[] => {
    const actx = ctx.sessions.scope(sessionId)
    if (actx === undefined) return []
    return ctx.conversation.resolveDraftAttachments(
      ctx.conversation.input.for(actx).state.getSnapshot().attachmentIds,
    ).filter(isImageDraft)
  }

  /** Find one subject across every live Session library. */
  const resolveSubject = (ref: string): { registry: Image2SubjectRegistry; subject: Image2Subject } | undefined => {
    for (const registry of registries.values()) {
      const subject = registry.get(ref)
      if (subject !== undefined) return { registry, subject }
    }
    return undefined
  }

  // Subjects a send is compiling right now, by reference id. A send
  // optimistically clears the composer rail before its interceptor runs, and
  // the chip reacts to the emptied rail by tearing down its rail-adopted
  // subjects — synchronously, BEFORE the interceptor. The mark is set from the
  // reference codec's `serialize`, which the send calls before that rail-clear,
  // so `dropSubjectsOfImage` sees it in time and skips a subject the send still
  // has to resolve. It is released by the interceptor when the send settles.
  const sendingSubjects = new Set<string>()
  // Rail image ids whose subject teardown was skipped because a send was
  // compiling it. Reconciled when that send settles: an image back on the rail
  // keeps its subject (the send failed and the input kit restored it), one
  // still gone loses it (the send committed the rail clear).
  const skippedSubjectDrops = new Map<SessionId, Set<DraftAttachmentId>>()

  /** Grace period after which an unsettled send mark self-clears (send died before its interceptor). */
  const SEND_MARK_TTL_MS = 5000

  /**
   * Act on the teardowns skipped while a send compiled subjects of `sessionId`.
   * @param sessionId - session the settled send ran in.
   * @param committed - true when the send reached the vendor (rail stays clear);
   *   false when it failed (the input kit is about to restore the rail).
   */
  const reconcileSkippedDrops = (sessionId: SessionId, committed: boolean): void => {
    // A later send may still be compiling a subject; leave the set for its settle.
    if (sendingSubjects.size > 0) return
    const ids = skippedSubjectDrops.get(sessionId)
    if (ids === undefined) return
    skippedSubjectDrops.delete(sessionId)
    if (!committed) return
    const actx = ctx.sessions.scope(sessionId)
    const railIds = actx === undefined
      ? []
      : ctx.conversation.input.for(actx).state.getSnapshot().attachmentIds
    for (const id of ids) {
      if (!railIds.includes(id)) dropSubjectsOfImage(sessionId, id)
    }
  }

  /**
   * Mark one subject as being compiled by the current send. Called from the
   * chip codec's `serialize`, before the send clears the rail.
   * @param ref - the subject reference id.
   */
  const beginSubjectSend = (ref: string): void => {
    sendingSubjects.add(ref)
    // A send that dies before its interceptor (a sibling @chip refused
    // serialization) never calls `endSubjectSend`; clear the mark long after
    // any real send would have settled.
    setTimeout(() => { sendingSubjects.delete(ref) }, SEND_MARK_TTL_MS)
  }

  /**
   * Release the send marks the interceptor took, then reconcile the teardowns
   * that were skipped while they were held.
   * @param sessionId - session the send ran in.
   * @param refs - subject reference ids the send compiled.
   * @param committed - whether the send reached the vendor.
   */
  const endSubjectSend = (sessionId: SessionId, refs: readonly string[], committed: boolean): void => {
    for (const ref of refs) sendingSubjects.delete(ref)
    reconcileSkippedDrops(sessionId, committed)
  }

  const librarySubjects = (): readonly Image2LibrarySubject[] => {
    const library = ctx.get('mediaLibrary') as ExternalMediaLibraryService | undefined
    const assets = library?.assets?.getSnapshot() ?? library?.subjects?.getSnapshot() ?? []
    const frequentOut: Image2LibrarySubject[] = []
    const recentOut: Image2LibrarySubject[] = []
    for (const asset of assets) {
      if (asset.kind !== 'image' || asset.storage.kind !== 'image-attachment' || asset.storage.ref === undefined) continue
      const params = new URLSearchParams({
        source: asset.sourceId,
        id: asset.id,
        variant: 'thumb',
        v: asset.version,
      })
      const frequent = Boolean(asset.favorite || asset.pinnedSubject)
      const entry: Image2LibrarySubject = {
        id: asset.id,
        name: asset.name,
        thumbnailUrl: `/api/media-library/content?${params.toString()}`,
        ref: asset.storage.ref,
        frequent,
      }
      if (frequent) frequentOut.push(entry)
      else recentOut.push(entry)
    }
    return [...frequentOut, ...recentOut]
  }

  ctx.effect(() => (ctx.get('inputTriggers') as InputTriggerServiceContract).registerSource(
    createImage2SubjectSource({
      registryOf,
      attachmentsOf,
      librarySubjects,
      resolve: ref => resolveSubject(ref)?.subject,
      blockOf: (ref) => {
        const found = resolveSubject(ref)
        if (found === undefined) return 'missing'
        const block = found.registry.blockedBecause()
        return block === undefined ? undefined : block
      },
      beginSend: beginSubjectSend,
      openCreatePanel: (sessionId: SessionId) => { registryOf(sessionId)?.setPanelOpen(true) },
      t,
    }),
  ), 'ui-image2: @subject source')

  /**
   * Put committed images back into the composer as reference drafts. Shared by
   * the history dialog and the per-result action on a job card.
   * @param sessionId - session whose composer receives the drafts.
   * @param refs - durable images to re-attach.
   */
  const attachImages = (
    sessionId: SessionId,
    refs: readonly ImageAttachmentRef[],
  ): Promise<void> => attachImagesAsReferences(ctx, sessionId, refs)

  /** Drop the subjects derived from one rail image, and the chips naming them. */
  const dropSubjectsOfImage = (sessionId: SessionId, id: DraftAttachmentId): void => {
    const registry = registries.get(sessionId)
    if (registry === undefined) return
    const origin = image2DraftOrigin(id)
    // A send is compiling this subject right now: the emptied rail is that
    // send's own optimistic clear, not a user removal, and this teardown fires
    // before the send's plan resolves the subject. Skip it; `reconcileSkipped-
    // Drops` re-decides once the send is done (a failed send restores the image
    // and keeps the subject; a committed send drops the now-orphan subject).
    if (registry.getSnapshot().some(subject => subject.originKey === origin && sendingSubjects.has(subject.id))) {
      const skipped = skippedSubjectDrops.get(sessionId) ?? new Set<DraftAttachmentId>()
      skipped.add(id)
      skippedSubjectDrops.set(sessionId, skipped)
      return
    }
    const removed = registry.removeByOrigin(origin)
    if (removed.length === 0) return
    const actx = ctx.sessions.scope(sessionId)
    if (actx === undefined) return
    const ids = new Set(removed.map(subject => subject.id))
    ctx.conversation.input.for(actx).removeReferences(
      reference => reference.source === IMAGE2_SUBJECT_SOURCE && ids.has(reference.ref),
    )
  }

  /** This Session's newest successful generations, for the subject panel. */
  const sessionHistory = async (sessionId: SessionId): Promise<readonly Image2HistoryPick[]> => {
    const result = await ctx.remote.image2.list({})
    if (!result.ok) throw /* plain-error: sessionHistory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2.list failed')
    const picks: Image2HistoryPick[] = []
    for (const row of result.value.value.items) {
      if (row.sessionId !== sessionId) continue
      for (const slot of row.snapshot.slots) {
        if (slot.image === undefined) continue
        picks.push({ ref: slot.image, prompt: row.prompt })
        if (picks.length >= IMAGE2_SUBJECT_HISTORY_LIMIT) return picks
      }
    }
    return picks
  }

  /** Create one subject from whatever the panel offered. */
  const createSubject = (sessionId: SessionId, name: string, pick: Image2SubjectPick): void => {
    const registry = registryOf(sessionId)
    if (registry === undefined) return
    if (pick.kind === 'upload') {
      const [created] = ctx.conversation.createDrafts(sessionId, [pick.file])
      if (created === undefined) return
      if (!isImageDraft(created)) {
        ctx.conversation.releaseDraftAttachment(created.id)
        return
      }
      const draft = created
      const subject = registry.create({
        name,
        fallbackName: pick.file.name,
        thumbnailUrl: draft.previewUrl,
        image: { kind: 'draft', draftId: draft.id },
        originKey: image2DraftOrigin(draft.id),
        // The upload exists only for this subject, so the registry releases it
        // (and its preview) when the Session scope dies.
        owned: true,
      })
      // A repeat upload of an image already adopted converges on the existing
      // subject; the draft this call minted then has no owner and is released.
      if (subject.image.kind === 'draft' && subject.image.draftId !== draft.id) {
        ctx.conversation.releaseDraftAttachment(draft.id)
      }
      return
    }
    if (pick.kind === 'reference') {
      registry.create({
        name,
        fallbackName: pick.attachment.file.name,
        thumbnailUrl: pick.attachment.previewUrl,
        image: { kind: 'draft', draftId: pick.attachment.id },
        originKey: image2DraftOrigin(pick.attachment.id),
        owned: false,
      })
      return
    }
    void ctx.conversation.resolveImage(sessionId, pick.item.ref, 'display').then((url) => {
      registry.create({
        name,
        fallbackName: pick.item.prompt,
        thumbnailUrl: url,
        image: { kind: 'attachment', ref: pick.item.ref },
        originKey: image2AttachmentOrigin(pick.item.ref),
        owned: false,
      })
    })
  }

  // A dock refresh started before a save can answer after the save's own
  // reread. Applying that older list drops the card View is about to locate.
  let templateRead = 0
  /**
   * Re-read the Host's saved templates and card arrangement into the shared
   * cache. Every mutation runs this, so the chip menu and the track answer the
   * same way the moment one lands. A response that started before a newer read
   * is discarded, including a failed one.
   * @returns nothing. A stale response returns without writing; the newest
   * failed read rejects.
   */
  const refreshTemplates = async (): Promise<void> => {
    const read = ++templateRead
    const result = await ctx.remote.image2.listTemplates({})
    if (read !== templateRead) return
    if (!result.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.error.code)
    savedTemplates.actions.load({
      items: result.value.value.items,
      order: result.value.value.order.ids,
      logoRemovalAvailable: result.value.value.logoRemovalAvailable === true,
    })
  }

  /**
   * Keep one prompt as an inspiration template, store its id at the front of
   * the arrangement, republish the cache, and raise the success notice.
   * A refused save, arrangement write, or reread rejects and raises no notice.
   * History and the job card both call this function.
   * @param input - the title the reader gave it and the run it reproduces.
   * @returns nothing, once the template is durable and the notice is showing.
   */
  const saveTemplate = async (input: Image2SaveTemplateDraft & { title: string }): Promise<void> => {
    const result = await ctx.remote.image2.saveTemplate({
      title: input.title,
      prompt: input.prompt,
      ...input.model === undefined ? {} : { model: input.model },
      ...input.aspectRatio === undefined ? {} : { aspectRatio: input.aspectRatio },
      ...input.thumbnail === undefined ? {} : { thumbnail: input.thumbnail },
    })
    if (!result.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.error.code)
    const saved = result.value.value
    const listed = await ctx.remote.image2.listTemplates({})
    if (!listed.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(listed.error.code)
    const order = placeImage2TemplateFirst(listed.value.value.order.ids, saved.id)
    const ordered = await ctx.remote.image2.setTemplateOrder({ ids: order })
    if (!ordered.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(ordered.error.code)
    await refreshTemplates()
    templateSaveNotice.report({ id: saved.id, title: saved.title })
  }

  /** The manage verbs behind the saved half of the template track. */
  const templateVerbs = {
    renameTemplate: async (id: Image2SavedTemplateId, title: string): Promise<void> => {
      const result = await ctx.remote.image2.renameTemplate({ id, title })
      if (!result.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.error.code)
    },
    deleteTemplate: async (id: Image2SavedTemplateId): Promise<void> => {
      const result = await ctx.remote.image2.deleteTemplate({ id })
      if (!result.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.error.code)
    },
    setTemplateOrder: async (ids: readonly string[]): Promise<void> => {
      const result = await ctx.remote.image2.setTemplateOrder({ ids })
      if (!result.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.error.code)
    },
  }

  /**
   * Compile and send one Image2 submission. Template base images come first.
   * Rail images keep their composer order; `@subject` pictures follow in the
   * order their chips appear, and a
   * subject already on the rail reuses that slot instead of sending the same
   * picture twice. The prompt the vendor receives names each subject by the
   * position it actually occupies.
   * @param sessionId - session that receives the job events.
   * @param request - the interceptor's view of the attempt plus the mode settings;
   *   optional `baseImages` occupy the first image positions. Several base
   *   images are per-slot masters and set `slotMasterCount`. An `edge` choice
   *   replaces `baseImages` with the master set of the finish the user picked.
   * @returns success, or the localized refusal the composer shows.
   */
  const submitImage2 = async (
    sessionId: SessionId,
    request: {
      prompt: string
      draftText: string
      references: readonly ComposerSubmitReference[]
      imageIds: readonly DraftAttachmentId[]
      model: Image2ModelSelection
      includeReferenceModels?: boolean
      referenceModels?: readonly Image2ReferenceModelChoice[] | null
      aspectRatio: Image2AspectRatio
      variants: Image2VariantCount
      baseImages?: readonly EncodedImageAttachment[]
      edge?: {
        mode: Image2EdgeMode
        masters: Readonly<Record<Image2EdgeStyle, readonly EncodedImageAttachment[]>>
      }
      inspiration?: Image2InspirationUse
      logoOperation?: Image2LogoOperation
    },
  ): Promise<{ ok: true } | { ok: false; message: string }> => {
    const hasBases = request.edge !== undefined || (request.baseImages?.length ?? 0) > 0
    const logoTemplate = request.inspiration?.origin === 'builtin'
      && request.inspiration.id === IMAGE2_MINISO_LOGO_TEMPLATE_ID
    let plan
    if (logoTemplate) {
      plan = {
        ok: true as const,
        generationPrompt: request.prompt,
        slots: request.imageIds.map(draftId => ({ kind: 'draft' as const, draftId })),
        subjectSlots: 0,
      }
    } else {
      plan = planImage2Submission({
        draftText: request.draftText,
        references: request.references,
        imageIds: request.imageIds,
        // Resolve across every live Session library, exactly as the chip codec
        // does: a plan must never refuse a subject the codec accepted. The send's
        // `serialize` already marked these subjects, so the chip's rail-clear
        // teardown skipped them and they are still here.
        subjectOf: ref => resolveSubject(ref)?.subject,
        mention: (index, name) => t('subject.mention', { index, name }),
        note: count => t('subject.note', { count }),
        ...(hasBases ? { leadingSlotCount: 1 } : {}),
      })
    }
    if (!plan.ok) {
      return {
        ok: false,
        message: plan.reason === 'subject-missing'
          ? t('submit.error.subjectMissing')
          : t('submit.error.tooManyImages', { max: IMAGE2_MAX_IMAGES, count: plan.count }),
      }
    }
    // Serialize only the draft images the plan actually sends: a subject may
    // add a picture the rail never held.
    const draftIds = plan.slots.flatMap(slot => slot.kind === 'draft' ? [slot.draftId] : [])
    const encoded = await ctx.conversation.serializeDraftAttachments(draftIds)
    const byDraft = new Map<DraftAttachmentId, EncodedImageAttachment>()
    draftIds.forEach((id, index) => {
      const payload = encoded.attachments[index]
      if (payload?.type !== 'image') return
      const { type: _type, ...image } = payload
      byDraft.set(id, image)
    })
    const products: Image2GenerateImage[] = []
    for (const slot of plan.slots) {
      if (slot.kind === 'attachment') {
        products.push(slot.ref)
        continue
      }
      const payload = byDraft.get(slot.draftId)
      if (payload === undefined) {
        return { ok: false, message: t('submit.error.subjectMissing') }
      }
      products.push(payload)
    }
    const bases = request.edge === undefined
      ? request.baseImages ?? []
      : request.edge.masters[request.edge.mode]
    const images: Image2GenerateImage[] = [...bases, ...products]
    // Flip list blank before the vendor wait so New Session during a run
    // does not reuse this session. Hub also engages on interceptor success.
    // binding may be absent while the session kit is only partially composed.
    const sessions = ctx.sessions as Omit<typeof ctx.sessions, 'binding'> & { binding?: typeof ctx.sessions.binding }
    sessions.binding?.(sessionId)?.session.engage()
    const result = await ctx.remote.image2.generate({
      sessionId,
      prompt: request.prompt,
      ...plan.generationPrompt === request.prompt ? {} : { generationPrompt: plan.generationPrompt },
      model: image2SelectionForNewRun(request.model),
      ...(request.includeReferenceModels ? { includeReferenceModels: true } : {}),
      ...request.referenceModels !== null && request.referenceModels !== undefined
        ? { referenceModels: request.referenceModels } : {},
      aspectRatio: request.aspectRatio,
      variants: request.variants,
      ...request.inspiration === undefined ? {} : { inspiration: request.inspiration },
      ...request.logoOperation === undefined ? {} : { logoOperation: request.logoOperation },
      returnOnStart: true,
      ...images.length === 0 ? {} : { images },
      ...bases.length > 1 && bases.length === request.variants ? { slotMasterCount: request.variants } : {},
    })
    if (!result.ok) {
      // Prefer the Host message when present: AttachmentError text (e.g. type
      // mismatch) is folded into gateway/internal with an empty details bag.
      const detail = typeof result.error.message === 'string' ? result.error.message.trim() : ''
      return { ok: false, message: detail === '' ? result.error.code : detail }
    }
    // The carrier succeeded but the Host may still refuse the run; treating that
    // as success would clear the draft and release its images with no job.
    if (!result.value.ok) return { ok: false, message: t('submit.error.sessionNotFound') }
    return { ok: true }
  }

  /**
   * Reader-facing text for a business refusal of an in-place job action.
   * @param code - the Host's stable failure code.
   * @returns the localized sentence the job card shows.
   */
  const jobFailureText = (code: 'session-not-found' | 'job-not-found' | 'slot-not-found'): string => {
    if (code === 'job-not-found') return t('job.error.jobNotFound')
    if (code === 'slot-not-found') return t('job.error.slotNotFound')
    return t('job.error.sessionNotFound')
  }

  /**
   * Reader-facing text for a carrier-level failure of an in-place job action.
   * @param error - the carrier's error; its message may be absent or blank.
   * @returns the localized sentence the job card shows.
   */
  const transportFailureText = (error: { readonly code: string; readonly message?: unknown }): string => {
    const detail = typeof error.message === 'string' ? error.message.trim() : ''
    return t('job.error.failed', { reason: detail === '' ? error.code : detail })
  }

  // Image2 generates through its own Remote, not an LLM turn: taking focus
  // also asks the composer to hide the model + reasoning seats, which that
  // turn never reaches. Releasing focus (id null) restores them.
  const focusImage2 = (sessionId: SessionId, id: string | null): void => {
    ctx.conversation.toolFocus.set(sessionId, id, { hidesModelSeat: true })
  }

  // The dock registers the renderer's mode-store restore. Edit again on a job
  // card has no store props of its own, so it writes through this binding.
  const refillBindings = new Map<SessionId, (next: Image2RefillSettings) => void>()

  /** Show one notice above this session's composer. A missing scope drops it. */
  const report = (sessionId: SessionId, text: string): void => {
    const actx = ctx.sessions.scope(sessionId)
    if (actx === undefined) return
    ctx.conversation.input.for(actx).notify('info', text)
  }

  /**
   * Fill the composer from one history row. Job cards and history reuse share it.
   * @param sessionId - session whose composer receives the row.
   * @param jobId - history row to load.
   * @param options - `replace` overwrites an occupied composer.
   * @returns whether the composer was filled, must be confirmed, or the read failed.
   */
  const reedit = async (
    sessionId: SessionId,
    jobId: Image2JobId,
    options?: { readonly replace?: boolean },
  ): Promise<Image2ReeditResult> => {
    const restore = refillBindings.get(sessionId)
    if (restore === undefined) {
      const message = t('reedit.composerNotReady')
      report(sessionId, message)
      return { kind: 'failed', message }
    }
    let item: Image2HistoryItem | undefined
    try {
      const result = await ctx.remote.image2.list({})
      if (!result.ok) throw /* plain-error: reedit throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2.list failed')
      item = result.value.value.items.find(row => row.jobId === jobId)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      report(sessionId, message)
      return { kind: 'failed', message }
    }
    const inputOf = () => {
      const actx = ctx.sessions.scope(sessionId)
      return actx === undefined ? undefined : ctx.conversation.input.for(actx)
    }
    return refillImage2Composer(jobId, {
      loadItem: () => item,
      readComposer: () => {
        const state = inputOf()?.state.getSnapshot()
        return {
          draft: state?.draft ?? '',
          attachmentIds: state?.attachmentIds ?? [],
          toolFocus: ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot(),
        }
      },
      clearComposer: () => {
        const input = inputOf()
        if (input === undefined) return
        const ids = [...input.state.getSnapshot().attachmentIds]
        input.setDraft('')
        for (const id of ids) input.removeAttachment(id)
      },
      setDraft: (draft) => { inputOf()?.setDraft(draft) },
      restore,
      attachReference: ref => attachImageAsReference(ctx, sessionId, ref),
      focus: () => {
        focusImage2Composer(ctx, sessionId)
        const input = inputOf()
        if (input === undefined) return
        queueMicrotask(() => { input.focus() })
      },
      templateAvailable: async (use) => {
        if (use.origin === 'builtin') return image2Template(use.id) !== undefined
        try {
          await refreshTemplates()
        } catch (error: unknown) {
          // A failed reread leaves the last cache; a missing id is not selected.
          void error
        }
        return savedTemplates.getSnapshot().items.some(saved => saved.id === use.id)
      },
      subjectNamed: (name) => {
        const subject = registryOf(sessionId)?.getSnapshot().find(item => item.name === name)
        if (subject === undefined) return undefined
        return { id: subject.id, name: subject.name, thumbnailUrl: subject.thumbnailUrl }
      },
      notify: (notice) => {
        let message: string
        if (notice.kind === 'missing') message = t('reedit.missing')
        else if (notice.kind === 'subjects') message = t('reedit.subjects', { count: notice.count })
        else message = t('reedit.skipped', { count: notice.count })
        report(sessionId, message)
      },
    }, options)
  }

  /**
   * Panel-split verbs for one Session: propose the panels of a stored image,
   * then commit the boxes the reader confirmed. Both failures a caller can
   * meet — the carrier's and the Host's — surface as one thrown code, so the
   * confirmation shows its own failure line instead of a silent no-op.
   * @param sessionId - Session that owns the image and receives the split event.
   * @returns the verbs the gallery drives the confirmation with.
   */
  const splitVerbs = (sessionId: SessionId) => ({
    detectPanels: async (image: ImageAttachmentRef): Promise<readonly Image2PanelBox[]> => {
      const result = await ctx.remote.image2.detectPanels({ sessionId, image })
      if (!result.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.error.code)
      if (!result.value.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.value.error.code)
      return result.value.value.boxes
    },
    splitPanels: async (image: ImageAttachmentRef, boxes: readonly Image2PanelBox[]): Promise<void> => {
      const result = await ctx.remote.image2.splitPanels({ sessionId, image, boxes })
      if (!result.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.error.code)
      if (!result.value.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.value.error.code)
    },
  })

  // A receipt may arrive before or after the session event mounts the card.
  const layerReveal = createSnapshotStore<Image2LayerTask['splitId'] | null>(null)
  let revealDeadline = 0
  const consumeLayerReveal = (id: Image2LayerTask['splitId']): boolean => {
    if (layerReveal.getSnapshot() !== id) return false
    layerReveal.set(null)
    return Date.now() < revealDeadline
  }
  const commitLayers = async (
    sessionId: SessionId,
    image: Image2GenerateImage,
    retry?: { readonly splitId: Image2LayerTask['splitId']; readonly attempt: number },
    instruction?: string,
  ): Promise<void> => {
    const result = await ctx.remote.image2.splitLayers({
      sessionId,
      image,
      returnOnStart: true,
      ...retry === undefined ? {} : { retry },
      ...instruction === undefined ? {} : { instruction },
    })
    if (!result.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(transportFailureText(result.error))
    if (!result.value.ok) {
      const error = result.value.error
      if (error.code === 'layer-split-failed' && error.recorded === true) return
      throw /* plain-error: commitLayers throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(error.code === 'layer-split-failed' ? error.message : jobFailureText(error.code))
    }
    if (!retry) {
      revealDeadline = Date.now() + 10_000
      layerReveal.set(result.value.value.splitId)
    }
  }
  const splitLayerDraft = (sessionId: SessionId) => async (
    id: DraftAttachmentId,
    instruction: string,
  ): Promise<{ ok: true } | { ok: false; message: string }> => {
    try {
      const serialized = await ctx.conversation.serializeDraftAttachments([id])
      const attachment = serialized.attachments[0]
      if (attachment?.type !== 'image') return { ok: false, message: t('submit.error.imagesOnly') }
      const { type: _type, ...image } = attachment
      await commitLayers(sessionId, image, undefined, instruction)
      return { ok: true }
    } catch (error: unknown) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }
  const reportLayerSplitFailure = (sessionId: SessionId, error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error)
    report(sessionId, message)
  }

  const toolRoster = ctx.conversation.composerToolRoster()
  // One Host-cached vendor observation, shared by every chip seat: the first
  // mounted seat reads it, a catalog notification republishes it, and a failed
  // read keeps the last observation marked unknown instead of claiming no
  // maintenance. A read that answers after a newer one started is discarded.
  const modelStatusStore = createSnapshotStore<GrsaiModelStatusSnapshot | null>(null)
  let modelStatusSeats = 0
  let modelStatusReads = 0
  const readModelStatus = (): void => {
    const startedAt = ++modelStatusReads
    void ctx.remote.image2.modelStatus().then((result) => {
      if (startedAt !== modelStatusReads) return
      if (!result.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.error.code)
      modelStatusStore.set(result.value)
    }).catch(() => {
      if (startedAt !== modelStatusReads) return
      const previous = modelStatusStore.getSnapshot()
      if (previous !== null) modelStatusStore.set({ ...previous, unknown: true })
    })
  }
  const modelStatus: ObservableSnapshot<GrsaiModelStatusSnapshot | null> = {
    getSnapshot: () => modelStatusStore.getSnapshot(),
    subscribe: (listener) => {
      if (modelStatusSeats++ === 0) readModelStatus()
      const unsubscribe = modelStatusStore.subscribe(listener)
      return () => { modelStatusSeats -= 1; unsubscribe() }
    },
  }
  ctx.effect(() => ctx.remote.$on('grsai-model-status/changed', () => { readModelStatus() }))
  ctx.slots.inject('conversation.input.left', () => {
    const unregister = ctx.slots.register({
      name: 'conversation.input.left',
      id: IMAGE2_TOOL_ID,
      locale: NS,
      // The tool row names this entry in menus that do not mount it (overflow,
      // and the focused chip's tool switch), so the label is required.
      label: () => t('chip.label'),
      store: image2Store,
      inject: (sessionId: SessionId) => ({
        hooks: {
          toolFocus: ctx.conversation.toolFocus.storeFor(sessionId),
          toolRoster,
          savedTemplates,
          modelStatus,
        },
        loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) =>
          ctx.conversation.resolveImage(sessionId, ref, variant),
        recordUiAction,
        setFocus: (id: string | null) => { focusImage2(sessionId, id) },
        setPlaceholder: (text: string | null) => { ctx.conversation.toolPlaceholder.set(sessionId, text) },
        setPresentation: (presentation: Parameters<typeof ctx.conversation.attachmentPresentation.set>[1]) => {
          ctx.conversation.attachmentPresentation.set(sessionId, presentation)
        },
        registerSubmitInterceptor: (
          interceptor: Parameters<typeof ctx.conversation.registerSubmitInterceptor>[1],
        ) => ctx.conversation.registerSubmitInterceptor(sessionId, async (request) => {
          if (request.composerFocus?.id === IMAGE2_TOOL_ID
            && ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() !== IMAGE2_TOOL_ID) {
            const refs = request.references.filter(reference => reference.source === IMAGE2_SUBJECT_SOURCE)
              .map(reference => reference.ref)
            endSubjectSend(sessionId, refs, false)
            return { kind: 'error', text: t('submit.error.modeChanged') }
          }
          return interceptor(request)
        }),
        releaseDraftAttachment: (id: DraftAttachmentId) => { ctx.conversation.releaseDraftAttachment(id) },
        imageAttachmentIds: (ids: readonly DraftAttachmentId[]) =>
          ctx.conversation.resolveDraftAttachments(ids).filter(isImageDraft).map(attachment => attachment.id),
        setSubjectBlock: (block: Image2SubjectBlock) => { registryOf(sessionId)?.setBlock(block) },
        dropSubjectsOfImage: (id: DraftAttachmentId) => { dropSubjectsOfImage(sessionId, id) },
        submit: (request: Parameters<typeof submitImage2>[1]) => submitImage2(sessionId, request),
        splitLayerDraft: splitLayerDraft(sessionId),
        endSubjectSend: (refs: readonly string[], committed: boolean) => { endSubjectSend(sessionId, refs, committed) },
      }),
    }, Image2Chip)
    return () => {
      unregister()
      ctx.conversation.toolFocus.release(IMAGE2_TOOL_ID)
    }
  })

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: IMAGE2_TOOL_ID,
    order: 30,
    locale: NS,
    store: image2Store,
    inject: (sessionId: SessionId) => ({
      hooks: {
        toolFocus: ctx.conversation.toolFocus.storeFor(sessionId),
        subjectPanel: registryOf(sessionId)?.panel ?? { subscribe: () => () => {}, getSnapshot: () => false },
        savedTemplates,
        templateReveal: templateSaveNotice.hooks.templateReveal,
      },
      refreshTemplates,
      clearTemplateReveal: templateSaveNotice.clearReveal,
      takeFocus: () => { focusImage2(sessionId, IMAGE2_TOOL_ID) },
      saveTemplate,
      ...templateVerbs,
      listHistory: async () => {
        const result = await ctx.remote.image2.list({})
        if (!result.ok) throw /* plain-error: apply throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2.list failed')
        return result.value.value.items
      },
      setFavorite: async (jobId: Parameters<typeof ctx.remote.image2.setFavorite>[0]['jobId'], favorite: boolean) => {
        const result = await ctx.remote.image2.setFavorite({ jobId, favorite })
        if (!result.ok) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(result.error.code)
      },
      deleteJob: async (jobId: Parameters<typeof ctx.remote.image2.delete>[0]['jobId']) => {
        const result = await ctx.remote.image2.delete({ jobId })
        if (!result.ok) throw /* plain-error: apply throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2.delete failed')
      },
      attachImages: (refs: readonly ImageAttachmentRef[]) => attachImages(sessionId, refs),
      listReferences: () => attachmentsOf(sessionId),
      listSubjectHistory: () => sessionHistory(sessionId),
      loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) =>
        ctx.conversation.resolveImage(sessionId, ref, variant),
      createSubject: (name: string, pick: Image2SubjectPick) => { createSubject(sessionId, name, pick) },
      closeSubjectPanel: () => { registryOf(sessionId)?.setPanelOpen(false) },
      reedit: (jobId: Image2JobId, options?: { readonly replace?: boolean }) => reedit(sessionId, jobId, options),
      bindRefill: (restore: (next: Image2RefillSettings) => void) => {
        refillBindings.set(sessionId, restore)
        return () => {
          if (refillBindings.get(sessionId) === restore) refillBindings.delete(sessionId)
        }
      },
    }),
  }, Image2Dock))

  ctx.slots.inject('conversation.input.attachments.structured', () => ctx.slots.register({
    name: 'conversation.input.attachments.structured',
    locale: NS,
    store: image2Store,
  }, StructuredAttachments))

  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'image2-job',
    locale: NS,
    inject: (sessionId: SessionId): Image2JobInjected => ({
      loadImage: (attachment: ImageAttachmentRef, variant: ImageDisplayVariant) =>
        ctx.conversation.resolveImage(sessionId, attachment, variant),
      saveTemplate,
      retrySlot: (
        jobId: Parameters<typeof ctx.remote.image2.retrySlot>[0]['jobId'],
        index: number,
        model?: Parameters<typeof ctx.remote.image2.retrySlot>[0]['model'],
      ) =>
        ctx.remote.image2.retrySlot({ sessionId, jobId, index, ...model === undefined ? {} : { model } }).then((result) => {
          if (!result.ok) {
            throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(transportFailureText(result.error))
          }
          if (!result.value.ok) {
            throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(jobFailureText(result.value.error.code))
          }
        }),
      useAsReference: (images: readonly ImageAttachmentRef[]) =>
        useImagesAsReferences(ctx, sessionId, images),
      split: splitVerbs(sessionId),
      splitLayers: (image: Image2GenerateImage) => {
        void commitLayers(sessionId, image).catch((error: unknown) => { reportLayerSplitFailure(sessionId, error) })
      },
      reedit: (jobId: Image2JobId, options?: { readonly replace?: boolean }) => reedit(sessionId, jobId, options),
      recordUiAction,
    }),
  }, Image2JobNode))

  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'image2-split',
    locale: NS,
    inject: (sessionId: SessionId) => ({
      loadImage: (attachment: ImageAttachmentRef, variant: ImageDisplayVariant) =>
        ctx.conversation.resolveImage(sessionId, attachment, variant),
      useAsReference: (images: readonly ImageAttachmentRef[]) =>
        useImagesAsReferences(ctx, sessionId, images),
      split: splitVerbs(sessionId),
      recordUiAction,
    }),
  }, Image2SplitNode))

  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'image2-layers',
    locale: NS,
    inject: (sessionId: SessionId) => ({
      loadImage: (attachment: ImageAttachmentRef, variant: ImageDisplayVariant) =>
        ctx.conversation.resolveImage(sessionId, attachment, variant),
      retryLayerSplit: (task: Image2LayerTask) => commitLayers(sessionId, task.source, {
        splitId: task.splitId,
        attempt: task.attempt,
      }),
      consumeLayerReveal,
      hooks: { connectionState, layerReveal },
    }),
  }, Image2LayerNode))

  ctx.slots.inject('tool.call.imagePrompt.actions', () => ctx.slots.register({
    name: 'tool.call.imagePrompt.actions',
    id: IMAGE2_TOOL_ID,
    locale: NS,
    store: image2Store,
    inject: (sessionId: SessionId) => ({
      setFocus: () => { focusImage2(sessionId, IMAGE2_TOOL_ID) },
    }),
  }, Image2UsePrompt))

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: CHARACTER_DESK_TOOL_ID,
    order: 40.5,
    locale: NS,
    label: () => t('character.chip.label'),
    inject: () => ({}),
  }, CharacterDeskChip))

  ctx.slots.inject('conversation.localActivity', () => ctx.slots.register({
    name: 'conversation.localActivity',
    id: 'character-desk',
    locale: NS,
    inject: () => ({
      generate: async (request: Image2CharacterGenerateRequest) => {
        const result = await ctx.remote.image2.characterGenerate(request)
        if (!result.ok) return { ok: false as const, error: { code: 'character-desk-failed' as const, message: result.error.message } }
        return result.value
      },
    }),
  }, CharacterDesk))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'image2.template-save-toast',
    locale: NS,
    inject: () => ({
      hooks: { savedNotice: templateSaveNotice.hooks.savedNotice },
      dismiss: templateSaveNotice.dismiss,
      requestReveal: templateSaveNotice.requestReveal,
    }),
  }, Image2TemplateSaveToast))

}
