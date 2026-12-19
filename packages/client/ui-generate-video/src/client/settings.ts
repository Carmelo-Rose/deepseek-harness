/** Session-scoped video drafts; model capabilities remain Host-owned. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { VideoAspectRatio, VideoInputMode, VideoModelDescriptor, VideoModelId, VideoResolution } from '@deepseek-ai/dsh-tool-generate-video/types'

/** Shared composer entry identity. */
export const VIDEO_TOOL_ID = 'generate-video'
/** Prompt starters independent of the selected generation workflow. */
export const PROMPT_TEMPLATE_IDS = ['product', 'lifestyle', 'cinematic'] as const
/** Workflows selectable in the ratio menu. */
export const VIDEO_TEMPLATE_IDS = ['standard'] as const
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
  restore: (draft: VideoSettings, value: VideoDraft) => void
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
    }),
    actions: {
      setModel: (draft, model) => {
        draft.model = model.id
        draft.requireModelSelection = false
        if (!model.inputModes.includes(draft.inputMode) && model.inputModes.includes('references')) {
          draft.inputMode = 'references'
          draft.startSeconds = 0
          draft.requireAudio = false
        }
        if (draft.aspectRatio === null || !model.aspectRatios.includes(draft.aspectRatio)) draft.aspectRatio = model.defaults.aspectRatio
        const range = model.resolutions.find(value => value.id === draft.resolution)
          ?? model.resolutions.find(value => value.id === model.defaults.resolution)
        if (range === undefined) throw /* plain-error: createVideoStore throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('video settings: model catalog is missing its default resolution')
        draft.resolution = range.id
        draft.duration = Math.max(range.minSeconds, Math.min(draft.duration, range.maxSeconds))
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
      restore: (draft, value) => {
        Object.assign(draft, value, {
          requireModelSelection: value.model === null, template: 'standard', workflow: 'standard',
          useImages: true, audioUrls: '', inputMode: 'references', startSeconds: 0, requireAudio: false,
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
  let aspectRatio: unknown
  if (rawRatio === 'landscape') aspectRatio = '16:9'
  else if (rawRatio === 'portrait') aspectRatio = '9:16'
  else aspectRatio = rawRatio
  if (aspectRatio !== '16:9' && aspectRatio !== '9:16' && aspectRatio !== '21:9' && aspectRatio !== '4:3' && aspectRatio !== '1:1' && aspectRatio !== '3:4') return null
  const resolution = 'resolution' in value ? value.resolution : '768p'
  if (resolution !== '480p' && resolution !== '720p' && resolution !== '768p' && resolution !== '1080p') return null
  const duration = 'duration' in value ? value.duration : 5
  if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 1 || duration > 15) return null
  if (!('model' in value) && resolution === '1080p' && duration > 10) return null
  let mode: unknown
  if ('inputMode' in value) mode = value.inputMode
  else if ('referenceVideoAttachmentId' in value) mode = 'video-reference'
  else if ('firstFrame' in value || 'lastFrame' in value) mode = 'frames'
  else mode = 'references'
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
