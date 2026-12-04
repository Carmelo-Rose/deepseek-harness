/** Session-scoped video drafts; model capabilities remain Host-owned. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { VideoAspectRatio, VideoInputMode, VideoModelDescriptor, VideoModelId, VideoResolution } from '@deepseek-ai/dsh-tool-generate-video/types'

/** Shared composer entry identity. */
export const VIDEO_TOOL_ID = 'generate-video'
/** Prompt starters independent of the selected generation workflow. */
export const PROMPT_TEMPLATE_IDS = ['product', 'lifestyle', 'cinematic'] as const
/** Workflows selectable in the parameters panel. */
export const VIDEO_TEMPLATE_IDS = ['standard', 'hat-reference-v1'] as const
/** Editable prompt starter. */
export type VideoTemplateId = 'standard' | typeof PROMPT_TEMPLATE_IDS[number]
/** User choices retained for one Session. */
export interface VideoSettings {
  model: VideoModelId | null
  requireModelSelection: boolean
  template: VideoTemplateId
  workflow: typeof VIDEO_TEMPLATE_IDS[number]
  aspectRatio: VideoAspectRatio | null
  resolution: VideoResolution | null
  duration: number
  useImages: boolean
  audioUrls: string
  inputMode: VideoInputMode
  firstFrameIndex: number
  lastFrameIndex: number
  startSeconds: number
  requireAudio: boolean
  seed: string
  promptSkill: boolean
  /** Reference-mode images in add order. `n` is not reused after a removal. */
  referenceItems: VideoReferenceItem[]
  /** First-frame attachment, independent of list position. */
  frameFirstId: DraftAttachmentId | null
  /** Last-frame attachment, independent of list position. */
  frameLastId: DraftAttachmentId | null
  /** Next unused reference number. */
  nextReference: number
  /** Increments when the material row should move focus to the add control. */
  focusAdd: number
}

/** One reference image and the number shown on it. */
export interface VideoReferenceItem {
  attachmentId: DraftAttachmentId
  n: number
}
/** Parameters recoverable from a generated video record. */
export interface VideoDraft {
  prompt: string
  model: VideoModelId | null
  aspectRatio: VideoAspectRatio
  resolution: VideoResolution
  duration: number
  inputMode: VideoInputMode
  seed: string
  promptSkill: boolean
  startSeconds: number
  requireAudio: boolean
}

type VideoActions = {
  setModel: (draft: VideoSettings, model: VideoModelDescriptor) => void
  setTemplate: (draft: VideoSettings, value: VideoTemplateId) => void
  setWorkflow: (draft: VideoSettings, value: VideoSettings['workflow']) => void
  setAspectRatio: (draft: VideoSettings, value: VideoAspectRatio) => void
  setResolution: (draft: VideoSettings, value: VideoResolution) => void
  setDuration: (draft: VideoSettings, value: number) => void
  setUseImages: (draft: VideoSettings, value: boolean) => void
  setAudioUrls: (draft: VideoSettings, value: string) => void
  setInputMode: (draft: VideoSettings, value: VideoInputMode) => void
  setFirstFrameIndex: (draft: VideoSettings, value: number) => void
  setLastFrameIndex: (draft: VideoSettings, value: number) => void
  setStartSeconds: (draft: VideoSettings, value: number) => void
  setRequireAudio: (draft: VideoSettings, value: boolean) => void
  setSeed: (draft: VideoSettings, value: string) => void
  setPromptSkill: (draft: VideoSettings, value: boolean) => void
  addReference: (draft: VideoSettings, id: DraftAttachmentId) => void
  removeReference: (draft: VideoSettings, id: DraftAttachmentId) => void
  setFrame: (draft: VideoSettings, role: 'first' | 'last', id: DraftAttachmentId) => void
  clearFrame: (draft: VideoSettings, role: 'first' | 'last') => void
  requestMaterialsFocus: (draft: VideoSettings) => void
  restore: (draft: VideoSettings, value: VideoDraft) => void
}

/**
 * Output fields `setModel` writes for one catalog entry.
 * @param settings - stored ratio, resolution, and duration before the switch.
 * @param model - catalog entry being selected.
 * @returns the ratio, resolution, and duration that entry can accept.
 */
export function videoModelAdjustment(settings: Pick<VideoSettings, 'aspectRatio' | 'resolution' | 'duration'>, model: VideoModelDescriptor): {
  aspectRatio: VideoAspectRatio
  resolution: VideoResolution
  duration: number
} {
  const aspectRatio = settings.aspectRatio !== null && model.aspectRatios.includes(settings.aspectRatio)
    ? settings.aspectRatio
    : model.defaults.aspectRatio
  const range = model.resolutions.find(value => value.id === settings.resolution)
    ?? model.resolutions.find(value => value.id === model.defaults.resolution)
  if (range === undefined) throw new Error('video settings: model catalog is missing its default resolution')
  return {
    aspectRatio,
    resolution: range.id,
    duration: Math.max(range.minSeconds, Math.min(settings.duration, range.maxSeconds)),
  }
}

/**
 * Whether a frames submission names the saved first and last attachments.
 * A length other than two stays on the existing quantity check.
 * Two ids are accepted only when they are those saved roles, in either order.
 * A missing role is not filled from another attachment.
 */
export type FrameRoleDecision =
  | { readonly ok: true, readonly firstId: DraftAttachmentId, readonly lastId: DraftAttachmentId }
  | { readonly ok: false, readonly reason: 'count' | 'roles' }

/**
 * Choose the saved frame roles, or refuse to invent them from list position.
 * @param settings - saved frame roles.
 * @param attachmentIds - ids this frames submission would send.
 * @returns the two role ids, or why they cannot be chosen.
 */
export function frameRoleDecision(
  settings: Pick<VideoSettings, 'frameFirstId' | 'frameLastId'>,
  attachmentIds: readonly DraftAttachmentId[],
): FrameRoleDecision {
  if (attachmentIds.length !== 2) return { ok: false, reason: 'count' }
  const firstId = settings.frameFirstId
  const lastId = settings.frameLastId
  if (firstId === null || lastId === null || firstId === lastId) return { ok: false, reason: 'roles' }
  const ids = new Set(attachmentIds)
  if (ids.size !== 2 || !ids.has(firstId) || !ids.has(lastId)) return { ok: false, reason: 'roles' }
  return { ok: true, firstId, lastId }
}

/**
 * Attachment ids the active material mode submits.
 * Reference mode keeps its numbered images and anything not saved as a frame.
 * Frame mode lists the saved roles, then attachments that belong to neither mode.
 * That order is not a role assignment; {@link frameRoleDecision} accepts only the saved pair.
 * @param settings - per-mode bindings.
 * @param requested - draft attachment ids on this Send.
 * @returns ids in submission order.
 */
export function materialAttachmentIds(settings: Pick<VideoSettings, 'inputMode' | 'referenceItems' | 'frameFirstId' | 'frameLastId'>, requested: readonly DraftAttachmentId[]): DraftAttachmentId[] {
  const frames = [settings.frameFirstId, settings.frameLastId].filter((id): id is DraftAttachmentId => id !== null)
  const references = settings.referenceItems.map(item => item.attachmentId)
  const referenceIds = new Set<string>(references)
  const frameIds = new Set<string>(frames)
  const rest = requested.filter(id => !referenceIds.has(id) && !frameIds.has(id))
  if (settings.inputMode === 'frames') return [...frames.filter(id => requested.includes(id)), ...rest]
  if (settings.inputMode === 'references') return [...references.filter(id => requested.includes(id)), ...rest]
  return [...requested]
}

/**
 * Create a scoped interaction store without copying the server model catalog.
 * @returns the store handle shared by composer and result cards.
 */
export function createVideoStore(): EngineStoreHandle<VideoSettings, VideoActions> {
  return defineStore({
    init: (): VideoSettings => ({
      model: null, requireModelSelection: false, template: 'standard', workflow: 'standard', aspectRatio: null, resolution: null,
      duration: 5, useImages: true, audioUrls: '', inputMode: 'references', firstFrameIndex: 0, lastFrameIndex: 1,
      startSeconds: 0, requireAudio: false, seed: '', promptSkill: true,
      referenceItems: [], frameFirstId: null, frameLastId: null, nextReference: 1, focusAdd: 0,
    }),
    actions: {
      setModel: (draft, model) => {
        const next = videoModelAdjustment(draft, model)
        draft.model = model.id
        draft.requireModelSelection = false
        draft.aspectRatio = next.aspectRatio
        draft.resolution = next.resolution
        draft.duration = next.duration
      },
      setTemplate: (draft, value) => { draft.template = value },
      setWorkflow: (draft, value) => { draft.workflow = value },
      setAspectRatio: (draft, value) => { draft.aspectRatio = value },
      setResolution: (draft, value) => { draft.resolution = value },
      setDuration: (draft, value) => { draft.duration = value },
      setUseImages: (draft, value) => { draft.useImages = value },
      setAudioUrls: (draft, value) => { draft.audioUrls = value },
      setInputMode: (draft, value) => { draft.inputMode = value },
      setFirstFrameIndex: (draft, value) => { draft.firstFrameIndex = value },
      setLastFrameIndex: (draft, value) => { draft.lastFrameIndex = value },
      setStartSeconds: (draft, value) => { draft.startSeconds = value },
      setRequireAudio: (draft, value) => { draft.requireAudio = value },
      setSeed: (draft, value) => { draft.seed = value },
      setPromptSkill: (draft, value) => { draft.promptSkill = value },
      addReference: (draft, id) => {
        if (draft.referenceItems.some(item => item.attachmentId === id)) return
        draft.referenceItems.push({ attachmentId: id, n: draft.nextReference })
        draft.nextReference += 1
      },
      removeReference: (draft, id) => {
        draft.referenceItems = draft.referenceItems.filter(item => item.attachmentId !== id)
      },
      setFrame: (draft, role, id) => {
        if (role === 'first') {
          draft.frameFirstId = id
          if (draft.frameLastId === id) draft.frameLastId = null
        } else {
          draft.frameLastId = id
          if (draft.frameFirstId === id) draft.frameFirstId = null
        }
      },
      clearFrame: (draft, role) => {
        if (role === 'first') draft.frameFirstId = null
        else draft.frameLastId = null
      },
      requestMaterialsFocus: (draft) => { draft.focusAdd += 1 },
      restore: (draft, value) => {
        Object.assign(draft, value, {
          requireModelSelection: value.model === null, template: 'standard', workflow: 'standard', useImages: true, audioUrls: '',
          referenceItems: [], frameFirstId: null, frameLastId: null,
        })
      },
    },
  })
}

/**
 * Parse optional audio links using the selected model's limit.
 * @param value - one public audio URL per line.
 * @param limit - maximum number declared by the model catalog.
 * @returns URLs, or null when syntax or count is invalid.
 */
export function audioReferences(value: string, limit: number): string[] | null {
  const urls = value.split(/\r?\n/u).map(line => line.trim()).filter(Boolean)
  if (urls.length > limit) return null
  for (const value of urls) {
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    } catch (error) {
      if (error instanceof TypeError) return null
      throw error
    }
  }
  return urls
}

/**
 * Read historical or current tool arguments without attributing a missing model.
 * @param argsRaw - serialized tool arguments.
 * @returns editable settings, or null for incomplete/unsupported data.
 */
export function videoDraftOf(argsRaw: string): VideoDraft | null {
  let value: unknown
  try { value = JSON.parse(argsRaw) } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
  if (typeof value !== 'object' || value === null || !('prompt' in value) || typeof value.prompt !== 'string' || !value.prompt.trim()) return null
  const rawRatio = 'aspectRatio' in value ? value.aspectRatio : 'landscape'
  const aspectRatio = rawRatio === 'landscape' ? '16:9' : rawRatio === 'portrait' ? '9:16' : rawRatio
  if (aspectRatio !== '16:9' && aspectRatio !== '9:16' && aspectRatio !== '21:9' && aspectRatio !== '4:3' && aspectRatio !== '1:1' && aspectRatio !== '3:4') return null
  const resolution = 'resolution' in value ? value.resolution : '768p'
  if (resolution !== '480p' && resolution !== '720p' && resolution !== '768p' && resolution !== '1080p') return null
  const duration = 'duration' in value ? value.duration : 5
  if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 1 || duration > 15) return null
  if (!('model' in value) && resolution === '1080p' && duration > 10) return null
  const mode = 'inputMode' in value ? value.inputMode : 'referenceVideoAttachmentId' in value ? 'video-reference'
    : 'firstFrame' in value || 'lastFrame' in value ? 'frames' : 'references'
  if (mode !== 'references' && mode !== 'frames' && mode !== 'video-reference') return null
  return {
    prompt: value.prompt, model: 'model' in value && typeof value.model === 'string' ? value.model as VideoModelId : null,
    aspectRatio, resolution, duration, inputMode: mode,
    seed: 'seed' in value && typeof value.seed === 'number' ? String(value.seed) : '',
    promptSkill: !('promptSkill' in value) || value.promptSkill !== false,
    startSeconds: 'startSeconds' in value && typeof value.startSeconds === 'number' && Number.isFinite(value.startSeconds) && value.startSeconds >= 0 ? value.startSeconds : 0,
    requireAudio: 'requireAudio' in value && value.requireAudio === true,
  }
}
