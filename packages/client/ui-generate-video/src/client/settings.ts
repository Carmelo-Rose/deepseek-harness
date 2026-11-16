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

/** Settings shared by the composer controls and prompt handoffs. */
export interface VideoSettings {
  template: VideoTemplateId
  model: string
  aspectRatio: typeof ASPECT_RATIOS[number]
  resolution: typeof RESOLUTIONS[number]
  duration: number
  useImages: boolean
  audioUrls: string
}

type VideoActions = {
  setTemplate: (draft: VideoSettings, value: VideoTemplateId) => void
  setModel: (draft: VideoSettings, value: string) => void
  setAspectRatio: (draft: VideoSettings, value: VideoSettings['aspectRatio']) => void
  setResolution: (draft: VideoSettings, value: VideoSettings['resolution']) => void
  setDuration: (draft: VideoSettings, value: number) => void
  setUseImages: (draft: VideoSettings, value: boolean) => void
  setAudioUrls: (draft: VideoSettings, value: string) => void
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
    }),
    actions: {
      setTemplate: (draft, value) => {
        draft.template = value
        if (value === 'hat-reference-v1') {
          draft.resolution = '480p'
          draft.duration = 10
        }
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
      restore: (draft, value: Pick<VideoSettings, 'aspectRatio' | 'resolution' | 'duration'>) => {
        Object.assign(draft, value, { template: 'standard', useImages: true, audioUrls: '' })
      },
    },
  })
}

/** Result of reading the composer's duration field before a video request is sent. */
export type ComposerDurationCommit =
  | { ok: true; duration: number; text: string }
  | { ok: false; reason: 'invalid' | 'hd'; text: string }

/**
 * Read the duration field for the composer.
 * Empty, non-numeric, below 1, and non-integer text stay invalid and are not rounded.
 * A whole number above 15 becomes 15. 1080p still rejects 11–15.
 * @param raw - the current field text.
 * @param resolution - the selected video resolution.
 * @returns the duration to send, or a reason the field cannot be sent.
 */
export function resolveComposerDuration(raw: string, resolution: VideoSettings['resolution']): ComposerDurationCommit {
  const trimmed = raw.trim()
  if (!/^\d+$/u.test(trimmed)) return { ok: false, reason: 'invalid', text: raw }
  const parsed = Number(trimmed)
  if (!Number.isInteger(parsed) || parsed < 1) return { ok: false, reason: 'invalid', text: raw }
  const duration = parsed > 15 ? 15 : parsed
  const text = duration === parsed ? trimmed : String(duration)
  if (resolution === '1080p' && duration > 10) return { ok: false, reason: 'hd', text }
  return { ok: true, duration, text }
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
