/**
 * Closed reading of one multi-image prompt before a vendor call.
 * An ordinary edit of several images is one edit per source image, whatever
 * output count the caller chose. An explicit composite, poster, or shared
 * reference stays one joint request. A conflict is asked before any image is
 * submitted.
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
  '这几张图的用法还不明确：只说了出多个版本，或同时要求逐张修改和合成、分工、额外版本，或给不同的原图分配了不同分工。请改成只保留一种：每张图各出一张，或多张图一起参考。'

/**
 * The session model reads this and calls `ask_user_question`. No image is generated.
 */
export const IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE =
  'generate_image: several source images are ambiguous. A version request alone does not say they are one shared reference; an edit mixed with a composite or extra versions, or different roles for different images, is also ambiguous. Call ask_user_question and wait before generating. Do not guess.'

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

/**
 * One picture acts on another: a numbered image, putting something onto or
 * into another picture, dressing a model, or borrowing a look from a
 * reference. Before per-image edits existed every such request was one joint
 * call, and it only works when the vendor sees all the images together.
 */
const CROSS_IMAGE = new RegExp([
  CROSS_ROLE.source,
  /(?<![每这那哪几两三四五六])图\s*[1-6一二三四五六](?![片像])/u.source,
  /第\s*[一二三四五六1-6]\s*张/u.source,
  /(?:换|放|贴|印|戴|穿|移|搬|用|套)\s*(?:到|在|进|至)/u.source,
  /(?:换|穿|戴|套)上|上身|试穿|身上|融合|结合/u.source,
  /参考[\s\S]{0,16}(?:风格|构图|色调|配色|姿势|动作|光影|光线|角度|版式|排版|效果)/u.source,
  /(?:同样|一样|相同|同款)的?(?:风格|构图|色调|配色|背景|效果|姿势)/u.source,
].join('|'), 'u')

/** The prompt itself says every image is edited on its own. */
const EACH_MARKER = /每\s*一?\s*张|分别|逐张|各自|挨个|一张张|一张一张/u

/** Remove one closed phrase so a leftover edit is still visible. */
function withoutPhrase(text: string, pattern: RegExp): string {
  return text.replace(new RegExp(pattern.source, 'gu'), '')
}

/**
 * Sentence shown for one clarify result.
 * @param audience - Image2 submit error, or the session model.
 * @returns the sentence that caller throws before any vendor call.
 */
export function imageReferenceClarifyText(audience: 'user' | 'model'): string {
  return audience === 'user' ? IMAGE_REFERENCE_CLARIFY_USER_MESSAGE : IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE
}

/**
 * Decide whether several source images stay one joint reference, become one
 * edit each, or must be asked before a vendor call.
 * @param input - the prompt the vendor would receive, how many source images
 *   it would see, and locks that keep an existing Image2 reading.
 * @returns `joint` for one image, a locked template or compiled prompt, a
 *   prompt where one image acts on another (numbered images, putting a
 *   product or garment onto another picture, borrowing a reference's style),
 *   an explicit composite, poster, or shared reference, including when that
 *   request also names a version count, or a prompt that does not ask for an
 *   edit or a version count. `each` when an ordinary edit of two or more
 *   images; each image then takes that edit once and yields one output.
 *   `clarify` when a version count is not tied to an explicit composite or shared reference,
 *   when an edit is mixed with a composite or extra versions, when one image
 *   acts on another while the prompt also says every image is edited on its
 *   own, or when reference-model runs are also requested.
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
  /** Parallel reference-model runs were requested beside the primary. */
  readonly includeReferenceModels?: boolean
}): ImageReferenceDispatch {
  if (input.locked === true || input.imageCount < 2) return { kind: 'joint' }
  const text = input.prompt.normalize('NFKC')
  if (CROSS_IMAGE.test(text)) return EACH_MARKER.test(withoutPhrase(text, VERSIONS)) ? { kind: 'clarify' } : { kind: 'joint' }
  const explicitJoint = COMBINE.test(text) || JOINT_REFERENCE.test(text)
  if (explicitJoint) {
    const editable = withoutPhrase(withoutPhrase(withoutPhrase(text, COMBINE), JOINT_REFERENCE), VERSIONS)
    return JOINT_SECOND_READING.test(editable) ? { kind: 'clarify' } : { kind: 'joint' }
  }
  if (VERSIONS.test(text)) return { kind: 'clarify' }
  if (!EDIT_VERB.test(text)) return { kind: 'joint' }
  if (input.includeReferenceModels === true) return { kind: 'clarify' }
  return { kind: 'each' }
}
