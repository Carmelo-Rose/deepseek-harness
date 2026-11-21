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
  '这几张图的用法还不明确：只说了出多个版本，或同时要求逐张修改和合成、分工、额外版本，或给不同的原图分配了不同分工。请改成只保留一种：每张图各出一张，或多张图一起参考。'

/**
 * The session model reads this and calls `ask_user_question`. No image is generated.
 */
export const IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE =
  'generate_image: several source images are ambiguous. A version request alone does not say they are one shared reference; an edit mixed with a composite or extra versions, or different roles for different images, is also ambiguous. Call ask_user_question and wait before generating. Do not guess.'

/**
 * Image2 shows this on the existing submit error when an ordinary per-image
 * edit does not have the same total as the source count. No image is generated.
 */
export const IMAGE_REFERENCE_COUNT_USER_MESSAGE =
  '逐图修改时，原图数量和生成张数不一致。请把两者调整为相同后再试。本次没有生成，也不会挑图或重复。'

/**
 * The session model reads this and calls `ask_user_question`. No image is generated.
 */
export const IMAGE_REFERENCE_COUNT_MODEL_MESSAGE =
  'generate_image: this prompt edits each source image, but variants does not equal the number of source images. Call ask_user_question and ask for variants equal to the source count. Do not generate, drop, duplicate, or repeat images.'

/** An edit of the pictures, not a bare mention. */
const EDIT_VERB = /改|换|编辑|处理|做成|变成|保留|去掉|去除|抠/u

/**
 * A second reading beside an explicit joint request.
 * 保留 stays with that one picture.
 */
const JOINT_SECOND_READING = /改|换|编辑|处理|做成|变成|去掉|去除|抠/u

/** One picture made from several references. */
const COMBINE = /合成|拼成|拼在一起|合在一起|做成一张|一张海报|合图/u

/** The images are asked to stay one shared reference. */
const JOINT_REFERENCE = /共同参考|一起参考/u

/** A version count. It does not say the images share one reference. */
const VERSIONS = /分别出|出\s*[一两二三四五六七八2-8]\s*版|[一两二三四五六七八2-8]\s*个版本/u

/** Different jobs for different source images. */
const CROSS_ROLE = /第[一二三四五六1-6]张[\s\S]{0,80}第[一二三四五六1-6]张|参考图\s*[1-6][\s\S]{0,120}参考图\s*[1-6]/u

/** Remove one closed phrase so a leftover edit is still visible. */
function withoutPhrase(text: string, pattern: RegExp): string {
  return text.replace(new RegExp(pattern.source, 'gu'), '')
}

/**
 * Count sentence plus the totals this call can actually offer.
 * @param audience - Image2 submit error, or the session model.
 * @param counts - permitted totals in display order. Empty means the sentence names none.
 * @returns the sentence that caller throws before any vendor call.
 */
export function imageReferenceCountText(audience: 'user' | 'model', counts: readonly number[]): string {
  const base = audience === 'user' ? IMAGE_REFERENCE_COUNT_USER_MESSAGE : IMAGE_REFERENCE_COUNT_MODEL_MESSAGE
  if (counts.length === 0) return base
  const list = audience === 'user'
    ? `生成张数当前可以是 ${counts.join('、')}。`
    : `Variants currently available: ${counts.join(', ')}.`
  return audience === 'user' ? `${base}${list}` : `${base} ${list}`
}

/**
 * Sentence shown for one clarify result.
 * @param audience - Image2 submit error, or the session model.
 * @param reason - `count` asks for a matching total; `conflict` asks for one reading.
 * @param counts - permitted totals for a `count` result. Omitted names none.
 * @returns the sentence that caller throws before any vendor call.
 */
export function imageReferenceClarifyText(
  audience: 'user' | 'model',
  reason: 'conflict' | 'count',
  counts?: readonly number[],
): string {
  if (reason === 'count') return imageReferenceCountText(audience, counts ?? [])
  return audience === 'user' ? IMAGE_REFERENCE_CLARIFY_USER_MESSAGE : IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE
}

/**
 * Decide whether several source images stay one joint reference, become one
 * edit each, or must be asked before a vendor call.
 * @param input - the prompt the vendor would receive, how many source images
 *   it would see, and locks that keep an existing Image2 reading.
 * @returns `joint` for one image, a locked template or compiled prompt, an
 *   explicit composite, poster, or shared reference, including when that
 *   request also names a version count, or a prompt that does not ask for an
 *   edit or a version count. `each` when an ordinary edit of two or more
 *   images asks for a total equal to that image count; each image then takes
 *   that edit once. `clarify` with reason `count` when that ordinary edit's
 *   total differs from the image count. `clarify` with reason `conflict` when
 *   a version count is not tied to an explicit composite or shared reference,
 *   when an edit is mixed with a composite or extra versions, when different
 *   source images get different roles, or when reference-model runs are also
 *   requested.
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
  const explicitJoint = COMBINE.test(text) || JOINT_REFERENCE.test(text)
  if (explicitJoint) {
    const editable = withoutPhrase(withoutPhrase(withoutPhrase(text, COMBINE), JOINT_REFERENCE), VERSIONS)
    return JOINT_SECOND_READING.test(editable) ? { kind: 'clarify', reason: 'conflict' } : { kind: 'joint' }
  }
  if (VERSIONS.test(text)) return { kind: 'clarify', reason: 'conflict' }
  if (!EDIT_VERB.test(text)) return { kind: 'joint' }
  if ((input.variants ?? 1) !== input.imageCount) return { kind: 'clarify', reason: 'count' }
  if (input.includeReferenceModels === true) return { kind: 'clarify', reason: 'conflict' }
  return { kind: 'each' }
}
