/**
 * Model-facing `generate_video` tool for the MiniMax H3 video API. The tool
 * submits one asynchronous generation job, polls to a terminal state, and
 * commits the returned MP4 to the attachment store before exposing it to the
 * model or UI. Vendor URLs never become durable session data.
 * @module @deepseek-ai/dsh-tool-generate-video
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { latestUserImageRefs } from '@deepseek-ai/dsh-llm/content'
import { generateVideo, VIDEO_ASPECT_RATIOS, VIDEO_RESOLUTIONS } from './generation.ts'
import type { Config, GenerateVideoArgs, GenerateVideoValue, ResolvedConfig } from './generation.ts'
import { VideoGenerationService } from './direct.ts'
export { VideoGenerationService } from './direct.ts'
export {
  Config, VIDEO_ASPECT_RATIOS, VIDEO_RESOLUTIONS, configuredVideoModels, defaultVideoModelLabel,
} from './generation.ts'
export type {
  GenerateVideoArgs, GenerateVideoValue, VideoAspectRatio, VideoModelOption, VideoResolution,
} from './generation.ts'

/** Cordis plugin name. */
export const name = 'tool-generate-video'
/** Services required before the tool can register. */
export const inject = ['attachments', 'tools']

/**
 * Compact model-visible summary of one generated video.
 * @param value - resolved video settings and durable file name.
 * @returns one Chinese summary line for the tool result.
 */
export function summaryText(value: Pick<GenerateVideoValue, 'aspectRatio' | 'resolution' | 'duration'> & {
  video: { name: string }
}): string {
  const orientation = value.aspectRatio === 'portrait' ? '竖屏' : '横屏'
  return `已生成视频：${String(value.duration)} 秒 · ${value.resolution} · ${orientation} · ${value.video.name}`
}

/**
 * Mount the `videoGeneration` Remote and, when configured, the model-facing tool.
 * @param ctx - host context with the tools registry.
 * @param config - validated plugin config.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  ctx.inject(['sessions', 'sessionProjections'], async (scope) => {
    await scope.plugin(VideoGenerationService, resolved)
  })
  if (!resolved.registerTool) return
  ctx.tools.register(defineTool({
    name: 'generate_video',
    description: '调用 MiniMax H3 生成短视频。prompt 必填；aspectRatio 可选（landscape/portrait，默认 landscape）；'
      + 'resolution 可选（480p/768p/1080p，默认 768p）；duration 可选（默认 5 秒，480p/768p 最多 15 秒，1080p 最多 10 秒）；'
      + 'referenceImageUrls 最多 9 个，可省略并使用本次用户消息的附图，不复用更早消息的图片；referenceAudioUrls 最多 3 个。生成通常需要数分钟。',
    parameters: {
      prompt: { type: 'string', required: true, description: 'Video prompt; Chinese or English.' },
      aspectRatio: { type: 'string', enum: [...VIDEO_ASPECT_RATIOS], description: 'Output orientation. Defaults to landscape.' },
      resolution: { type: 'string', enum: [...VIDEO_RESOLUTIONS], description: 'Output resolution. Defaults to 768p.' },
      duration: { type: 'number', description: 'Duration in whole seconds. Defaults to 5.' },
      seed: { type: 'number', description: 'Optional deterministic vendor seed.' },
      referenceImageUrls: { type: 'array', items: { type: 'string' }, description: 'Optional image http(s) or data URLs, at most 9.' },
      referenceAudioUrls: { type: 'array', items: { type: 'string' }, description: 'Optional audio http(s) or data URLs, at most 3.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          prompt: { type: 'string', required: true },
          aspectRatio: { type: 'string', enum: [...VIDEO_ASPECT_RATIOS], required: true },
          resolution: { type: 'string', enum: [...VIDEO_RESOLUTIONS], required: true },
          duration: { type: 'number', required: true },
          video: {
            type: 'object',
            additionalProperties: false,
            required: true,
            properties: {
              attachmentId: { type: 'string', required: true },
              name: { type: 'string', required: true },
              bytes: { type: 'number', required: true },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: summaryText(value) }],
      presentationMeta: (_args, value) => ({
        aspectRatio: value.aspectRatio,
        resolution: value.resolution,
        duration: value.duration,
        files: [value.video],
      }),
    },
    timeoutMs: resolved.timeoutMs,
    isConcurrencySafe: () => true,
    presentCall: args => ({
      card: 'generic',
      title: '生成视频',
      kind: 'other',
      rawInput: args.prompt.length > 80 ? `${args.prompt.slice(0, 80)}…` : args.prompt,
    }),
    presentResult: (_args, result) => ({
      card: 'generic',
      title: '生成视频结果',
      content: result.content,
    }),
    async execute(args: GenerateVideoArgs, exec: ToolRunContext): Promise<GenerateVideoValue> {
      const message = exec.agent?.session.deriveMessages().findLast(message => message.role === 'user' && message.source.kind === 'user')
      const refs = latestUserImageRefs(message === undefined ? [] : [message], 9)
      return generateVideo(ctx, resolved, args, refs, exec.signal)
    },
  }), resolved.toolFeature === undefined ? undefined : { feature: resolved.toolFeature })
}
