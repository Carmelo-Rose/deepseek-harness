/** Model capabilities shared by request admission and the public video catalog. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Configured video model identity. */
export type VideoModelId = Branded<'VideoModelId'>
/** Canonical output ratios; provider spellings belong to the adapter. */
export type VideoAspectRatio = '16:9' | '9:16' | '21:9' | '4:3' | '1:1' | '3:4'
/** Output resolutions across supported video models. */
export type VideoResolution = '480p' | '720p' | '768p' | '1080p' | '2k'
/** Mutually exclusive material combinations offered by the video composer. */
export type VideoInputMode = 'references' | 'frames' | 'video-reference'
/** Public settings and limits for one model; contains no credentials. */
export interface VideoModelDescriptor {
  readonly id: VideoModelId
  readonly displayName: string
  readonly aspectRatios: readonly VideoAspectRatio[]
  readonly resolutions: readonly { readonly id: VideoResolution; readonly minSeconds: number; readonly maxSeconds: number }[]
  readonly maxImages: number
  readonly maxAudios: number
  readonly maxAudioSeconds?: number
  readonly inputModes: readonly VideoInputMode[]
  readonly promptSkill: boolean
  readonly defaults: { readonly aspectRatio: VideoAspectRatio; readonly resolution: VideoResolution; readonly duration: number }
}
/** Configured catalog returned by the video Remote. */
export interface VideoModelCatalog {
  readonly models: readonly VideoModelDescriptor[]
  readonly defaultModel: VideoModelId
  readonly configured: boolean
}

const models: readonly VideoModelDescriptor[] = [
  {
    id: 'minimax-h3' as VideoModelId, displayName: 'MiniMax H3',
    aspectRatios: ['16:9', '9:16'],
    resolutions: [
      { id: '480p', minSeconds: 1, maxSeconds: 15 },
      { id: '768p', minSeconds: 1, maxSeconds: 15 },
      { id: '1080p', minSeconds: 1, maxSeconds: 10 },
    ],
    maxImages: 9, maxAudios: 3, inputModes: ['references', 'frames'], promptSkill: true,
    defaults: { aspectRatio: '9:16', resolution: '768p', duration: 5 },
  },
  {
    id: 'wan-3.0' as VideoModelId, displayName: 'Wan 3.0',
    aspectRatios: ['16:9', '9:16', '21:9', '4:3', '1:1', '3:4'],
    resolutions: [
      { id: '480p', minSeconds: 3, maxSeconds: 15 },
      { id: '720p', minSeconds: 3, maxSeconds: 15 },
      { id: '1080p', minSeconds: 3, maxSeconds: 15 },
    ],
    maxImages: 10, maxAudios: 5, maxAudioSeconds: 15,
    inputModes: ['references', 'frames', 'video-reference'], promptSkill: false,
    defaults: { aspectRatio: '9:16', resolution: '720p', duration: 5 },
  },
  {
    id: 'agnes-video-2.5' as VideoModelId, displayName: 'Agnes Video 2.5',
    aspectRatios: ['16:9', '9:16', '21:9', '4:3', '1:1', '3:4'],
    resolutions: [
      { id: '720p', minSeconds: 4, maxSeconds: 12 },
      { id: '1080p', minSeconds: 4, maxSeconds: 12 },
      { id: '2k', minSeconds: 4, maxSeconds: 12 },
    ],
    maxImages: 5, maxAudios: 3,
    inputModes: ['references', 'frames', 'video-reference'], promptSkill: false,
    defaults: { aspectRatio: '9:16', resolution: '720p', duration: 5 },
  },
]

/**
 * Look up a supported model without applying a fallback.
 * @param id - configured or requested model ID.
 * @returns the matching capabilities.
 */
export function videoModel(id: string): VideoModelDescriptor {
  const model = models.find(value => value.id === id)
  if (model === undefined) throw new Error(`generate_video: unsupported model ${id}`)
  return model
}

/**
 * Resolve and validate the deployment's enabled model selection.
 * @param config - enabled IDs and the default model.
 * @returns enabled capabilities in deployment order.
 */
export function configuredVideoModels(config: { enabledModels: readonly string[]; model: string }): readonly VideoModelDescriptor[] {
  const selected = config.enabledModels.map(videoModel)
  if (selected.length === 0 || new Set(config.enabledModels).size !== selected.length) {
    throw new Error('generate_video: enabledModels must contain distinct supported models')
  }
  if (!config.enabledModels.includes(config.model)) throw new Error('generate_video: default model must be enabled')
  return selected
}
