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

/** An image awaiting classification or a retry. */
export interface PendingImage {
  readonly id: string
  readonly file: File
  readonly status: 'classifying' | 'failed'
}

/** Localized validation messages emitted beside the material tiles. */
export type MaterialProblem = 'videoType' | 'imageType' | 'tooManyFiles' | 'oneVideo'

/** Changes shown in the mode chip and in the composer attachment row. */
export interface RemakeDraft {
  readonly active: boolean
  readonly mode: RemakeMode | null
  readonly materials: readonly DraftMaterial[]
  readonly pendingImages: readonly PendingImage[]
  readonly problem?: MaterialProblem
}

const empty: RemakeDraft = { active: false, mode: null, materials: [], pendingImages: [] }
const acceptedVideo = /\.(mp4|mov|webm)$/iu
const acceptedImage = /\.(jpe?g|png|webp|avif)$/iu

/** Material slots used by the selected remake type, in upload order.
 * @param mode - the selected remake type.
 * @returns the slots that require at least one file.
 */
export function remakeRoles(mode: RemakeMode): readonly RemakeRole[] {
  return mode === 'both' ? ['source', 'product', 'person'] : ['source', mode]
}

/** Check the incoming files in one role before adding them to the draft.
 * @param role - the material slot receiving the files.
 * @param files - new files for the slot.
 * @param retained - how many other files the editor will keep.
 * @returns the first local validation failure, or undefined.
 */
export function remakeFileProblem(role: RemakeRole, files: readonly File[], retained: number): MaterialProblem | undefined {
  if (role === 'source' && files.length > 1) return 'oneVideo'
  const accepted = role === 'source' ? acceptedVideo : acceptedImage
  if (files.some(file => file.size === 0 || !accepted.test(file.name))) return role === 'source' ? 'videoType' : 'imageType'
  if (files.length + retained > 16) return 'tooManyFiles'
  return undefined
}

interface ParkedDraft {
  readonly document: DraftSnapshot
  readonly attachmentIds: readonly DraftAttachmentId[]
}

interface RemakeDraftController {
  readonly state: ObservableSnapshot<RemakeDraft>
  readonly select: (mode: RemakeMode, onReturn?: () => void) => boolean
  readonly replace: (role: RemakeRole, files: readonly File[]) => boolean
  readonly addImages: (files: readonly File[]) => void
  readonly retryImage: (id: string) => void
  readonly assignImage: (id: string, role: 'product' | 'person') => void
  readonly removePendingImage: (id: string) => void
  readonly moveImage: (id: DraftAttachmentId) => void
  readonly openRemake: (onReturn: () => void) => boolean
  readonly backToGeneration: () => void
  readonly exit: () => void
  readonly setPlaceholder: (text: string) => void
  readonly dispose: () => void
}

/** Create and route one draft, classifying images before the ordinary Send action.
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
  const classifications = new Map<string, AbortController>()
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
  const openRemake = (onReturn: () => void): boolean => select(state.getSnapshot().mode ?? 'product', onReturn)
  const exit = (): void => {
    if (focus.getSnapshot() === remakeTool && isEditable()) conversation.toolFocus.set(sessionId, null)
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
    const excludedRole = mode === 'product' ? 'person' : mode === 'person' ? 'product' : undefined
    if (excludedRole !== undefined) remove(current.materials.filter(item => item.role === excludedRole))
    const materials = current.materials.filter(item => item.role !== excludedRole)
    if (mode !== current.mode) {
      for (const controller of classifications.values()) controller.abort()
      classifications.clear()
    }
    state.set({ active: true, mode, materials, pendingImages: mode === current.mode ? current.pendingImages
      : current.pendingImages.map(item => ({ ...item, status: 'failed' })) })
    return true
  }
  const replace = (role: RemakeRole, files: readonly File[]): boolean => {
    const current = state.getSnapshot()
    if (focus.getSnapshot() !== remakeTool || current.mode === null || input.state.getSnapshot().phase !== 'plain'
      || (role === 'product' && current.mode === 'person') || (role === 'person' && current.mode === 'product')) return false
    const retained = current.materials.filter(item => item.role !== role)
    const problem = remakeFileProblem(role, files, retained.length)
    if (problem !== undefined) {
      state.set({ ...current, problem })
      return false
    }
    const added = conversation.createDrafts(sessionId, files, { upload: 'manual', kind: 'file' })
    if (!input.addAttachments(added.map(item => item.id))) {
      conversation.releaseDraftAttachments(added)
      return false
    }
    remove(current.materials.filter(item => item.role === role))
    attempt = undefined
    state.set({
      active: true,
      mode: current.mode,
      materials: [...retained, ...added.map(item => ({ id: item.id, file: item.file, role }))],
      pendingImages: current.pendingImages,
    })
    return true
  }

  const removePendingImage = (id: string): void => {
    classifications.get(id)?.abort()
    classifications.delete(id)
    const current = state.getSnapshot()
    state.set({ ...current, pendingImages: current.pendingImages.filter(item => item.id !== id) })
  }
  const assignImage = (id: string, role: 'product' | 'person'): void => {
    const current = state.getSnapshot()
    const item = current.pendingImages.find(candidate => candidate.id === id)
    if (item === undefined || (role === 'person' && current.mode === 'product') || (role === 'product' && current.mode === 'person')) return
    const files = current.materials.filter(material => material.role === role).map(material => material.file)
    if (replace(role, [...files, item.file])) removePendingImage(id)
    else state.set({ ...state.getSnapshot(), pendingImages: state.getSnapshot().pendingImages.map(candidate => candidate.id === id
      ? { ...candidate, status: 'failed' } : candidate) })
  }
  const retryImage = (id: string): void => {
    const current = state.getSnapshot()
    const item = current.pendingImages.find(candidate => candidate.id === id)
    if (item === undefined || !current.active || !isEditable() || classifications.has(id)) return
    const controller = new AbortController()
    classifications.set(id, controller)
    state.set({ ...current, pendingImages: current.pendingImages.map(candidate => candidate.id === id
      ? { ...candidate, status: 'classifying' } : candidate) })
    const extension = item.file.name.toLowerCase().split('.').pop()
    const mediaType = extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg'
      : extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/avif'
    void fetch('api/remake-image-classification', {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': mediaType, 'x-dsh-session-id': sessionId }, body: item.file, signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error('classification failed')
      const result: unknown = await response.json()
      if (typeof result !== 'object' || result === null || !('role' in result)
        || (result.role !== 'person' && result.role !== 'product')) throw new Error('invalid classification')
      if (classifications.get(id) !== controller || !isCurrent() || focus.getSnapshot() !== remakeTool) return
      classifications.delete(id)
      assignImage(id, result.role)
    }).catch(() => {
      if (classifications.get(id) !== controller) return
      classifications.delete(id)
      const latest = state.getSnapshot()
      state.set({ ...latest, pendingImages: latest.pendingImages.map(candidate => candidate.id === id
        ? { ...candidate, status: 'failed' } : candidate) })
    })
  }
  const addImages = (files: readonly File[]): void => {
    const current = state.getSnapshot()
    if (!current.active || !isEditable() || files.length === 0) return
    if (files.some(file => file.size === 0 || !acceptedImage.test(file.name))) {
      state.set({ ...current, problem: 'imageType' })
      return
    }
    if (files.length + current.materials.length + current.pendingImages.length > 16) {
      state.set({ ...current, problem: 'tooManyFiles' })
      return
    }
    const added: PendingImage[] = files.map(file => ({ id: randomUUID(), file, status: 'failed' }))
    state.set({ ...current, pendingImages: [...current.pendingImages, ...added] })
    for (const item of added) {
      if (current.mode === 'product' || current.mode === 'person') assignImage(item.id, current.mode)
      else retryImage(item.id)
    }
  }
  const moveImage = (id: DraftAttachmentId): void => {
    const current = state.getSnapshot()
    if (!current.active || current.mode !== 'both' || !isEditable()) return
    const item = current.materials.find(material => material.id === id)
    if (item === undefined || item.role === 'source') return
    const target = item.role === 'person' ? 'product' : 'person'
    attempt = undefined
    state.set({ ...current, materials: current.materials.map(material => material.id === id ? { ...material, role: target } : material) })
  }

  const dispatch = async (request: ComposerSubmitRequest): Promise<SubmitOutcome | null> => {
    const active = focus.getSnapshot() === remakeTool
    if (request.composerFocus?.id !== remakeTool) return null
    if (!active || ctx.sessions.binding(sessionId) !== binding) return { kind: 'error', text: t('notAvailable') }
    const { mode, materials, pendingImages } = state.getSnapshot()
    if (mode === null) return { kind: 'error', text: t('selectMode') }
    if (pendingImages.length > 0) return { kind: 'error', text: t('chooseImageRole') }
    if (request.attachmentIds.some(id => !materials.some(item => item.id === id))) {
      return { kind: 'error', text: t('looseFiles') }
    }
    const chosen = materials.filter(item => request.attachmentIds.includes(item.id))
    const roles = remakeRoles(mode)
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
    for (const controller of classifications.values()) controller.abort()
    classifications.clear()
    const current = state.getSnapshot()
    if (current.pendingImages.some(item => item.status === 'classifying')) state.set({ ...current,
      pendingImages: current.pendingImages.map(item => ({ ...item, status: 'failed' })) })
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
    for (const controller of classifications.values()) controller.abort()
    classifications.clear()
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
  return { state, select, openRemake, replace, addImages, retryImage, assignImage, removePendingImage, moveImage,
    backToGeneration, exit, setPlaceholder, dispose }
}
