/** Style presets copied for the in-workbench character desk. */

/** One desk style and the sentence appended to its prompt. */
export interface CharacterStyle {
  readonly id: CharacterStyleId
  readonly prompt: string
}

/** Style ids, matching `character.style.*` locale keys. */
export type CharacterStyleId = 'realistic' | 'concept_sheet'

/** Desk styles, in menu order. Prompt sentences stay the copied studio wording. */
export const CHARACTER_STYLES: readonly CharacterStyle[] = [
  { id: 'realistic', prompt: '写实商业摄影级质感，85mm 人像镜头，自然柔和光影，真实肌肤纹理与织物细节，8k 高清画质。' },
  { id: 'concept_sheet', prompt: '标准角色设定集全身立绘，纯白干净无杂物背景，均匀漫反射布光，清晰展示全身服装结构与配饰细节。' },
]

const PHOTO_STYLES = new Set<CharacterStyleId>(['realistic'])

/** One selected or uploaded reference used to explain the prompt. */
export interface CharacterPromptReference {
  readonly uploaded: boolean
  readonly name?: string
  readonly detail?: string
}

/**
 * Explain each reference in portrait, costume, pose, then product order.
 * @param input - style id and the references that will be sent.
 * @returns the prompt sent to the image kernel.
 */
export function characterPrompt(input: {
  styleId: string
  portrait?: CharacterPromptReference | undefined
  costume?: CharacterPromptReference | undefined
  pose?: CharacterPromptReference | undefined
  products: readonly string[]
}): string {
  const style = CHARACTER_STYLES.find(item => item.id === input.styleId) ?? CHARACTER_STYLES[0]
  const photo = style !== undefined && PHOTO_STYLES.has(style.id)
  const clauses: string[] = []
  let index = 1
  if (input.portrait) {
    const identity = input.portrait.uploaded
      ? '脸型、五官、发型、发色和肤色'
      : `脸型、五官、发型（${input.portrait.detail || input.portrait.name || '参考图'}）、发色和肤色`
    clauses.push(`人物形象：成品中的人物必须是图${index}里的同一个人，保持其${identity}。可以更换姿势、服装和背景，但不能换成另一个人。`)
    index += 1
  }
  if (input.costume) {
    if (input.costume.uploaded) {
      const portraitClause = input.portrait ? '脸必须仍以人像参考图为准。' : '不要抄图中人物的长相和姿势。'
      clauses.push(`穿搭与氛围：图${index}只提供服装穿搭和场景氛围。穿搭包括款式、颜色、面料和配饰。${portraitClause}`)
    } else {
      clauses.push(`穿搭：图${index}是服装库单品（${input.costume.name ?? '服装'}），只提供款式、颜色、面料和配饰。不要从这张图取场景、人物或姿势。`)
    }
    index += 1
  } else if (input.portrait) {
    clauses.push('服装：没有服装参考。不要使用人像图里的衣服，给人物穿一套简洁、中性、不抢戏的衣服。')
  }
  if (input.pose) {
    const angle = input.pose.detail ? `，${input.pose.detail}` : ''
    clauses.push(input.pose.uploaded
      ? `姿势：图${index}只提供动作和镜头角度。不抄这张图里人物的长相、服装和背景。`
      : `姿势：图${index}只提供动作和镜头角度（${input.pose.name ?? '姿势'}${angle}）。它是动作示意，不抄图中的长相、服装和背景。`)
    index += 1
  }
  if (input.products.length > 0) {
    const start = index
    const end = index + input.products.length - 1
    const range = input.products.length === 1 ? `图${start}` : `图${start}至图${end}`
    clauses.push(`产品主体：${range}（${input.products.join('、')}）是同一件产品。材质、颜色、外形和细节以这些图为准。穿戴在画面中的人物身上。不要保留产品图的白底、展台和原构图。`)
  }
  if (!input.portrait && input.costume && input.pose) {
    clauses.push('无脸展示：生成一位穿着参考服装的成年展示人物，脸部保持无五官的自然肤色表面，不添加眼睛、鼻子、嘴巴或具体人物身份。')
  }
  const body = clauses.map(clause => `• ${clause}`).join('\n')
  const lead = photo ? '按参考图生成一张可直接使用的人物图片。' : '按参考图生成一张人物图片。'
  const styleText = style?.prompt ?? ''
  return [lead, body, styleText].filter(part => part !== '').join('\n')
}
