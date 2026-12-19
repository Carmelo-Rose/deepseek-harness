/**
 * Built-in Image2 inspiration templates the Host can identify in history.
 * Each prompt and Chinese card title is the one the Web client ships.
 * @module @deepseek-ai/dsh-image2-mode/src/inspiration-builtins
 */

import { IMAGE2_LAYER_SPLIT_INSTRUCTION, IMAGE2_TRANSPARENT_TEMPLATE_ID } from './types.ts'

/** One built-in inspiration template the usage file can name. */
export interface Image2BuiltinInspiration {
  /** Stable card id, the same id the Web client applies. */
  readonly id: string
  /** Chinese display title of this built-in card. */
  readonly name: string
  /** Prompt the card writes into the composer. History matches it exactly. */
  readonly prompt: string
}

/** Built-in inspiration templates in client catalog order. */
export const IMAGE2_BUILTIN_INSPIRATION: readonly Image2BuiltinInspiration[] = [
  { id: 'tpl-split-layers', name: '拆分图层', prompt: IMAGE2_LAYER_SPLIT_INSTRUCTION },
  {
    id: IMAGE2_TRANSPARENT_TEMPLATE_ID,
    name: '透明背景',
    prompt: '将主体以商业摄影质感完整呈现，居中构图，边缘干净，背景为纯透明（alpha 通道），不要任何地面、阴影投射到背景、场景或装饰。保留主体本身的材质、颜色、logo 和关键细节，主体自带的接触阴影可保留但不落到背景上。输出适合直接叠加到海报或详情页的抠图 PNG。',
  },
  { id: 'tpl-miniso-logo', name: '批量 Logo 处理', prompt: '添加Logo' },
  {
    id: 'tpl-ecommerce',
    name: '电商详情页',
    prompt: '用这张商品图生成一张可上架的电商详情长图，从上到下分四屏：首屏主视觉、三项核心卖点、产品细节特写、使用场景，四屏各有独立标题和配图。',
  },
  {
    id: 'tpl-replace-product',
    name: '替换产品',
    prompt: '参考图1是产品图，参考图2是场景参考图。使用参考图2作为最终画面的背景、构图、机位、视角、光线、色调和画幅。将参考图1中的产品完整替换到参考图2里原本对应的产品位置，只替换产品本身，不改变参考图2的背景、空间结构、人物姿态、道具关系和整体构图。保持产品外观、材质、颜色、logo和关键细节准确，边缘融合自然，阴影、透视、接触关系与参考图2一致，输出真实商业摄影质感。',
  },
  {
    id: 'tpl-design-to-photo',
    name: '设计稿转实拍',
    prompt: '参考图1是目标设计稿，参考图2是同结构商品的实拍底图。请在参考图2的照片上完成目标款的局部修色与必要的图案替换。实拍决定产品结构、轮廓、软硬与塌陷程度、褶皱、不对称、磨损、破洞、接缝、五金、纹理尺度，以及构图、机位、透视、背景和光影；设计稿仅决定各部位的目标配色、图案和文字内容。忽略设计稿的描边、辅助线、尺寸标注、说明文字与插画阴影。逐部位对应后，只修改明确不同的配色和图案，未要求变化的部分沿用实拍。相同图案仅配色不同时，只改变颜色，保留实拍中的尺寸、位置、轮廓、针脚和工艺厚度；图案或文字不同时，按设计稿替换并贴合实拍表面的弯曲、褶皱和透视，沿用实拍对应区域的工艺表现，不把印花变成立体刺绣，不放大或加厚刺绣。改变材质本色时保留自然明暗和纹理，浅色区域保留灰阶阴影，深色区域保留可辨识细节。不要撑起、抚平、对称化或重塑产品，不增加均匀密集的布纹，不过度锐化。设计稿与实拍的造型比例有差异时，沿用实拍结构，不根据设计稿增加或删除结构。输出一张目标款商品照片，不输出拼图、说明或额外物品。',
  },
  {
    id: 'tpl-ref-gen',
    name: '参考生成',
    prompt: '参考图1是产品图，参考图2是人物/场景灵感参考图。先识别参考图1中的产品类型（例如帽子、手套、鞋子、衣服、包、配饰等），再参考图2里人物的穿戴位置、姿势动态、生活方式场景、镜头角度、色彩氛围和画面质感，重新生成一张新的完整生活方式场景图。生成结果必须让参考图1的产品自然穿戴或使用在人物身上：如果是帽子就戴在头上，如果是手套就戴在手上，如果是鞋子就穿在脚上，如果是衣服就成为人物对应衣物。准确保留参考图1产品的外观、材质、颜色、纹理、logo、文字和关键细节。参考图2只作为姿势、场景、构图和氛围方向，不要逐像素复制参考图2，不要求保留原人物、原背景、原衣服或原产品；可以重构人物、背景、服装搭配和画面细节，让整体更像新的商业生活方式大片。不要生成孤立产品图，不要把产品放到桌面展示，必须生成有人物穿戴/使用该产品的完整场景图。',
  },
  {
    id: 'tpl-viral-hero',
    name: '爆款主图裂变',
    prompt: '上传的这张图是要裂变的爆款主图。不管它是用户自己的图还是外面的图，都只按这一张处理。它可能是带人物和场景的商品图，商品只是其中一部分，例如一个人在海边戴着墨镜，或一个人在咖啡厅戴着帽子。帽子可以是棒球帽，也可以是带毛球的针织帽，都还戴在头上，不要理解成必须是棒球帽。它也可能是没有人物的产品主图，包括白底、静物，或背景里带书本、玩具等道具。目标是看起来像这张主图的另一次拍摄，但不是原图。必须保住：商品的品类、结构、颜色、材质、logo和关键识别点；商品和人的关系，帽子还戴在头上，墨镜还戴在脸上，商品衣服还穿在对应位置；画面类型，有人的生活主图仍然是有人的生活主图，纯产品主图仍然是纯产品主图。取景可以接近原图，但不得靠重绘、换滤镜或裁切来交差。有人物时，随机换模特、发型、场景背景和衣服，一次至少换其中三项。换成另一个模特，是另一张脸。发型要明显不同。场景背景换成另一个地方。若商品不是衣服，衣服换成明显不同的一套。若商品就是这件衣服，这件商品衣服的版型、颜色、图案、材质和logo保持不变，只换不是这件商品的其他衣物，例如卖上衣时可以换裤子和鞋。姿态可以小改，不要换成另一套动作，也不要把人从画面里拿掉。没有人物时，不要新增人物、身体或手。换掉背景，并换掉画面里已经有的道具，例如书、玩具、摆件。没有道具的纯产品主图，只换背景和陈列表面，例如台面、底色或简单布景，仍然是产品主图，不要编成人物生活场景。一次发送若要求多张，每张各自随机组合上面允许的变化，彼此不要像同一张，也都不是原图的翻版。不要输出拼图、对比图、说明文字或第二件商品。翻拍算不合格：和源图几乎一样，看不出有意变化。改掉商品、拿掉人、给纯产品图加人，也不合格。',
  },
  {
    id: 'tpl-scarf-fold',
    name: '围巾标准摆拍',
    prompt: '编辑参考图1这张固定摆拍母版：仅将围巾的面料外观替换为参考图2及之后产品实拍中的同一条围巾或披肩。参考图1决定画面的构图、产品占比、位置、外轮廓、折叠与披绕结构、布段前后遮挡、折痕、下摆展开范围与下摆末端位置、纯白背景、机位和光影；这些都保持不变，不重新折叠，不移动、旋转、缩放、加厚或扩张围巾。背景保持均匀白色，只保留母版原有的柔和接触阴影，不引入米黄或其他色调。参考图2及之后只提供商品外观：准确保留其颜色、图案形状、图案相对于布宽的大小与重复间距、织纹、正反面配色，以及布边工艺（流苏、锁边、包边或毛边）的样式、颜色和质感；母版下摆末端只表示位置：商品有流苏时，在该位置按商品流苏的长度、密度和捻绳质感生成；商品没有流苏时，按商品实拍的布边收口，不得添加流苏；不要采用商品实拍中的桌面、背景、机位或原始折法。将图案贴合母版的各个可见布面，随折痕自然变形和遮挡，不得重画、简化、放大花纹或增加不存在的图案。母版是无图案的中性素色坯样，其颜色不代表商品外观，母版本身不含任何吊牌或标签。输出不得出现任何吊牌、水洗标、logo、文字、道具或第二件商品。输出一张完整的母版编辑结果。一次发送固定产出四张，顺序为环扣横压摆、环扣盘绕摆、卷领垂幅摆、环扣结摆，四摆法各一；本张只使用参考图1这一摆法，不要混入其他摆法。',
  },
]

/**
 * Resolve one built-in inspiration template.
 * @param id - template id from the client catalog.
 * @returns the matching template.
 */
export function image2BuiltinInspiration(id: string): Image2BuiltinInspiration {
  const found = IMAGE2_BUILTIN_INSPIRATION.find(item => item.id === id)
  if (found === undefined) throw /* plain-error: image2BuiltinInspiration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: unknown builtin inspiration template ${id}`)
  return found
}
