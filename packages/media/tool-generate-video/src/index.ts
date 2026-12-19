/** Model-facing video generation and the direct video Remote. */
import type { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { latestUserImageRefs } from '@deepseek-ai/dsh-llm/content'
import { generateVideo, resolveRequest, VIDEO_ASPECT_RATIOS, VIDEO_RESOLUTIONS } from './generation.ts'
import type { Config, GenerateVideoArgs, GenerateVideoValue, ResolvedConfig } from './generation.ts'
import { configuredVideoModels, videoModel } from './models.ts'
import { VideoGenerationService } from './direct.ts'
import { videoDiagnostics } from './diagnostics.ts'
export { VideoGenerationService } from './direct.ts'
export { Config, VIDEO_ASPECT_RATIOS, VIDEO_RESOLUTIONS } from './generation.ts'
export type { GenerateVideoArgs, GenerateVideoValue, VideoAspectRatio, VideoResolution } from './generation.ts'

/** Cordis plugin name. */
export const name = 'tool-generate-video'
/** Services required before registration. */
export const inject = ['attachments', 'tools']

/**
 * Summarize the model and actual generation settings.
 * @param value - resolved output and durable file name.
 * @returns a compact model-visible result.
 */
export function summaryText(value: { model: string; aspectRatio: GenerateVideoValue['aspectRatio']; resolution: GenerateVideoValue['resolution']; duration: GenerateVideoValue['duration']; video: { name: string } }): string {
  return `已生成视频：${value.model} · ${String(value.duration)} 秒 · ${value.resolution} · ${value.aspectRatio} · ${value.video.name}`
}

/**
 * Mount direct generation and optionally register the model tool.
 * @param ctx - tool and attachment owners.
 * @param config - schema-defaulted provider settings.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  const models = configuredVideoModels(resolved)
  ctx.inject(['sessions', 'sessionProjections', 'agents'], async (scope) => {
    await scope.plugin(VideoGenerationService, resolved)
  })
  if (!resolved.registerTool) return
  ctx.tools.register(defineTool({
    name: 'generate_video',
    description: '生成最长 15 秒的视频。MiniMax H3 支持 1–15 秒（1080p 最多 10 秒）、480p/768p/1080p、最多 9 张参考图和 3 段音频；'
      + 'Wan 3.0 支持 3–15 秒、480p/720p/1080p、最多 10 张图和 5 段音频（每段最多 15 秒），或一个参考 MP4 加参考图。'
      + '首尾帧必须成对，不能与其他参考素材混用。视频附件必须来自本次用户消息。生成通常需要数分钟，失败或停止后不要自动重复提交。',
    parameters: {
      prompt: { type: 'string', required: true, description: 'Describe the subject, motion, camera and sound.' },
      model: { type: 'string', enum: models.map(model => model.id), description: 'Enabled video model; omission uses the configured default.' },
      aspectRatio: { type: 'string', enum: [...VIDEO_ASPECT_RATIOS], description: 'Output ratio. H3 supports 16:9 and 9:16.' },
      resolution: { type: 'string', enum: [...VIDEO_RESOLUTIONS], description: 'Model-supported resolution. Omitted uses 480p.' },
      duration: { type: 'number', description: 'Whole seconds, default 5; maximum 15 with model-specific limits.' },
      seed: { type: 'number', description: 'Optional integer seed.' },
      promptSkill: { type: 'boolean', description: 'H3-only prompt optimization, default true. Omit for Wan.' },
      referenceImageUrls: { type: 'array', items: { type: 'string' }, description: 'Image URLs or data URLs. Omit to use this user message’s images.' },
      referenceAudioUrls: { type: 'array', items: { type: 'string' }, description: 'Audio URLs or data URLs; cannot accompany frames or a reference video.' },
      firstFrame: { type: 'string', description: 'First-frame image URL or data URL; requires lastFrame.' },
      lastFrame: { type: 'string', description: 'Last-frame image URL or data URL; requires firstFrame.' },
      referenceVideoAttachmentId: { type: 'string', description: 'Attachment ID of an MP4 in the current user message, Wan only. Never send base64 here.' },
      startSeconds: { type: 'number', description: 'Reference video start offset, default 0, nonnegative.' },
      requireAudio: { type: 'boolean', description: 'Use reference video sound, default false; does not guarantee an unchanged soundtrack.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          model: { type: 'string', required: true }, prompt: { type: 'string', required: true },
          aspectRatio: { type: 'string', enum: [...VIDEO_ASPECT_RATIOS], required: true },
          resolution: { type: 'string', enum: [...VIDEO_RESOLUTIONS], required: true }, duration: { type: 'number', required: true },
          inputMode: { type: 'string', enum: ['references', 'frames', 'video-reference'], required: true },
          seed: { type: 'number' }, promptSkill: { type: 'boolean' },
          video: { type: 'object', required: true, additionalProperties: false, properties: {
            attachmentId: { type: 'string', required: true }, name: { type: 'string', required: true }, bytes: { type: 'number', required: true },
          } },
        },
      },
      render: (_args, value) => [{ type: 'text', text: summaryText(value) }],
      presentationMeta: (_args, { video, ...settings }) => ({ ...settings, files: [video] }),
    },
    timeoutMs: resolved.timeoutMs + (resolved.replyType === 'async' ? resolved.submissionTimeoutMs : 0), isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: '生成视频', kind: 'other', rawInput: args.prompt.length > 80 ? `${args.prompt.slice(0, 80)}…` : args.prompt }),
    presentResult: (_args, result) => ({ card: 'generic', title: '生成视频结果', content: result.content }),
    async execute(args: GenerateVideoArgs, exec: ToolRunContext): Promise<GenerateVideoValue> {
      const request = resolveRequest(args, resolved)
      const message = exec.agent?.session.deriveMessages().findLast(message => message.role === 'user' && message.source.kind === 'user')
      const messages = message === undefined ? [] : [message]
      const refs = request.inputMode === 'frames' || args.referenceImageUrls !== undefined
        ? []
        : latestUserImageRefs(messages, videoModel(request.model).maxImages + 1)
      const source = args.referenceVideoAttachmentId === undefined ? undefined
        : message?.content.find(part => part.type === 'file' && part.attachment.attachmentId === args.referenceVideoAttachmentId)
      if (args.referenceVideoAttachmentId !== undefined && source?.type !== 'file') throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: reference video must be attached to the current user message')
      const diagnostics = videoDiagnostics(ctx, { jobId: exec.callId, model: request.model,
        ...(exec.agent === undefined ? {} : { sessionId: exec.agent.session.id }) })
      try {
        return await generateVideo(ctx, resolved, args, refs, exec.signal, source?.type === 'file' ? source.attachment : undefined, diagnostics.trace)
      } catch (error) {
        await diagnostics.fail(error)
        throw error
      }
    },
  }), resolved.toolFeature === undefined ? undefined : { feature: resolved.toolFeature })
}
