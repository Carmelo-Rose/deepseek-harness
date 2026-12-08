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
const IMAGE_ONLY_RE = /(?:图片反推|反推(?:这|该)?(?:张)?图|image[-_\s]?to[-_\s]?prompt)/iu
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
  const prose = text.replace(HTTP_URL_RE, ' ').trim()
  if (prose === '') return false
  if (NEGATION_RE.test(prose) || SYSTEM_PROMPT_RE.test(prose) || IMAGE_ONLY_RE.test(prose)) return false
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
