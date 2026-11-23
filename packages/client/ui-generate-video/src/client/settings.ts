/** Session-scoped video drafts; model capabilities remain Host-owned. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { VideoAspectRatio, VideoInputMode, VideoModelCatalog, VideoModelDescriptor, VideoModelId, VideoResolution } from '@deepseek-ai/dsh-tool-generate-video/types'
import type { VideoStyleId } from './video-styles.ts'

/** Shared composer entry identity. */
export const VIDEO_TOOL_ID = 'generate-video'
/**
 * Whether the composer Send calls the paid video vendor. While false the Studio
 * entry validates the request and records a local preview instead; the real
 * `send`/`remake` paths stay registered so enabling generation is this one flag.
 */
export const VIDEO_GENERATION_ENABLED = false
/** Style that runs the fixed hat reference-remake workflow instead of direct generation. */
export const HAT_STYLE_ID = 'hat-reference-v1'
/** Model the hat workflow always uses. */
export const HAT_MODEL_ID = 'minimax-h3'
/** Selected visual style; also chooses the hat workflow. */
export type VideoTemplateId = VideoStyleId

/** One validated request recorded instead of a vendor call while generation is disabled. */
export interface VideoDemoResult {
  style: VideoStyleId
  model: string
  materials: string
  aspectRatio: VideoAspectRatio | null
  resolution: VideoResolution | null
  duration: number | null
  prompt: string
}

/** User choices retained for one Session. */
export interface VideoSettings {
  model: VideoModelId | null
  requireModelSelection: boolean
  template: VideoTemplateId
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
  demoResult: VideoDemoResult | null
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
  setDemoResult: (draft: VideoSettings, value: VideoDemoResult | null) => void
  restore: (draft: VideoSettings, value: VideoDraft) => void
}

/**
 * Create a scoped interaction store without copying the server model catalog.
 * @returns the store handle shared by composer and result cards.
 */
export function createVideoStore(): EngineStoreHandle<VideoSettings, VideoActions> {
  return defineStore({
    init: (): VideoSettings => ({
      model: null, requireModelSelection: false, template: 'standard', aspectRatio: null, resolution: null,
      duration: 5, useImages: true, audioUrls: '', inputMode: 'references', firstFrameIndex: 0, lastFrameIndex: 1,
      startSeconds: 0, requireAudio: false, seed: '', promptSkill: true, demoResult: null,
    }),
    actions: {
      setModel: (draft, model) => {
        draft.model = model.id
        draft.requireModelSelection = false
        if (draft.aspectRatio === null || !model.aspectRatios.includes(draft.aspectRatio)) draft.aspectRatio = model.defaults.aspectRatio
        const range = model.resolutions.find(value => value.id === draft.resolution)
          ?? model.resolutions.find(value => value.id === model.defaults.resolution)
        if (range === undefined) throw new Error('video settings: model catalog is missing its default resolution')
        draft.resolution = range.id
        draft.duration = Math.max(range.minSeconds, Math.min(draft.duration, range.maxSeconds))
      },
      setTemplate: (draft, value) => { draft.template = value },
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
      setDemoResult: (draft, value) => { draft.demoResult = value },
      restore: (draft, value) => {
        Object.assign(draft, value, { requireModelSelection: value.model === null, template: 'standard', useImages: true, audioUrls: '', demoResult: null })
      },
    },
  })
}

/**
 * Whether the selected style runs the fixed hat reference-remake workflow.
 * @param settings - current Session video settings.
 * @returns true for the hat style.
 */
export function isHatStyle(settings: Pick<VideoSettings, 'template'>): boolean {
  return settings.template === HAT_STYLE_ID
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
  if (resolution !== '480p' && resolution !== '720p' && resolution !== '768p' && resolution !== '1080p' && resolution !== '2k') return null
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

/**
 * Resolve the model the composer currently targets, without falling back past the catalog.
 * @param catalog - Host model catalog, when loaded.
 * @param settings - current Session video settings.
 * @returns the selected capabilities, or undefined while unavailable.
 */
export function selectedVideoModel(catalog: VideoModelCatalog | undefined,
  settings: Pick<VideoSettings, 'model' | 'template'>): VideoModelDescriptor | undefined {
  const id = isHatStyle(settings) ? HAT_MODEL_ID : settings.model ?? catalog?.defaultModel
  return catalog?.models.find(value => value.id === id)
}
