/** Browser-owned video remake draft for one retained conversation. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ComposerSubmitRequest, DraftAttachmentId, DraftSnapshot, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { RemakeMode } from '../record.ts'
import { createLatestVideoPicker, type RemakeLibraryAsset, type RemakeLibraryBridge } from './library-bridge.ts'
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
  readonly pendingVideo?: RemakeLibraryAsset | undefined
  readonly active: boolean
  readonly mode: RemakeMode | null
  readonly materials: readonly DraftMaterial[]
  readonly pendingImages: readonly PendingImage[]
  readonly problem?: MaterialProblem
  readonly submitting?: boolean | undefined
  readonly submitError?: string | undefined
}

const empty: RemakeDraft = { active: false, mode: null, materials: [], pendingImages: [] }
const acceptedVideo = /\.(mp4|mov|webm)$/iu
const acceptedImage = /\.(jpe?g|png|webp|avif)$/iu
const acceptedVideoMime = new Set(['video/mp4', 'video/quicktime', 'video/webm'])
const acceptedImageMime = new Map<string, string>([
  ['image/jpeg', 'image/jpeg'],
  ['image/jpg', 'image/jpeg'],
  ['image/png', 'image/png'],
  ['image/webp', 'image/webp'],
  ['image/avif', 'image/avif'],
])

function isAcceptedVideo(file: File): boolean {
  return file.size > 0 && (acceptedVideo.test(file.name) || acceptedVideoMime.has(file.type.toLowerCase()))
}

function isAcceptedImage(file: File): boolean {
  return file.size > 0 && (acceptedImage.test(file.name) || acceptedImageMime.has(file.type.toLowerCase()))
}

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
  const accept = role === 'source' ? isAcceptedVideo : isAcceptedImage
  if (files.some(file => !accept(file))) return role === 'source' ? 'videoType' : 'imageType'
  if (files.length + retained > 16) return 'tooManyFiles'
  return undefined
}

interface ParkedDraft {
  readonly document: DraftSnapshot
  readonly attachmentIds: readonly DraftAttachmentId[]
}

interface RemakeDraftController {
  readonly pickVideo: (asset: RemakeLibraryAsset) => Promise<void>
  readonly state: ObservableSnapshot<RemakeDraft>
  readonly select: (mode: RemakeMode, onReturn?: () => void) => boolean
  readonly replace: (role: RemakeRole, files: readonly File[]) => boolean
  readonly addImages: (files: readonly File[]) => void
  readonly retryImage: (id: string) => void
  readonly assignImage: (id: string, role: 'product' | 'person') => void
  readonly removePendingImage: (id: string) => void
  readonly moveImage: (id: DraftAttachmentId) => void
  readonly swapImages: () => void
  readonly clearAll: () => void
  readonly getNotes: () => string
  readonly setNotes: (text: string) => void
  readonly submit: (notes: string) => Promise<SubmitOutcome>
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
 * @param onSubmittedMaterials - archive accepted uploads in the media library.
 * @param fetchVideo - download a selected library video with cancellation support.
 * @returns the observable draft, its edit actions, and their scope disposer.
 */
export function createRemakeDraft(
  ctx: Context,
  binding: SessionBinding,
  t: TranslateNS<'videoRemake'>,
  onSubmittedMaterials?: (materials: readonly DraftMaterial[]) => void,
  fetchVideo?: RemakeLibraryBridge['fetchFile'],
): RemakeDraftController {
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
  let submitController: AbortController | undefined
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
    let excludedRole: 'product' | 'person' | undefined
    if (mode === 'product') excludedRole = 'person'
    else if (mode === 'person') excludedRole = 'product'
    if (excludedRole !== undefined) remove(current.materials.filter(item => item.role === excludedRole))
    const materials = current.materials.filter(item => item.role !== excludedRole)
    if (mode !== current.mode) {
      for (const controller of classifications.values()) controller.abort()
      classifications.clear()
    }
    state.set({
      active: true,
      mode,
      materials,
      pendingVideo: current.pendingVideo,
      pendingImages: mode === current.mode
        ? current.pendingImages
        : current.pendingImages.map(item => ({ ...item, status: 'failed' })),
    })
    return true
  }
  const videoPicker = fetchVideo === undefined ? undefined : createLatestVideoPicker(
    fetchVideo,
    (file) => { replace('source', [file]) },
    (pendingVideo, failed) => {
      const current = state.getSnapshot()
      if (current.pendingVideo === pendingVideo && !failed) return
      const { submitError: _previous, ...base } = current
      if (failed) {
        remove(current.materials.filter(item => item.role === 'source'))
        attempt = undefined
      }
      state.set({
        ...base, pendingVideo,
        materials: failed ? current.materials.filter(item => item.role !== 'source') : current.materials,
        ...(failed ? { submitError: t('studioVideoFailed') } : {}),
      })
    },
  )
  const pickVideo = async (asset: RemakeLibraryAsset): Promise<void> => {
    const current = state.getSnapshot()
    if (current.active && !current.submitting) await videoPicker?.pick(asset)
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
    if (role === 'source') videoPicker?.cancel()
    remove(current.materials.filter(item => item.role === role))
    attempt = undefined
    state.set({
      active: true,
      mode: current.mode,
      pendingVideo: role === 'source' ? undefined : current.pendingVideo,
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
    const knownMediaType = acceptedImageMime.get(item.file.type.toLowerCase())
    let mediaType: string
    if (knownMediaType !== undefined) mediaType = knownMediaType
    else if (extension === 'jpg' || extension === 'jpeg') mediaType = 'image/jpeg'
    else if (extension === 'png') mediaType = 'image/png'
    else if (extension === 'webp') mediaType = 'image/webp'
    else mediaType = 'image/avif'
    void fetch('api/remake-image-classification', {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': mediaType, 'x-dsh-session-id': sessionId }, body: item.file, signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw /* plain-error: retryImage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('classification failed')
      const result: unknown = await response.json()
      if (typeof result !== 'object' || result === null || !('role' in result)
        || (result.role !== 'person' && result.role !== 'product')) throw /* plain-error: retryImage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('invalid classification')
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
    if (files.some(file => !isAcceptedImage(file))) {
      state.set({ ...current, problem: 'imageType' })
      return
    }
    if (files.length + current.materials.length + current.pendingImages.length > 16) {
      state.set({ ...current, problem: 'tooManyFiles' })
      return
    }
    const added: PendingImage[] = files.map(file => ({ id: randomUUID(), file, status: 'failed' }))
    state.set({
      active: current.active,
      pendingVideo: current.pendingVideo,
      mode: current.mode,
      materials: current.materials,
      pendingImages: [...current.pendingImages, ...added],
      ...(current.submitting ? { submitting: true } : {}),
    })
    for (const item of added) {
      if (current.mode === 'product' || current.mode === 'person') assignImage(item.id, current.mode)
      else retryImage(item.id)
    }
  }
  const moveImage = (id: DraftAttachmentId): void => {
    const current = state.getSnapshot()
    if (!current.active || current.mode !== 'both' || !isEditable() || current.submitting) return
    const item = current.materials.find(material => material.id === id)
    if (item === undefined || item.role === 'source') return
    const target = item.role === 'person' ? 'product' : 'person'
    attempt = undefined
    state.set({
      active: current.active,
      pendingVideo: current.pendingVideo,
      mode: current.mode,
      pendingImages: current.pendingImages,
      materials: current.materials.map(material => material.id === id ? { ...material, role: target } : material),
    })
  }
  const swapImages = (): void => {
    const current = state.getSnapshot()
    if (!current.active || current.mode !== 'both' || !isEditable() || current.submitting) return
    if (!current.materials.some(item => item.role === 'product' || item.role === 'person')) return
    attempt = undefined
    state.set({
      active: current.active,
      pendingVideo: current.pendingVideo,
      mode: current.mode,
      pendingImages: current.pendingImages,
      materials: current.materials.map((material) => {
        if (material.role === 'product') return { ...material, role: 'person' }
        if (material.role === 'person') return { ...material, role: 'product' }
        return material
      }),
    })
  }
  const clearAll = (): void => {
    const current = state.getSnapshot()
    if (!current.active || !isEditable() || current.submitting) return
    for (const controller of classifications.values()) controller.abort()
    classifications.clear()
    videoPicker?.cancel()
    remove(current.materials)
    attempt = undefined
    state.set({
      active: true,
      mode: current.mode,
      materials: [],
      pendingImages: [],
    })
  }
  const getNotes = (): string => input.state.getSnapshot().draft
  const setNotes = (text: string): void => {
    if (isCurrent() && isEditable() && !state.getSnapshot().submitting) input.setDraft(text)
  }

  const runSubmit = async (
    attachmentIds: readonly DraftAttachmentId[],
    rawNotes: string,
    signal: AbortSignal,
  ): Promise<SubmitOutcome> => {
    if (focus.getSnapshot() !== remakeTool || !isCurrent()) return { kind: 'error', text: t('notAvailable') }
    const { mode, materials, pendingImages, pendingVideo } = state.getSnapshot()
    if (pendingVideo !== undefined) return { kind: 'error', text: t('studioVideoLoading') }
    if (mode === null) return { kind: 'error', text: t('selectMode') }
    if (pendingImages.length > 0) return { kind: 'error', text: t('chooseImageRole') }
    if (attachmentIds.some(id => !materials.some(item => item.id === id))) {
      return { kind: 'error', text: t('looseFiles') }
    }
    const chosen = materials.filter(item => attachmentIds.includes(item.id))
    const roles = remakeRoles(mode)
    if (roles.some(role => !chosen.some(item => item.role === role))) return { kind: 'error', text: t('missingFiles') }
    const files = roles.flatMap(role => chosen.filter(item => item.role === role))
    const notes = rawNotes.trim()
    if (notes.length > 4000) return { kind: 'error', text: t('notesTooLong') }
    if (attempt?.notes !== notes) attempt = { id: randomUUID(), notes }
    try {
      await submitRemake(sessionId, { jobId: attempt.id, mode, notes, files }, signal)
    } catch {
      return { kind: 'error', text: t('failed') }
    }
    if (signal.aborted) return { kind: 'error', text: t('notAvailable') }
    onSubmittedMaterials?.(files)
    input.setDraft('')
    submitted = true
    if (focus.getSnapshot() === remakeTool) conversation.toolFocus.set(sessionId, null)
    return { kind: 'success' }
  }

  const submit = async (notes: string): Promise<SubmitOutcome> => {
    const current = state.getSnapshot()
    if (current.submitting) return { kind: 'error', text: t('failed') }
    const controller = new AbortController()
    submitController?.abort()
    submitController = controller
    const { submitError: _cleared, ...base } = current
    state.set({ ...base, submitting: true })
    try {
      const outcome = await runSubmit(input.state.getSnapshot().attachmentIds, notes, controller.signal)
      const latest = state.getSnapshot()
      const { submitError: _prevError, ...nextBase } = latest
      if (outcome.kind === 'error') {
        state.set({ ...nextBase, submitting: false, submitError: outcome.text })
      } else {
        state.set({ ...nextBase, submitting: false })
      }
      return outcome
    } finally {
      if (submitController === controller) submitController = undefined
    }
  }

  const dispatch = async (request: ComposerSubmitRequest): Promise<SubmitOutcome | null> => {
    if (request.composerFocus?.id !== remakeTool) return null
    return runSubmit(request.attachmentIds, request.draftText, request.signal)
  }

  const unregister = conversation.registerSubmitInterceptor(sessionId, dispatch)
  const stopFocus = focus.subscribe(() => {
    if (focus.getSnapshot() === remakeTool) return
    videoPicker?.cancel()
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
    videoPicker?.cancel()
    submitController?.abort()
    submitController = undefined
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
  return { state, select, openRemake, pickVideo, replace, addImages, retryImage, assignImage, removePendingImage, moveImage,
    swapImages, clearAll, getNotes, setNotes, submit, backToGeneration, exit, setPlaceholder, dispose }
}
