/**
 * Fallback `video_to_prompt` feature matcher for ordinary, unfocused Sends.
 * Only triggers when the user attached a video file or included a video/share URL
 * AND explicitly asked for reverse-engineering, shot breakdown, or a prompt.
 * @module @deepseek-ai/dsh-ui-video-to-prompt/client
 */

import type { PromptToolFeatureResolveInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { extractShareUrl } from './share-link.ts'

const VIDEO_EXTENSION_RE = /\.(?:mp4|webm|mov|mkv|avi)$/iu
const HTTP_URL_RE = /https?:\/\/[^\s"'<>，。、；：！？（）【】「」]+/giu
const VIDEO_SHARE_DOMAINS = [
  'douyin.com',
  'iesdouyin.com',
  'tiktok.com',
  'bilibili.com',
  'b23.tv',
  'xiaohongshu.com',
  'xhslink.com',
  'kuaishou.com',
  'youtube.com',
  'youtu.be',
] as const
const NEGATION_RE = new RegExp([
  '(?:不要|不用|别|无需|不需要|勿|不必)\\s*(?:走\\s*)?(?:视频)?(?:反推|拉片|提示词|prompt)',
  "(?:don'?t|do\\s+not|no|without)\\s+(?:reverse[-_\\s]?prompt|video[-_\\s]?to[-_\\s]?prompt|prompts?)",
].join('|'), 'iu')
const SYSTEM_PROMPT_RE = /(?:系统提示词|system\s+prompt)/iu
const IMAGE_MENTION_RE = /(?:图片|图像|照片|(?:这|那|该)(?:(?:一)?张|幅|个)?图|一张图|反推(?:这|该)?(?:张)?图)|\b(?:images?|photos?|pictures?)\b/iu
const VIDEO_MENTION_RE = /视频|\bvideos?\b/iu
const BOTH_PROMPT_RE = new RegExp([
  '(?:(?:图片|图像|照片|图)(?:和|与|及|以及|、|跟)(?:这|那|该)?(?:段|个)?视频',
  '|视频(?:和|与|及|以及|、|跟)(?:这|那|该)?(?:张|个)?(?:图片|图像|照片|图))(?:的|生成|写)?提示词',
].join(''), 'iu')
const IMAGE_TARGET_RE = /(?:图片反推|(?:反推|分析|解析)(?:这|那|该)?(?:张|个|幅)?图|(?:图片|图像|照片)(?:的|写|生成)?提示词|image[-_\s]?to[-_\s]?prompt)/iu
const VIDEO_TARGET_RE = /(?:视频反推|(?:反推|分析|解析)(?:这|那|该)?(?:个|段)?视频|视频(?:的|写|生成)?提示词|video[-_\s]?to[-_\s]?prompt)/iu
const VIDEO_REFERENCE_RE = new RegExp([
  String.raw`(?:参考|参照)(?:这|那|该)?(?:段|个)?视频`,
  String.raw`\b(?:using|use)\s+(?:(?:this|the|a)\s+)?video\b`,
  String.raw`\bvideo\s+as\s+(?:a\s+)?reference\b`,
].join('|'), 'iu')
const BOTH_REFERENCE_RE = new RegExp([
  String.raw`(?:参考|参照)(?:这|那|该)?(?:张|段|个)?`,
  String.raw`(?:(?:图片|图像|照片|图)(?:\s|和|与|及|以及|、|跟|还有)+(?:这|那|该)?(?:段|个)?视频`,
  String.raw`|视频(?:\s|和|与|及|以及|、|跟|还有)+(?:这|那|该)?(?:张|个)?(?:图片|图像|照片|图))`,
].join(''), 'iu')
const VIDEO_REVERSE_INTENT_RE = /(?:反推|拉片|分镜|提示词|生视频词|视频词)|\b(?:prompts?|reverse[-_\s]?prompt|video[-_\s]?to[-_\s]?prompt)\b/iu

/** True when `url` points to a video container or a supported video share host. */
function isVideoUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (VIDEO_EXTENSION_RE.test(parsed.pathname)) return true
    const host = parsed.hostname.toLowerCase()
    return VIDEO_SHARE_DOMAINS.some(domain => host === domain || host.endsWith(`.${domain}`))
  } catch {
    return false
  }
}

/** True when the Send includes a video attachment or a video/share URL. */
function hasVideoSource(input: PromptToolFeatureResolveInput): boolean {
  if (input.attachments.some(attachment => attachment.kind === 'file' && VIDEO_EXTENSION_RE.test(attachment.file.name))) {
    return true
  }
  const url = extractShareUrl(input.text)
  return url !== '' && isVideoUrl(url)
}

/** True when prose outside URLs explicitly asks for video reverse-engineering or prompts. */
function hasExplicitVideoPromptIntent(text: string): boolean {
  const prose = text.replace(HTTP_URL_RE, ' ').replace(/data:image\/[^\s"'<>]+/giu, ' ').trim()
  if (prose === '') return false
  if (NEGATION_RE.test(prose) || SYSTEM_PROMPT_RE.test(prose)) return false
  if ((/分别/u.test(prose) || BOTH_PROMPT_RE.test(prose)) && IMAGE_MENTION_RE.test(prose) && VIDEO_MENTION_RE.test(prose)) {
    return VIDEO_REVERSE_INTENT_RE.test(prose)
  }
  if (IMAGE_MENTION_RE.test(prose) && !VIDEO_MENTION_RE.test(prose)) return false
  const imageTarget = IMAGE_TARGET_RE.exec(prose)
  if (imageTarget !== null && !VIDEO_TARGET_RE.test(prose)) {
    const following = prose.slice(imageTarget.index + imageTarget[0].length)
      .replace(/(?:不要|不用|无需|不需要)(?:这|那|该)?(?:段|个)?视频/giu, ' ')
      .replace(/(?:用于|用来)(?:视频)(?:创作|生成|制作)/giu, ' ')
    if (!VIDEO_MENTION_RE.test(following)) return false
  }
  if (IMAGE_TARGET_RE.test(prose) && !VIDEO_TARGET_RE.test(prose)
    && (VIDEO_REFERENCE_RE.test(prose) || BOTH_REFERENCE_RE.test(prose))
    && prose.match(new RegExp(VIDEO_MENTION_RE.source, 'giu'))?.length === 1) return false
  return VIDEO_REVERSE_INTENT_RE.test(prose)
}

/**
 * Resolve `'video_to_prompt'` when an ordinary unfocused Send has a video source
 * and explicitly asks for video reverse-engineering or a prompt; otherwise `undefined`.
 * @param input - captured text and draft attachments of the Send attempt.
 * @returns `'video_to_prompt'` or `undefined`.
 */
export function resolveVideoToPromptFeature(input: PromptToolFeatureResolveInput): string | undefined {
  return hasVideoSource(input) && hasExplicitVideoPromptIntent(input.text)
    ? 'video_to_prompt'
    : undefined
}
