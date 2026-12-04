/** Browser-owned video remake draft for one retained conversation. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ComposerSubmitRequest, DraftAttachmentId, DraftSnapshot, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { RemakeMode } from '../record.ts'
import { submitRemake, type RemakeSubmission } from './submit.ts'

/** Focused composer entry that owns remake material and Send. */
export const remakeTool = 'video-remake'

/** One of the distinct material roles expected by the Gateway. */
export type RemakeRole = RemakeSubmission['files'][number]['role']

/** Browser files and their owned composer draft IDs, in pick order within each role. */
export interface DraftMaterial {
  readonly id: DraftAttachmentId
  readonly file: File
  readonly role: RemakeRole
}

/** Localized validation messages emitted beside the material tiles. */
export type MaterialProblem = 'videoType' | 'imageType' | 'tooManyFiles'

/** Changes shown in the mode chip and in the composer attachment row. */
export interface RemakeDraft {
  readonly active: boolean
  readonly mode: RemakeMode | null
  readonly materials: readonly DraftMaterial[]
  readonly problem?: MaterialProblem
}

const empty: RemakeDraft = { active: false, mode: null, materials: [] }
const acceptedVideo = /\.(mp4|mov|webm)$/iu
const acceptedImage = /\.(jpe?g|png|webp|avif)$/iu

interface ParkedDraft {
  readonly document: DraftSnapshot
  readonly attachmentIds: readonly DraftAttachmentId[]
}

interface RemakeDraftController {
  readonly state: ObservableSnapshot<RemakeDraft>
  readonly select: (mode: RemakeMode, onReturn?: () => void) => boolean
  readonly replace: (role: RemakeRole, files: readonly File[]) => void
  readonly backToGeneration: () => void
  readonly setPlaceholder: (text: string) => void
  readonly dispose: () => void
}

/** Create and route one draft without uploading until the ordinary Send action.
 * @param ctx - client scope with conversation intake and submit services.
 * @param binding - the Session generation that owns its browser files.
 * @param t - locale for the composer Send outcome.
 * @returns the observable draft, its edit actions, and their scope disposer.
 */
export function createRemakeDraft(ctx: Context, binding: SessionBinding, t: TranslateNS<'videoRemake'>): RemakeDraftController {
  const { sessionId, session } = binding
  const conversation = ctx.conversation
  const focus = conversation.toolFocus.storeFor(sessionId)
  const input = conversation.input.for(binding.ctx)
  const state = createSnapshotStore<RemakeDraft>(empty)
  let attempt: { id: string; notes: string } | undefined
  let generationDraft: ParkedDraft | undefined
  let remakeDraft: ParkedDraft | undefined
  let returnToGeneration: (() => void) | undefined
  let submitted = false
  const isCurrent = (): boolean => ctx.sessions.binding(sessionId) === binding
  const isEditable = (): boolean => input.state.getSnapshot().phase === 'plain'
  const takeDraft = (): ParkedDraft => {
    const { attachmentIds } = input.state.getSnapshot()
    const document = input.draftSnapshot
    for (const id of attachmentIds) input.removeAttachment(id)
    return { document, attachmentIds }
  }
  const restoreDraft = (draft: ParkedDraft | undefined): void => {
    input.setDraft(draft?.document ?? '')
    if (draft !== undefined) input.addAttachments(conversation.resolveDraftAttachments(draft.attachmentIds).map(file => file.id))
  }
  const remove = (materials: readonly DraftMaterial[]): void => {
    for (const { id } of materials) {
      input.removeAttachment(id)
      conversation.releaseDraftAttachment(id)
    }
  }
  const restoreGeneration = (): void => {
    if (generationDraft === undefined || focus.getSnapshot() === remakeTool || !isCurrent() || !isEditable()) return
    const regular = generationDraft
    generationDraft = undefined
    const current = state.getSnapshot()
    if (submitted) {
      remove(current.materials)
      attempt = undefined
      remakeDraft = undefined
      state.set(empty)
    } else {
      remakeDraft = takeDraft()
      state.set({ ...current, active: false })
    }
    submitted = false
    restoreDraft(regular)
  }
  const backToGeneration = (): void => {
    if (focus.getSnapshot() === remakeTool && isEditable()) returnToGeneration?.()
  }
  const setPlaceholder = (text: string): void => {
    if (focus.getSnapshot() === remakeTool) conversation.toolPlaceholder.set(sessionId, text)
  }
  const select = (mode: RemakeMode, onReturn?: () => void): boolean => {
    if (!isCurrent() || !isEditable() || session.getSnapshot().subagent !== null) return false
    if (focus.getSnapshot() !== remakeTool) {
      if (onReturn === undefined || generationDraft !== undefined) return false
      returnToGeneration = onReturn
      generationDraft = takeDraft()
      conversation.toolFocus.set(sessionId, remakeTool, { hidesModelSeat: true, literalInput: true })
      restoreDraft(remakeDraft)
      remakeDraft = undefined
    }
    const current = state.getSnapshot()
    if (mode !== current.mode) attempt = undefined
    const removePeople = mode === 'product' && current.mode === 'both'
    if (removePeople) remove(current.materials.filter(item => item.role === 'person'))
    const materials = removePeople ? current.materials.filter(item => item.role !== 'person') : current.materials
    state.set({ active: true, mode, materials })
    return true
  }
  const replace = (role: RemakeRole, files: readonly File[]): void => {
    const current = state.getSnapshot()
    if (focus.getSnapshot() !== remakeTool || current.mode === null || input.state.getSnapshot().phase !== 'plain') return
    const accepted = role === 'source' ? acceptedVideo : acceptedImage
    const retained = current.materials.filter(item => item.role !== role)
    if (files.some(file => file.size === 0 || !accepted.test(file.name))) {
      state.set({ ...current, problem: role === 'source' ? 'videoType' : 'imageType' })
      return
    }
    if (files.length + retained.length > 16) {
      state.set({ ...current, problem: 'tooManyFiles' })
      return
    }
    const added = conversation.createDrafts(sessionId, files, { upload: 'manual', kind: 'file' })
    if (!input.addAttachments(added.map(item => item.id))) {
      conversation.releaseDraftAttachments(added)
      return
    }
    remove(current.materials.filter(item => item.role === role))
    attempt = undefined
    state.set({
      active: true,
      mode: current.mode,
      materials: [...retained, ...added.map(item => ({ id: item.id, file: item.file, role }))],
    })
  }

  const dispatch = async (request: ComposerSubmitRequest): Promise<SubmitOutcome | null> => {
    const active = focus.getSnapshot() === remakeTool
    if (request.composerFocus?.id !== remakeTool) return null
    if (!active || ctx.sessions.binding(sessionId) !== binding) return { kind: 'error', text: t('notAvailable') }
    const { mode, materials } = state.getSnapshot()
    if (mode === null) return { kind: 'error', text: t('selectMode') }
    if (request.attachmentIds.some(id => !materials.some(item => item.id === id))) {
      return { kind: 'error', text: t('looseFiles') }
    }
    const chosen = materials.filter(item => request.attachmentIds.includes(item.id))
    const roles: readonly RemakeRole[] = mode === 'both' ? ['source', 'product', 'person'] : ['source', 'product']
    if (roles.some(role => !chosen.some(item => item.role === role))) return { kind: 'error', text: t('missingFiles') }
    const files = roles.flatMap(role => chosen.filter(item => item.role === role))
    const notes = request.draftText.trim()
    if (notes.length > 4000) return { kind: 'error', text: t('notesTooLong') }
    if (attempt?.notes !== notes) attempt = { id: randomUUID(), notes }
    try {
      await submitRemake(sessionId, { jobId: attempt.id, mode, notes, files }, request.signal)
    } catch {
      return { kind: 'error', text: t('failed') }
    }
    if (request.signal.aborted) return { kind: 'error', text: t('notAvailable') }
    submitted = true
    if (focus.getSnapshot() === remakeTool) conversation.toolFocus.set(sessionId, null)
    return { kind: 'success' }
  }

  const unregister = conversation.registerSubmitInterceptor(sessionId, dispatch)
  const stopFocus = focus.subscribe(() => {
    if (focus.getSnapshot() === remakeTool) return
    if (conversation.toolPlaceholder.storeFor(sessionId).getSnapshot() === t('notes')) {
      conversation.toolPlaceholder.set(sessionId, null)
    }
    restoreGeneration()
  })
  const stopInput = input.state.subscribe(() => {
    if (generationDraft === undefined || !isEditable() || focus.getSnapshot() === remakeTool) return
    // The shell publishes the accepted Send after clearing its document and attachment ids.
    queueMicrotask(restoreGeneration)
  })
  const dispose = (): void => {
    if (focus.getSnapshot() === remakeTool) conversation.toolFocus.set(sessionId, null)
    stopInput()
    stopFocus()
    unregister()
    for (const id of generationDraft?.attachmentIds ?? []) conversation.releaseDraftAttachment(id)
    for (const id of remakeDraft?.attachmentIds ?? []) conversation.releaseDraftAttachment(id)
    remove(state.getSnapshot().materials)
    generationDraft = undefined
    remakeDraft = undefined
  }
  return { state, select, replace, backToGeneration, setPlaceholder, dispose }
}
