import type { Image2AspectRatio, Image2ModelSelection } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_THUMBNAILS } from './thumbnails.ts'

/** Image2 template ids, matching the Workbench 组图器 set. */
export const IMAGE2_TEMPLATE_IDS = [
  'tpl-ecommerce',
  'tpl-transparent',
  'tpl-replace-product',
  'tpl-ref-gen',
  'tpl-night-flash',
  'tpl-mid-century',
  'tpl-triptych',
] as const

/** One Image2 template id. */
export type Image2TemplateId = (typeof IMAGE2_TEMPLATE_IDS)[number]

/** Structured dual-slot mode compiled only in the UI. */
export type Image2StructuredMode = 'replace-product' | 'reference-generate'

/** One client-compiled template. */
export interface Image2Template {
  readonly id: Image2TemplateId
  readonly titleKey: `template.${Image2TemplateId}.title`
  readonly descriptionKey: `template.${Image2TemplateId}.description`
  readonly prompt: string
  readonly thumbnail: string
  readonly aspectRatio?: Image2AspectRatio
  readonly structuredMode?: Image2StructuredMode
  readonly slotKeys?: readonly [string, string]
  /**
   * A complete model selection this template forces when applied — a VIP route
   * for a transparent background, say. Overrides the composer's current model.
   */
  readonly model?: Image2ModelSelection
}

/**
 * Seven Workbench templates. Array order is the order the chip's template menu
 * and the dock rail present them in. Thumbnails are UI chrome only; generate
 * references stay user-attached.
 */
export const IMAGE2_TEMPLATES: readonly Image2Template[] = [
  {
    id: 'tpl-ecommerce',
    titleKey: 'template.tpl-ecommerce.title',
    descriptionKey: 'template.tpl-ecommerce.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-ecommerce'],
    prompt: '生成这个产品的电商详情页',
  },
  {
    id: 'tpl-transparent',
    titleKey: 'template.tpl-transparent.title',
    descriptionKey: 'template.tpl-transparent.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-transparent'],
    // Transparent output is VIP-tier only: GPT Image 2 at HD 4K resolves to
    // `gpt-image-2-vip`, which the vendor confirmed accepts `background`.
    model: { model: 'gpt-image-2', quality: 'hd', size: '4K', background: 'transparent' },
    prompt: '将主体以商业摄影质感完整呈现，居中构图，边缘干净，背景为纯透明（alpha 通道），不要任何地面、阴影投射到背景、场景或装饰。保留主体本身的材质、颜色、logo 和关键细节，主体自带的接触阴影可保留但不落到背景上。输出适合直接叠加到海报或详情页的抠图 PNG。',
  },
  {
    id: 'tpl-replace-product',
    titleKey: 'template.tpl-replace-product.title',
    descriptionKey: 'template.tpl-replace-product.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-replace-product'],
    prompt: '参考图1是产品图，参考图2是场景参考图。使用参考图2作为最终画面的背景、构图、机位、视角、光线、色调和画幅。将参考图1中的产品完整替换到参考图2里原本对应的产品位置，只替换产品本身，不改变参考图2的背景、空间结构、人物姿态、道具关系和整体构图。保持产品外观、材质、颜色、logo和关键细节准确，边缘融合自然，阴影、透视、接触关系与参考图2一致，输出真实商业摄影质感。',
    structuredMode: 'replace-product',
    slotKeys: ['slot.product', 'slot.scene'],
  },
  {
    id: 'tpl-ref-gen',
    titleKey: 'template.tpl-ref-gen.title',
    descriptionKey: 'template.tpl-ref-gen.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-ref-gen'],
    prompt: '参考图1是产品图，参考图2是人物/场景灵感参考图。先识别参考图1中的产品类型（例如帽子、手套、鞋子、衣服、包、配饰等），再参考图2里人物的穿戴位置、姿势动态、生活方式场景、镜头角度、色彩氛围和画面质感，重新生成一张新的完整生活方式场景图。生成结果必须让参考图1的产品自然穿戴或使用在人物身上：如果是帽子就戴在头上，如果是手套就戴在手上，如果是鞋子就穿在脚上，如果是衣服就成为人物对应衣物。准确保留参考图1产品的外观、材质、颜色、纹理、logo、文字和关键细节。参考图2只作为姿势、场景、构图和氛围方向，不要逐像素复制参考图2，不要求保留原人物、原背景、原衣服或原产品；可以重构人物、背景、服装搭配和画面细节，让整体更像新的商业生活方式大片。不要生成孤立产品图，不要把产品放到桌面展示，必须生成有人物穿戴/使用该产品的完整场景图。',
    structuredMode: 'reference-generate',
    slotKeys: ['slot.product', 'slot.inspiration'],
  },
  {
    id: 'tpl-night-flash',
    titleKey: 'template.tpl-night-flash.title',
    descriptionKey: 'template.tpl-night-flash.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-night-flash'],
    prompt: '把这张照片变成夜间时髦直闪摄影风格。使用强烈的机顶直闪，让主体有明显高光、深阴影，并略微过曝。场景设在夜晚，背景昏暗、有氛围感，同时保持真实的色彩和纹理。加入抓拍般的杂志大片感、略带瑕疵的构图、运动感和自然流露的表情。突出高对比、皮肤的光泽高光和细微胶片颗粒，呈现生猛的时尚夜生活美学。',
  },
  {
    id: 'tpl-mid-century',
    titleKey: 'template.tpl-mid-century.title',
    descriptionKey: 'template.tpl-mid-century.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-mid-century'],
    prompt: '把这张图变成一个逼真的中世纪现代风室内空间：线条利落，材质温暖天然，家具富有雕塑感，并用明亮、自然、富有电影感的光线突出房间肌理。保持空间为照片级写实效果，像一张高端编辑风室内摄影作品。',
  },
  {
    id: 'tpl-triptych',
    titleKey: 'template.tpl-triptych.title',
    descriptionKey: 'template.tpl-triptych.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-triptych'],
    aspectRatio: '16:9',
    prompt: '把上传的图片转成电影感的三联连续剧照（横向画幅纵向堆叠），全出血铺满边缘。每一帧都呈现同一场景中的不同时刻，并有清晰推进。通过变化构图、机位和景别来营造运动感与叙事感。采用电影感、偏冷调、高对比、黑位深邃的胶片质感，并保持自然调色。加入细微胶片颗粒、轻微动态模糊和自然瑕疵，模拟胶片摄影。保持抓拍式、情绪真实的构图，带有运动感和安静叙事。整体美学：电影感、怀旧、自然，像未经修饰的原始胶片剧照。',
  },
]

/**
 * Look up one template by id.
 * @param id - template identifier to resolve.
 * @returns the matched template or undefined when the id is absent.
 */
export function image2Template(id: string | null | undefined): Image2Template | undefined {
  return IMAGE2_TEMPLATES.find(template => template.id === id)
}

/**
 * Apply one template card to the composer mode: id, optional aspect override,
 * optional forced model selection, and draft prompt. Built-in templates and
 * the cards a reader saved apply through this one path, so a saved prompt
 * reaches the composer exactly as a shipped one does.
 * @param template - the selected card's id, prompt, and forced settings.
 * @param write - store and draft writers.
 * @returns nothing; writers run synchronously.
 */
export function applyImage2Template(
  template: {
    readonly id: string
    readonly prompt: string
    readonly aspectRatio?: Image2AspectRatio
    readonly model?: Image2ModelSelection
  },
  write: {
    setTemplateId: (id: string) => void
    setAspectRatio: (ratio: Image2AspectRatio) => void
    setModel?: (model: Image2ModelSelection) => void
    setDraft?: (prompt: string) => void
  },
): void {
  write.setTemplateId(template.id)
  if (template.aspectRatio !== undefined) write.setAspectRatio(template.aspectRatio)
  if (template.model !== undefined) write.setModel?.(template.model)
  write.setDraft?.(template.prompt)
}
