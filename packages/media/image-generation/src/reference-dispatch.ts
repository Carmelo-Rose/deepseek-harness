/**
 * Closed reading of one multi-image prompt before a vendor call.
 * An ordinary edit of several images is one edit per source image when the
 * requested total equals the source count. An explicit composite, poster, or
 * shared reference stays one joint request. A count mismatch or a conflict
 * is asked before any image is submitted.
 * @module @deepseek-ai/dsh-image-generation/reference-dispatch
 */

/** What one multi-image prompt asks the generation chain to do. */
export type ImageReferenceDispatch =
  | { readonly kind: 'joint' }
  | { readonly kind: 'each' }
  | { readonly kind: 'clarify'; readonly reason: 'conflict' | 'count' }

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

/**
 * Image2 shows this on the existing submit error when an ordinary per-image
 * edit does not have the same total as the source count. No image is generated.
 */
export const IMAGE_REFERENCE_COUNT_USER_MESSAGE =
  '逐图修改时，原图数量和生成张数不一致。请把两者调整为相同后再试。生成张数只能是 1、2、4、6、8。本次没有生成，也不会挑图或重复。'

/**
 * The session model reads this and calls `ask_user_question`. No image is generated.
 */
export const IMAGE_REFERENCE_COUNT_MODEL_MESSAGE =
  'generate_image: this prompt edits each source image, but variants does not equal the number of source images. Call ask_user_question and ask for variants equal to the source count. Variants can be 1, 2, 4, 6, or 8. Do not generate, drop, duplicate, or repeat images.'

/** An edit of the pictures, not a bare mention. */
const EDIT_VERB = /改|换|编辑|处理|做成|变成|保留|去掉|去除|抠/u

/** One picture made from several references. */
const COMBINE = /合成|拼成|拼在一起|合在一起|做成一张|一张海报|合图/u

/** The images are asked to stay one shared reference. */
const JOINT_REFERENCE = /共同参考|一起参考/u

/** Extra output versions of one joint request. 分别出 is this, not a per-image edit. */
const VERSIONS = /分别出|出\s*[一两二三四五六七八2-8]\s*版|[一两二三四五六七八2-8]\s*个版本/u

/** Different jobs for different source images. */
const CROSS_ROLE = /第[一二三四五六1-6]张[\s\S]{0,80}第[一二三四五六1-6]张|参考图\s*[1-6][\s\S]{0,120}参考图\s*[1-6]/u

/** Remove one closed phrase so a leftover edit is still visible. */
function withoutPhrase(text: string, pattern: RegExp): string {
  return text.replace(new RegExp(pattern.source, 'gu'), '')
}

/**
 * Sentence shown for one clarify result.
 * @param audience - Image2 submit error, or the session model.
 * @param reason - `count` asks for a matching total; `conflict` asks for one reading.
 * @returns the sentence that caller throws before any vendor call.
 */
export function imageReferenceClarifyText(audience: 'user' | 'model', reason: 'conflict' | 'count'): string {
  if (reason === 'count') {
    return audience === 'user' ? IMAGE_REFERENCE_COUNT_USER_MESSAGE : IMAGE_REFERENCE_COUNT_MODEL_MESSAGE
  }
  return audience === 'user' ? IMAGE_REFERENCE_CLARIFY_USER_MESSAGE : IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE
}

/**
 * Decide whether several source images stay one joint reference, become one
 * edit each, or must be asked before a vendor call.
 * @param input - the prompt the vendor would receive, how many source images
 *   it would see, and locks that keep an existing Image2 reading.
 * @returns `joint` for one image, a locked template or compiled prompt, an
 *   explicit composite, poster, or shared reference, a version request such
 *   as 分别出两版, or a prompt that does not ask for an edit. `each` when an
 *   ordinary edit of two or more images asks for a total equal to that image
 *   count; each image then takes that edit once. `clarify` with reason
 *   `count` when that ordinary edit's total differs from the image count.
 *   `clarify` with reason `conflict` when the prompt both edits and combines,
 *   assigns different source images different roles, or also asks for
 *   reference-model runs.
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
  /** Total outputs already chosen for this request. Omission means 1. */
  readonly variants?: number
  /** Parallel reference-model runs were requested beside the primary. */
  readonly includeReferenceModels?: boolean
}): ImageReferenceDispatch {
  if (input.locked === true || input.imageCount < 2) return { kind: 'joint' }
  const text = input.prompt.normalize('NFKC')
  if (CROSS_ROLE.test(text)) return { kind: 'clarify', reason: 'conflict' }
  const joint = COMBINE.test(text) || JOINT_REFERENCE.test(text) || VERSIONS.test(text)
  const editable = withoutPhrase(withoutPhrase(withoutPhrase(text, COMBINE), JOINT_REFERENCE), VERSIONS)
  if (joint) return EDIT_VERB.test(editable) ? { kind: 'clarify', reason: 'conflict' } : { kind: 'joint' }
  if (!EDIT_VERB.test(text)) return { kind: 'joint' }
  if ((input.variants ?? 1) !== input.imageCount) return { kind: 'clarify', reason: 'count' }
  if (input.includeReferenceModels === true) return { kind: 'clarify', reason: 'conflict' }
  return { kind: 'each' }
}
