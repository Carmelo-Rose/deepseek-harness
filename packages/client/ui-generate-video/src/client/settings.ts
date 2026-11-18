/** User-selected video settings and compilation into one logged generation request. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import { VIDEO_STYLE_ORDER, type VideoStyleId } from './video-styles.ts'

/** Composer entry identity, shared by input and result handoffs. */
export const VIDEO_TOOL_ID = 'generate-video'
/** Default model identifier when the Host exposes no custom catalog. */
export const DEFAULT_VIDEO_MODEL = 'minimax-h3'
/** Orientations supported by the configured MiniMax H3 tool. */
export const ASPECT_RATIOS = ['landscape', 'portrait'] as const
/** Resolutions supported by the configured MiniMax H3 tool. */
export const RESOLUTIONS = ['480p', '768p', '1080p'] as const
/** Legacy shot-idea template subset retained for `VideoTemplates`. */
export const PROMPT_TEMPLATE_IDS = ['product', 'lifestyle', 'cinematic'] as const
/** Complete video style and template identifier list. */
export const VIDEO_TEMPLATE_IDS = VIDEO_STYLE_ORDER

/** One video composer template. */
export type VideoTemplateId = VideoStyleId

/** One local demo snapshot. It is not a generation result and is not written to the session. */
export interface VideoDemoResult {
  styleTitle: string
  material: string
  aspect: string
  resolution: string
  duration: string
  model: string
  prompt: string
}

/** Settings shared by the composer controls and prompt handoffs. */
export interface VideoSettings {
  template: VideoTemplateId
  model: string
  aspectRatio: typeof ASPECT_RATIOS[number]
  resolution: typeof RESOLUTIONS[number]
  duration: number
  useImages: boolean
  audioUrls: string
  /** Orientation the user picked for the demo. Null until they choose. */
  aspectPick: typeof ASPECT_RATIOS[number] | null
  /** Resolution label the user picked for the demo. Null until they choose. */
  resolutionPick: typeof RESOLUTIONS[number] | null
  /** Duration in seconds the user picked for the demo. Null until they choose. */
  durationPick: number | null
  /** Planned model id the user picked. Null until they choose. */
  modelPick: string | null
  /** Local placeholder material ids. These are not uploaded files. */
  materials: string[]
  /** Latest demo feedback, or null before the first demo send. */
  demoResult: VideoDemoResult | null
}

type VideoActions = {
  setTemplate: (draft: VideoSettings, value: VideoTemplateId) => void
  setModel: (draft: VideoSettings, value: string) => void
  setAspectRatio: (draft: VideoSettings, value: VideoSettings['aspectRatio']) => void
  setResolution: (draft: VideoSettings, value: VideoSettings['resolution']) => void
  setDuration: (draft: VideoSettings, value: number) => void
  setUseImages: (draft: VideoSettings, value: boolean) => void
  setAudioUrls: (draft: VideoSettings, value: string) => void
  setAspectPick: (draft: VideoSettings, value: VideoSettings['aspectPick']) => void
  setResolutionPick: (draft: VideoSettings, value: VideoSettings['resolutionPick']) => void
  setDurationPick: (draft: VideoSettings, value: number | null) => void
  setModelPick: (draft: VideoSettings, value: string | null) => void
  toggleMaterial: (draft: VideoSettings, id: string) => void
  setDemoResult: (draft: VideoSettings, value: VideoDemoResult) => void
  restore: (draft: VideoSettings, value: Pick<VideoSettings, 'aspectRatio' | 'resolution' | 'duration'>) => void
}

/**
 * Create Session-scoped video settings; tool focus remains conversation-owned.
 * @returns a handle shared by the composer controls and result entries.
 */
export function createVideoStore(): EngineStoreHandle<VideoSettings, VideoActions> {
  return defineStore({
    init: (): VideoSettings => ({
      template: 'standard',
      model: DEFAULT_VIDEO_MODEL,
      aspectRatio: 'landscape',
      resolution: '768p',
      duration: 5,
      useImages: true,
      audioUrls: '',
      aspectPick: null,
      resolutionPick: null,
      durationPick: null,
      modelPick: null,
      materials: [],
      demoResult: null,
    }),
    actions: {
      setTemplate: (draft, value) => {
        draft.template = value
      },
      setModel: (draft, value: string) => { draft.model = value },
      setAspectRatio: (draft, value: VideoSettings['aspectRatio']) => { draft.aspectRatio = value },
      setResolution: (draft, value: VideoSettings['resolution']) => {
        draft.resolution = value
        if (value === '1080p') draft.duration = Math.min(draft.duration, 10)
      },
      setDuration: (draft, value: number) => { draft.duration = value },
      setUseImages: (draft, value: boolean) => { draft.useImages = value },
      setAudioUrls: (draft, value: string) => { draft.audioUrls = value },
      setAspectPick: (draft, value) => { draft.aspectPick = value },
      setResolutionPick: (draft, value) => { draft.resolutionPick = value },
      setDurationPick: (draft, value) => { draft.durationPick = value },
      setModelPick: (draft, value) => { draft.modelPick = value },
      toggleMaterial: (draft, id) => {
        draft.materials = draft.materials.includes(id)
          ? draft.materials.filter(item => item !== id)
          : [...draft.materials, id]
      },
      setDemoResult: (draft, value) => { draft.demoResult = value },
      restore: (draft, value: Pick<VideoSettings, 'aspectRatio' | 'resolution' | 'duration'>) => {
        Object.assign(draft, value, { template: 'standard', useImages: true, audioUrls: '' })
      },
    },
  })
}

/**
 * Parse the optional reference audio links without sending malformed input.
 * @param value - one public audio URL per line.
 * @returns validated URLs, or null when the input exceeds the tool's limits.
 */
export function audioReferences(value: string): string[] | null {
  const urls = value.split(/\r?\n/u).map(line => line.trim()).filter(Boolean)
  if (urls.length > 3) return null
  for (const value of urls) {
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    } catch (error) {
      // A malformed URL is reported beside the audio field before submission.
      if (error instanceof TypeError) return null
      throw error
    }
  }
  return urls
}

/**
 * Recover editable parameters from durable tool arguments.
 * @param argsRaw - complete or streaming JSON tool arguments.
 * @returns reusable prompt and supported settings, or null for incomplete arguments.
 */
export function videoDraftOf(argsRaw: string): ({ prompt: string } & Pick<VideoSettings, 'aspectRatio' | 'resolution' | 'duration'>) | null {
  let value: unknown
  try {
    value = JSON.parse(argsRaw)
  } catch (error) {
    // Streaming JSON can be incomplete until the tool call starts.
    if (error instanceof SyntaxError) return null
    throw error
  }
  if (typeof value !== 'object' || value === null || !('prompt' in value)
    || typeof value.prompt !== 'string' || value.prompt.trim() === '') return null
  const aspectRatio = 'aspectRatio' in value ? value.aspectRatio : 'landscape'
  const resolution = 'resolution' in value ? value.resolution : '768p'
  const duration = 'duration' in value ? value.duration : 5
  if (aspectRatio !== 'landscape' && aspectRatio !== 'portrait') return null
  if (resolution !== '480p' && resolution !== '768p' && resolution !== '1080p') return null
  if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 1 || duration > (resolution === '1080p' ? 10 : 15)) return null
  return { prompt: value.prompt, aspectRatio, resolution, duration }
}
