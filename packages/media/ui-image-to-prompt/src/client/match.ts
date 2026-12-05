/**
 * Fallback `image_to_prompt` feature matcher for ordinary, unfocused Sends.
 * Only triggers when the user attached an image or included an image URL AND
 * explicitly asked for a reverse-engineered prompt; ambiguous chats stay ordinary.
 * @module @deepseek-ai/dsh-ui-image-to-prompt/client
 */

import type { PromptToolFeatureResolveInput } from '@deepseek-ai/dsh-client-ui-conversation/client'

const HTTP_URL_RE = /https?:\/\/[^\s"'<>，。、；：！？（）【】「」]+/giu
const DATA_IMAGE_URL_RE = /data:image\/[a-z0-9.+-]+;/iu
const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif)$/iu
const NEGATION_RE = new RegExp([
  '(?:不要|不用|别|无需|不需要|勿|不必)\\s*(?:走\\s*)?(?:图片)?(?:反推|提示词|prompt)',
  "(?:don'?t|do\\s+not|no|without)\\s+(?:reverse[-_\\s]?prompt|image[-_\\s]?to[-_\\s]?prompt|prompts?)",
].join('|'), 'iu')
const SYSTEM_PROMPT_RE = /(?:系统提示词|system\s+prompt)/iu
const VIDEO_ONLY_RE = /(?:视频反推|反推(?:这个|这段|该)?视频|video[-_\s]?to[-_\s]?prompt)/iu
const IMAGE_REVERSE_INTENT_RE = new RegExp([
  '(?:反推|提示词|生图词|文生图词|图生词|绘图词|出图词)',
  '\\b(?:prompts?|reverse[-_\\s]?prompt|image[-_\\s]?to[-_\\s]?prompt|img2prompt)\\b',
].join('|'), 'iu')

/** True when `raw` is an http(s) URL whose pathname ends with a known raster image extension. */
function isImageHttpUrl(raw: string): boolean {
  const cleaned = raw.replace(/[.,;:!?)\]}]+$/u, '')
  try {
    return IMAGE_EXTENSION_RE.test(new URL(cleaned).pathname)
  } catch {
    return false
  }
}

/** True when the Send carries at least one attached image or explicit image URL. */
function hasImageSource(input: PromptToolFeatureResolveInput): boolean {
  if (input.attachments.some(attachment => attachment.kind === 'image')) return true
  if (DATA_IMAGE_URL_RE.test(input.text)) return true
  for (const match of input.text.matchAll(HTTP_URL_RE)) {
    if (isImageHttpUrl(match[0])) return true
  }
  return false
}

/** Strip URLs before checking natural-language intent so a URL slug like `/prompt` never triggers routing. */
function stripUrls(text: string): string {
  return text.replace(HTTP_URL_RE, ' ').replace(/data:image\/[^\s"'<>]+/giu, ' ').trim()
}

/** True when the user's prose explicitly asks for an image reverse-engineered prompt. */
function hasExplicitImagePromptIntent(text: string): boolean {
  const prose = stripUrls(text)
  if (prose === '') return false
  if (NEGATION_RE.test(prose) || SYSTEM_PROMPT_RE.test(prose) || VIDEO_ONLY_RE.test(prose)) return false
  return IMAGE_REVERSE_INTENT_RE.test(prose)
}

/**
 * Resolve `'image_to_prompt'` when an ordinary unfocused Send has an image
 * source and explicitly asks for a prompt; otherwise return `undefined`.
 * @param input - captured text and draft attachments of the Send attempt.
 * @returns `'image_to_prompt'` or `undefined`.
 */
export function resolveImageToPromptFeature(input: PromptToolFeatureResolveInput): string | undefined {
  return hasImageSource(input) && hasExplicitImagePromptIntent(input.text)
    ? 'image_to_prompt'
    : undefined
}
