import type { EncodedImageAttachment } from '@deepseek-ai/dsh-attachment'
import { IMAGE2_EDGE_STYLES, image2SelectionForNewRun } from '@deepseek-ai/dsh-image2-mode/types'
import type {
  Image2AspectRatio, Image2EdgeStyle, Image2ModelSelection, Image2VariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'
import { image2WithDefaultEffort } from './constants.ts'
import { SCARF_FOLD_BASE_IMAGE } from './scarf-fold-pose.ts'
import { SCARF_FOLD_POSE_COIL_BAND } from './scarf-fold-pose-coil-band.ts'
import { SCARF_FOLD_POSE_KNOT } from './scarf-fold-pose-knot.ts'
import { SCARF_FOLD_POSE_ROLL_COLLAR } from './scarf-fold-pose-roll-collar.ts'
import { SCARF_FOLD_PLAIN_BASE_IMAGE } from './scarf-fold-pose-plain.ts'
import { SCARF_FOLD_PLAIN_POSE_COIL_BAND } from './scarf-fold-pose-plain-coil-band.ts'
import { SCARF_FOLD_PLAIN_POSE_KNOT } from './scarf-fold-pose-plain-knot.ts'
import { SCARF_FOLD_PLAIN_POSE_ROLL_COLLAR } from './scarf-fold-pose-plain-roll-collar.ts'
import { IMAGE2_THUMBNAILS } from './thumbnails.ts'

/** Image2 template ids, matching the Workbench 组图器 set plus the scarf fold. */
export const IMAGE2_TEMPLATE_IDS = [
  'tpl-ecommerce',
  'tpl-transparent',
  'tpl-replace-product',
  'tpl-design-to-photo',
  'tpl-ref-gen',
  'tpl-viral-hero',
  'tpl-night-flash',
  'tpl-mid-century',
  'tpl-triptych',
  'tpl-scarf-fold',
] as const

/** One Image2 template id. */
export type Image2TemplateId = (typeof IMAGE2_TEMPLATE_IDS)[number]

/**
 * The composer's edge choice. Always a fixed finish the user picks: detecting
 * it from the product photo proved unreliable, so the chip offers no auto mode.
 */
export type Image2EdgeMode = Image2EdgeStyle

/** Edge choices in the order the chip's edge menu presents them. */
export const IMAGE2_EDGE_MODES: readonly Image2EdgeMode[] = IMAGE2_EDGE_STYLES

const VIRAL_HERO_PROMPT = '上传的这张图是要裂变的爆款主图。不管它是用户自己的图还是外面的图，都只按这一张处理。它可能是带人物和场景的商品图，商品只是其中一部分，例如一个人在海边戴着墨镜，或一个人在咖啡厅戴着帽子。帽子可以是棒球帽，也可以是带毛球的针织帽，都还戴在头上，不要理解成必须是棒球帽。它也可能是没有人物的产品主图，包括白底、静物，或背景里带书本、玩具等道具。目标是看起来像这张主图的另一次拍摄，但不是原图。必须保住：商品的品类、结构、颜色、材质、logo和关键识别点；商品和人的关系，帽子还戴在头上，墨镜还戴在脸上，商品衣服还穿在对应位置；画面类型，有人的生活主图仍然是有人的生活主图，纯产品主图仍然是纯产品主图。取景可以接近原图，但不得靠重绘、换滤镜或裁切来交差。有人物时，随机换模特、发型、场景背景和衣服，一次至少换其中三项。换成另一个模特，是另一张脸。发型要明显不同。场景背景换成另一个地方。若商品不是衣服，衣服换成明显不同的一套。若商品就是这件衣服，这件商品衣服的版型、颜色、图案、材质和logo保持不变，只换不是这件商品的其他衣物，例如卖上衣时可以换裤子和鞋。姿态可以小改，不要换成另一套动作，也不要把人从画面里拿掉。没有人物时，不要新增人物、身体或手。换掉背景，并换掉画面里已经有的道具，例如书、玩具、摆件。没有道具的纯产品主图，只换背景和陈列表面，例如台面、底色或简单布景，仍然是产品主图，不要编成人物生活场景。一次发送若要求多张，每张各自随机组合上面允许的变化，彼此不要像同一张，也都不是原图的翻版。不要输出拼图、对比图、说明文字或第二件商品。翻拍算不合格：和源图几乎一样，看不出有意变化。改掉商品、拿掉人、给纯产品图加人，也不合格。'

/**
 * Prompt for one viral-hero fission.
 * A person shot swaps model, hair, scene, and clothes, and leaves a product garment unchanged.
 * A shot with no person swaps the background and the props already in frame.
 * Every output slot receives this same prompt.
 * @returns the compiled prompt.
 */
export function viralHeroPrompt(): string {
  return VIRAL_HERO_PROMPT
}

/** Structured dual-slot mode compiled only in the UI. */
export type Image2StructuredMode = 'replace-product' | 'reference-generate' | 'design-to-photo'

/** Locale keys naming structured image roles. */
export type Image2SlotKey = 'slot.product' | 'slot.scene' | 'slot.inspiration' | 'slot.design' | 'slot.photo'

/** One client-compiled template. */
export interface Image2Template {
  readonly id: Image2TemplateId
  readonly titleKey: `template.${Image2TemplateId}.title`
  readonly descriptionKey: `template.${Image2TemplateId}.description`
  readonly prompt: string
  readonly thumbnail: string
  readonly aspectRatio?: Image2AspectRatio
  readonly structuredMode?: Image2StructuredMode
  readonly slotKeys?: readonly [Image2SlotKey, Image2SlotKey]
  /**
   * A complete model selection this template forces when applied — a VIP route
   * for a transparent background, say. Overrides the composer's current model.
   */
  readonly model?: Image2ModelSelection
  /** Parallel slot count this template forces when applied. */
  readonly variants?: Image2VariantCount
  /**
   * Minimum rail images Send requires. Absent means the template does not
   * impose a floor; structured dual-slot templates still require exactly two.
   */
  readonly minImages?: number
  /**
   * Fixed base images sent before all product images. The rail never shows
   * them; Send still requires `minImages` product photos. One image is shared
   * by every slot; several images are per-slot masters in this array's order
   * and lock the run to that many outputs.
   */
  readonly baseImages?: readonly EncodedImageAttachment[]
  /**
   * Alternative master sets keyed by edge finish. When present the chip offers
   * an edge choice and Send replaces `baseImages` with the chosen set, so every
   * set must list the same poses in the same slot order as `baseImages`.
   */
  readonly edgeMasters?: Readonly<Record<Image2EdgeStyle, readonly EncodedImageAttachment[]>>
  /**
   * Send needs at least one product image. Structured templates still need
   * two, and `minImages` stays the higher floor when it is set.
   */
  readonly requiresImage: boolean
}

/** The fringed scarf masters, in the template's pose order. */
const SCARF_FOLD_FRINGE_MASTERS: readonly EncodedImageAttachment[] = [
  SCARF_FOLD_BASE_IMAGE,
  SCARF_FOLD_POSE_COIL_BAND,
  SCARF_FOLD_POSE_ROLL_COLLAR,
  SCARF_FOLD_POSE_KNOT,
]

/**
 * Built-in Image2 templates. Array order is the order the chip's template menu
 * and the dock rail present them in. Thumbnails are UI chrome only; templates
 * with base images prepend them to the user-attached product references.
 */
export const IMAGE2_TEMPLATES: readonly Image2Template[] = [
  {
    id: 'tpl-ecommerce',
    requiresImage: true,
    titleKey: 'template.tpl-ecommerce.title',
    descriptionKey: 'template.tpl-ecommerce.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-ecommerce'],
    prompt: '生成这个产品的电商详情页',
  },
  {
    id: 'tpl-transparent',
    requiresImage: true,
    titleKey: 'template.tpl-transparent.title',
    descriptionKey: 'template.tpl-transparent.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-transparent'],
    // Transparent output targets sunburst at HD 4K, which accepts `background`.
    model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent' },
    prompt: '将主体以商业摄影质感完整呈现，居中构图，边缘干净，背景为纯透明（alpha 通道），不要任何地面、阴影投射到背景、场景或装饰。保留主体本身的材质、颜色、logo 和关键细节，主体自带的接触阴影可保留但不落到背景上。输出适合直接叠加到海报或详情页的抠图 PNG。',
  },
  {
    id: 'tpl-replace-product',
    requiresImage: true,
    titleKey: 'template.tpl-replace-product.title',
    descriptionKey: 'template.tpl-replace-product.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-replace-product'],
    prompt: '参考图1是产品图，参考图2是场景参考图。使用参考图2作为最终画面的背景、构图、机位、视角、光线、色调和画幅。将参考图1中的产品完整替换到参考图2里原本对应的产品位置，只替换产品本身，不改变参考图2的背景、空间结构、人物姿态、道具关系和整体构图。保持产品外观、材质、颜色、logo和关键细节准确，边缘融合自然，阴影、透视、接触关系与参考图2一致，输出真实商业摄影质感。',
    structuredMode: 'replace-product',
    slotKeys: ['slot.product', 'slot.scene'],
  },
  {
    id: 'tpl-design-to-photo',
    requiresImage: true,
    titleKey: 'template.tpl-design-to-photo.title',
    descriptionKey: 'template.tpl-design-to-photo.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-design-to-photo'],
    prompt: '参考图1是目标设计稿，参考图2是同结构商品的实拍底图。请在参考图2的照片上完成目标款的局部修色与必要的图案替换。实拍决定产品结构、轮廓、软硬与塌陷程度、褶皱、不对称、磨损、破洞、接缝、五金、纹理尺度，以及构图、机位、透视、背景和光影；设计稿仅决定各部位的目标配色、图案和文字内容。忽略设计稿的描边、辅助线、尺寸标注、说明文字与插画阴影。逐部位对应后，只修改明确不同的配色和图案，未要求变化的部分沿用实拍。相同图案仅配色不同时，只改变颜色，保留实拍中的尺寸、位置、轮廓、针脚和工艺厚度；图案或文字不同时，按设计稿替换并贴合实拍表面的弯曲、褶皱和透视，沿用实拍对应区域的工艺表现，不把印花变成立体刺绣，不放大或加厚刺绣。改变材质本色时保留自然明暗和纹理，浅色区域保留灰阶阴影，深色区域保留可辨识细节。不要撑起、抚平、对称化或重塑产品，不增加均匀密集的布纹，不过度锐化。设计稿与实拍的造型比例有差异时，沿用实拍结构，不根据设计稿增加或删除结构。输出一张目标款商品照片，不输出拼图、说明或额外物品。',
    structuredMode: 'design-to-photo',
    slotKeys: ['slot.design', 'slot.photo'],
  },
  {
    id: 'tpl-ref-gen',
    requiresImage: true,
    titleKey: 'template.tpl-ref-gen.title',
    descriptionKey: 'template.tpl-ref-gen.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-ref-gen'],
    prompt: '参考图1是产品图，参考图2是人物/场景灵感参考图。先识别参考图1中的产品类型（例如帽子、手套、鞋子、衣服、包、配饰等），再参考图2里人物的穿戴位置、姿势动态、生活方式场景、镜头角度、色彩氛围和画面质感，重新生成一张新的完整生活方式场景图。生成结果必须让参考图1的产品自然穿戴或使用在人物身上：如果是帽子就戴在头上，如果是手套就戴在手上，如果是鞋子就穿在脚上，如果是衣服就成为人物对应衣物。准确保留参考图1产品的外观、材质、颜色、纹理、logo、文字和关键细节。参考图2只作为姿势、场景、构图和氛围方向，不要逐像素复制参考图2，不要求保留原人物、原背景、原衣服或原产品；可以重构人物、背景、服装搭配和画面细节，让整体更像新的商业生活方式大片。不要生成孤立产品图，不要把产品放到桌面展示，必须生成有人物穿戴/使用该产品的完整场景图。',
    structuredMode: 'reference-generate',
    slotKeys: ['slot.product', 'slot.inspiration'],
  },
  {
    id: 'tpl-viral-hero',
    requiresImage: true,
    titleKey: 'template.tpl-viral-hero.title',
    descriptionKey: 'template.tpl-viral-hero.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-viral-hero'],
    prompt: viralHeroPrompt(),
    aspectRatio: '1:1',
    minImages: 1,
  },
  {
    id: 'tpl-night-flash',
    requiresImage: true,
    titleKey: 'template.tpl-night-flash.title',
    descriptionKey: 'template.tpl-night-flash.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-night-flash'],
    prompt: '把这张照片变成夜间时髦直闪摄影风格。使用强烈的机顶直闪，让主体有明显高光、深阴影，并略微过曝。场景设在夜晚，背景昏暗、有氛围感，同时保持真实的色彩和纹理。加入抓拍般的杂志大片感、略带瑕疵的构图、运动感和自然流露的表情。突出高对比、皮肤的光泽高光和细微胶片颗粒，呈现生猛的时尚夜生活美学。',
  },
  {
    id: 'tpl-mid-century',
    requiresImage: true,
    titleKey: 'template.tpl-mid-century.title',
    descriptionKey: 'template.tpl-mid-century.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-mid-century'],
    prompt: '把这张图变成一个逼真的中世纪现代风室内空间：线条利落，材质温暖天然，家具富有雕塑感，并用明亮、自然、富有电影感的光线突出房间肌理。保持空间为照片级写实效果，像一张高端编辑风室内摄影作品。',
  },
  {
    id: 'tpl-triptych',
    requiresImage: true,
    titleKey: 'template.tpl-triptych.title',
    descriptionKey: 'template.tpl-triptych.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-triptych'],
    aspectRatio: '16:9',
    prompt: '把上传的图片转成电影感的三联连续剧照（横向画幅纵向堆叠），全出血铺满边缘。每一帧都呈现同一场景中的不同时刻，并有清晰推进。通过变化构图、机位和景别来营造运动感与叙事感。采用电影感、偏冷调、高对比、黑位深邃的胶片质感，并保持自然调色。加入细微胶片颗粒、轻微动态模糊和自然瑕疵，模拟胶片摄影。保持抓拍式、情绪真实的构图，带有运动感和安静叙事。整体美学：电影感、怀旧、自然，像未经修饰的原始胶片剧照。',
  },
  {
    id: 'tpl-scarf-fold',
    requiresImage: true,
    titleKey: 'template.tpl-scarf-fold.title',
    descriptionKey: 'template.tpl-scarf-fold.description',
    thumbnail: IMAGE2_THUMBNAILS['tpl-scarf-fold'],
    aspectRatio: '3:4',
    variants: 4,
    minImages: 1,
    baseImages: SCARF_FOLD_FRINGE_MASTERS,
    edgeMasters: {
      fringe: SCARF_FOLD_FRINGE_MASTERS,
      plain: [
        SCARF_FOLD_PLAIN_BASE_IMAGE,
        SCARF_FOLD_PLAIN_POSE_COIL_BAND,
        SCARF_FOLD_PLAIN_POSE_ROLL_COLLAR,
        SCARF_FOLD_PLAIN_POSE_KNOT,
      ],
    },
    prompt: '编辑参考图1这张固定摆拍母版：仅将围巾的面料外观替换为参考图2及之后产品实拍中的同一条围巾或披肩。参考图1决定画面的构图、产品占比、位置、外轮廓、折叠与披绕结构、布段前后遮挡、折痕、下摆展开范围与下摆末端位置、纯白背景、机位和光影；这些都保持不变，不重新折叠，不移动、旋转、缩放、加厚或扩张围巾。背景保持均匀白色，只保留母版原有的柔和接触阴影，不引入米黄或其他色调。参考图2及之后只提供商品外观：准确保留其颜色、图案形状、图案相对于布宽的大小与重复间距、织纹、正反面配色，以及布边工艺（流苏、锁边、包边或毛边）的样式、颜色和质感；母版下摆末端只表示位置：商品有流苏时，在该位置按商品流苏的长度、密度和捻绳质感生成；商品没有流苏时，按商品实拍的布边收口，不得添加流苏；不要采用商品实拍中的桌面、背景、机位或原始折法。将图案贴合母版的各个可见布面，随折痕自然变形和遮挡，不得重画、简化、放大花纹或增加不存在的图案。母版是无图案的中性素色坯样，其颜色不代表商品外观，母版本身不含任何吊牌或标签。输出不得出现任何吊牌、水洗标、logo、文字、道具或第二件商品。输出一张完整的母版编辑结果。一次发送固定产出四张，顺序为环扣横压摆、环扣盘绕摆、卷领垂幅摆、环扣结摆，四摆法各一；本张只使用参考图1这一摆法，不要混入其他摆法。',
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
 * How many product images Send requires for one template.
 * Structured templates need two. Otherwise the floor is `minImages`, or one
 * when the template declares `requiresImage`.
 * @param template - the selected template, or none.
 * @returns the image count Send must see. Zero means no image floor.
 */
export function image2RequiredImageCount(template: {
  requiresImage?: boolean
  minImages?: number
  structuredMode?: Image2StructuredMode
} | undefined): number {
  if (template === undefined) return 0
  if (template.structuredMode !== undefined) return 2
  return Math.max(template.minImages ?? 0, template.requiresImage === true ? 1 : 0)
}

/**
 * Apply one template card to the composer mode: id, optional aspect, model,
 * and count overrides, and draft prompt. Built-in templates and the cards a
 * reader saved apply through this one path, so a saved prompt reaches the
 * composer exactly as a shipped one does.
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
    readonly variants?: Image2VariantCount
  },
  write: {
    setTemplateId: (id: string) => void
    setAspectRatio: (ratio: Image2AspectRatio) => void
    setModel?: (model: Image2ModelSelection) => void
    setVariants?: (count: Image2VariantCount) => void
    setDraft?: (prompt: string) => void
  },
): void {
  write.setTemplateId(template.id)
  if (template.aspectRatio !== undefined) write.setAspectRatio(template.aspectRatio)
  // A forced route is materialized here, not carried across from the live
  // selection, so it gets the same product default effort the model switcher
  // applies — a template naming a tier-taking model never opens without a tier.
  if (template.model !== undefined) write.setModel?.(image2WithDefaultEffort(image2SelectionForNewRun(template.model)))
  if (template.variants !== undefined) write.setVariants?.(template.variants)
  write.setDraft?.(template.prompt)
}
