/**
 * Closed reading of one multi-image prompt before a vendor call.
 * Joint reference, one edit per source image, or a conflict that must be
 * asked before any image is submitted. A prompt that does not match the
 * each-image pattern stays a joint reference, including one that only says
 * 分别. This is not a general reading of user intent.
 * @module @deepseek-ai/dsh-image-generation/reference-dispatch
 */

/** What one multi-image prompt asks the generation chain to do. */
export type ImageReferenceDispatch =
  | { readonly kind: 'joint' }
  | { readonly kind: 'each' }
  | { readonly kind: 'clarify' }

/**
 * Image2 shows this on the existing submit error. No image is generated.
 * Image2 has no `ask_user_question` on that send path; the same prompt box
 * is where the user restates the request.
 */
export const IMAGE_REFERENCE_CLARIFY_USER_MESSAGE =
  '这几张图的用法还不明确：提示词同时要求每张单独编辑，又要求合成、按不同图片分工或额外出多个版本，或者给不同的原图分配了不同分工。请改成只保留一种：每张图各出一张，或多张图一起参考。'

/**
 * The session model reads this and calls `ask_user_question`. No image is generated.
 */
export const IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE =
  'generate_image: this prompt asks for a separate edit of each source image and also for a combined image, different roles, or extra versions, or it assigns different roles to different source images. Call ask_user_question and wait before generating. Do not guess.'

/** The prompt names each source image as the subject of one edit. */
const EACH_SUBJECT = /每(?:一)?张(?:原图|图片|图|照片|素材)|逐张|各张(?:原图|图片|图|照片)|一张一张|分别(?:把|将)(?:这|这些|所有|全部|每)?(?:\d+|[一两二三四五六几多])?张(?:原图|图片|图|照片)/u

/** An edit of that image, not a bare mention. */
const EDIT_VERB = /改|换|编辑|处理|做成|变成|保留|去掉|去除|抠/u

/** One picture made from several references. */
const COMBINE = /合成|拼成|拼在一起|合在一起|做成一张|一张海报/u

/** Extra output versions of one request. 分别出 is this, not an each-image edit. */
const VERSIONS = /分别出|出\s*[一两二三四五六七八2-8]\s*版|[一两二三四五六七八2-8]\s*个版本/u

/** Different jobs for different source images. */
const CROSS_ROLE = /第[一二三四五六1-6]张[\s\S]{0,80}第[一二三四五六1-6]张|参考图\s*[1-6][\s\S]{0,120}参考图\s*[1-6]/u

/**
 * Decide whether several source images stay one joint reference, become one
 * edit each, or must be asked before a vendor call.
 * @param input - the prompt the vendor would receive, how many source images
 *   it would see, and locks that keep an existing Image2 reading.
 * @returns `joint` when the prompt is not an explicit each-image edit and does
 *   not assign different source images different roles, when fewer than two
 *   images are present, or when a template, per-slot master, or compiled
 *   `@主体` prompt owns the request. `each` when every source image is asked
 *   to take the same edit and nothing else is asked. `clarify` when that edit
 *   is combined with a composite, distinct image roles, extra versions,
 *   `variants` above 1, or reference-model runs, and also when the prompt
 *   itself assigns different roles to different source images.
 */
export function resolveImageReferenceDispatch(input: {
  /** Prompt text that would be sent with the images. */
  readonly prompt: string
  /** Source images on this request. */
  readonly imageCount: number
  /**
   * Template inspiration, per-slot masters, or a compiled `@主体` prompt.
   * Those requests keep their existing reading.
   */
  readonly locked?: boolean
  /** Output variants already chosen for this request. Omission means 1. */
  readonly variants?: number
  /** Parallel reference-model runs were requested beside the primary. */
  readonly includeReferenceModels?: boolean
}): ImageReferenceDispatch {
  if (input.locked === true || input.imageCount < 2) return { kind: 'joint' }
  const text = input.prompt.normalize('NFKC')
  const each = EACH_SUBJECT.test(text) && EDIT_VERB.test(text)
  const crossRole = CROSS_ROLE.test(text)
  if (!each) return crossRole ? { kind: 'clarify' } : { kind: 'joint' }
  const conflict = COMBINE.test(text) || VERSIONS.test(text) || crossRole
    || (input.variants ?? 1) > 1 || input.includeReferenceModels === true
  return conflict ? { kind: 'clarify' } : { kind: 'each' }
}
