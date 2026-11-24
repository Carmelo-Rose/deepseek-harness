/**
 * Closed reading of one multi-image prompt before a vendor call.
 * An ordinary edit of several images is one edit per source image, whatever
 * output count the caller chose. An explicit composite, poster, or shared
 * reference stays one joint request. A conflict is asked before any image is
 * submitted.
 * @module @deepseek-ai/dsh-image-generation/reference-dispatch
 */

/**
 * Why a request was not sent: the prompt itself reads two ways, or an edit of
 * every image was combined with reference-model runs.
 */
export type ImageReferenceClarifyReason = 'conflict' | 'reference-models'

/** What one multi-image prompt asks the generation chain to do. */
export type ImageReferenceDispatch =
  | { readonly kind: 'joint' }
  | { readonly kind: 'each' }
  | { readonly kind: 'clarify', readonly reason: ImageReferenceClarifyReason }

/**
 * Image2 shows this on the existing submit error. No image is generated.
 * Image2 has no `ask_user_question` on that send path; the same prompt box
 * is where the user restates the request.
 */
export const IMAGE_REFERENCE_CLARIFY_USER_MESSAGE =
  '这几张图的用法还不明确：只说了出多个版本，或同时要求逐张修改和合成、分工、额外版本。请只保留一种：要每张图各改一张，就只写修改要求；要多张图一起参考，请用「图1」「图2」写明每张图的用途，或写上「一起参考」。'

/**
 * Image2 shows this when the prompt edits every image on its own while the
 * reference-model switch is on. The prompt is not the conflict, the switch is.
 */
export const IMAGE_REFERENCE_MODELS_USER_MESSAGE =
  '这句话会让每张图各改一张，逐张修改不能同时出参考模型。要多张图一起参考，请用「图1」「图2」写明每张图的用途，或写上「一起参考」；确实要逐张修改，请在模型菜单里关闭「同时出参考」。'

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

/** A picture called by a number or letter: 图1, 图片2, 照片一, 图A. Not a ratio, size, or count. */
const NUMBERED_IMAGE = new RegExp([
  /(?<![每这那哪几两三四五六])(?:图(?:片|像)?|照片|相片|截图|素材)[\s#([【]*/u.source,
  '(?:',
  [
    /[1-9](?!\d|\.|\s*(?:[张幅个倍寸%k]|px|版(?![型式])|[:比x×*]\s*\d))/u.source,
    /一(?![张幅个版种次片像起样致般共律并定下些点直边键看半块侧旁])/u.source,
    /[二三四五六七八九](?![张幅个版片像维角周边方面处官颜])/u.source,
    /[a-h](?![a-z0-9])/u.source,
  ].join('|'),
  ')',
].join(''), 'iu')

/**
 * One picture acts on another: a picture called by number or position, putting
 * something onto or into another picture, dressing a model, or borrowing a
 * look from a reference. Before per-image edits existed every such request was
 * one joint call, and it only works when the vendor sees all the images
 * together.
 */
const CROSS_IMAGE = new RegExp([
  NUMBERED_IMAGE.source,
  /第\s*[一二三四五六七八九1-9]\s*(?:张|幅|个?图)/u.source,
  /[一二三四五六1-6]\s*号(?:图|照片)/u.source,
  /(?:另外?|前|后|其中)一张|[左右]图[的中里上]|前者|后者/u.source,
  /(?:换|放|贴|印|戴|穿|移|搬|用|套)\s*(?:到|在|进|至)/u.source,
  /(?:换|穿|戴|套)上|上身|试穿|身上|融合|结合/u.source,
  /参考[\s\S]{0,16}(?:风格|构图|色调|配色|姿势|动作|光影|光线|角度|版式|排版|效果|款式|样式|版型|系法|穿法|戴法|图案|花纹|纹理|材质|面料|布局|造型|设计)/u.source,
  /(?:同样|一样|相同|同款)的?(?:风格|构图|色调|配色|背景|效果|姿势)/u.source,
  /(?:成|[换改变]为)\s*[这那]一?(?:[张件款条双顶只套幅]|个(?:款式|样式|图案|花纹|背景|场景|模特|产品|商品|包装))/u.source,
  /(?:成|[换改变]为|[用按照])(?:参考|模特|产品|商品|服装|衣服|背景|场景|款式|平铺|细节)图片?[的里中上]/u.source,
  /仿照|模仿|复刻|照搬|借鉴/u.source,
].join('|'), 'iu')

/** The prompt itself says every image is edited on its own. */
const EACH_MARKER = /每\s*一?\s*张|分别|逐张|各自|挨个|一张张|一张一张/u

/** The prompt reads two ways. */
const CONFLICT: ImageReferenceDispatch = { kind: 'clarify', reason: 'conflict' }

/** Remove one closed phrase so a leftover edit is still visible. */
function withoutPhrase(text: string, pattern: RegExp): string {
  return text.replace(new RegExp(pattern.source, 'gu'), '')
}

/**
 * Sentence shown for one clarify result.
 * @param audience - Image2 submit error, or the session model.
 * @param reason - the clarify reason. Only Image2 can request reference-model
 *   runs, so the session model has one sentence.
 * @returns the sentence that caller throws before any vendor call.
 */
export function imageReferenceClarifyText(
  audience: 'user' | 'model',
  reason: ImageReferenceClarifyReason,
): string {
  if (audience === 'model') return IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE
  return reason === 'reference-models' ? IMAGE_REFERENCE_MODELS_USER_MESSAGE : IMAGE_REFERENCE_CLARIFY_USER_MESSAGE
}

/**
 * Decide whether several source images stay one joint reference, become one
 * edit each, or must be asked before a vendor call.
 * @param input - the prompt the vendor would receive, how many source images
 *   it would see, and locks that keep an existing Image2 reading.
 * @returns `joint` for one image, a locked template or compiled prompt, a
 *   prompt where one image acts on another (images called by number, putting a
 *   product or garment onto another picture, borrowing a reference's look),
 *   an explicit composite, poster, or shared reference, including when that
 *   request also names a version count, a shared reference that also edits, or
 *   a prompt that does not ask for an edit or a version count. `each` when an ordinary edit of two or more
 *   images; each image then takes that edit once and yields one output.
 *   `clarify` when a version count is not tied to an explicit composite or shared reference,
 *   when an edit is mixed with a composite or extra versions, when one image
 *   acts on another or the images are one shared reference while the prompt
 *   also says every image is edited on its own, or, with reason
 *   `reference-models`, when reference-model runs are also requested.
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
  const editsEach = EACH_MARKER.test(withoutPhrase(text, VERSIONS))
  if (CROSS_IMAGE.test(text)) return editsEach ? CONFLICT : { kind: 'joint' }
  const composite = COMBINE.test(text)
  if (composite || JOINT_REFERENCE.test(text)) {
    const editable = withoutPhrase(withoutPhrase(withoutPhrase(text, COMBINE), JOINT_REFERENCE), VERSIONS)
    // 一起参考 already says how the images are used, so an edit beside it edits
    // that one joint result. A composite with a separate edit has no such word.
    const conflict = JOINT_SECOND_READING.test(editable) && (composite || editsEach)
    return conflict ? CONFLICT : { kind: 'joint' }
  }
  if (VERSIONS.test(text)) return CONFLICT
  if (!EDIT_VERB.test(text)) return { kind: 'joint' }
  if (input.includeReferenceModels === true) return { kind: 'clarify', reason: 'reference-models' }
  return { kind: 'each' }
}
