/**
 * The inspiration-template track's card list: this build's templates merged
 * with the reader's saved ones, arranged the way they dragged them.
 */
import { describe, expect, it } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { IMAGE2_BUILTIN_INSPIRATION } from '@deepseek-ai/dsh-image2-mode/src/inspiration-builtins.ts'
import type { Image2SavedTemplate, Image2SavedTemplateId } from '@deepseek-ai/dsh-image2-mode/types'
import { zh } from '../src/client/locales.ts'
import {
  image2TemplateCard, image2TemplateCards, moveImage2TemplateCard, placeImage2TemplateFirst,
} from '../src/client/template-cards.ts'
import { IMAGE2_TEMPLATE_IDS, IMAGE2_TEMPLATES, image2RequiredImageCount, image2Template } from '../src/client/templates.ts'

const t = makeTranslate(zh)

const saved = (id: string, title: string, over: Partial<Image2SavedTemplate> = {}): Image2SavedTemplate => ({
  id: id as Image2SavedTemplateId,
  createdAt: 1,
  title,
  prompt: `${title} 的提示词`,
  ...over,
})

describe('built-in inspiration catalog', () => {
  it('uses the host prompt and the Chinese card title for every built-in id', () => {
    expect(IMAGE2_TEMPLATE_IDS).toEqual(IMAGE2_BUILTIN_INSPIRATION.map(item => item.id))
    const titles: Record<string, string> = zh
    for (const template of IMAGE2_TEMPLATES) {
      const builtin = IMAGE2_BUILTIN_INSPIRATION.find(item => item.id === template.id)
      expect(builtin?.prompt).toBe(template.prompt)
      expect(builtin?.name).toBe(titles[`template.${template.id}.title`])
      expect(template.requiresImage).toBe(true)
    }
    expect(image2RequiredImageCount(undefined)).toBe(0)
    expect(image2RequiredImageCount(image2Template('tpl-ecommerce'))).toBe(1)
    expect(image2RequiredImageCount(image2Template('tpl-viral-hero'))).toBe(1)
    expect(image2RequiredImageCount(image2Template('tpl-replace-product'))).toBe(2)
    expect(image2RequiredImageCount({})).toBe(0)
  })
})

describe('image2TemplateCards', () => {
  it('lists this build first, then saved templates, when nothing was arranged', () => {
    const cards = image2TemplateCards({ saved: [saved('s1', '我的一号')], order: [], t })
    expect(cards.map(card => card.id)).toEqual([...IMAGE2_TEMPLATE_IDS, 's1'])
    expect(cards[0]).toMatchObject({ kind: 'builtin', title: '电商详情页' })
    expect(cards.at(-1)).toMatchObject({ kind: 'saved', title: '我的一号', prompt: '我的一号 的提示词' })
    expect(cards[0]).toMatchObject({ requiresImage: true })
    expect(cards.at(-1)).not.toHaveProperty('requiresImage')
  })

  it('puts the arranged cards first and keeps the rest in their natural order', () => {
    const cards = image2TemplateCards({
      saved: [saved('s1', '我的一号')],
      order: ['s1', 'tpl-triptych'],
      t,
    })
    expect(cards.slice(0, 2).map(card => card.id)).toEqual(['s1', 'tpl-triptych'])
    expect(cards.map(card => card.id).filter(id => id === 'tpl-triptych')).toHaveLength(1)
    expect(cards).toHaveLength(IMAGE2_TEMPLATE_IDS.length + 1)
  })

  it('ignores an arrangement id no card answers to, and a repeated one', () => {
    const cards = image2TemplateCards({
      saved: [],
      order: ['tpl-gone', 'tpl-triptych', 'tpl-triptych'],
      t,
    })
    expect(cards[0]?.id).toBe('tpl-triptych')
    expect(cards).toHaveLength(IMAGE2_TEMPLATE_IDS.length)
  })

  it('carries the settings a saved card reproduces', () => {
    const [card] = image2TemplateCards({
      saved: [saved('s1', '带参数', {
        model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' },
        aspectRatio: '16:9',
        thumbnail: {
          attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
          mediaType: 'image/png',
          bytes: 3,
          width: 64,
          height: 64,
        },
      })],
      order: ['s1'],
      t,
    })
    expect(card).toMatchObject({
      kind: 'saved',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' },
      aspectRatio: '16:9',
      thumbnailRef: { attachmentId: 'sha256:a' },
    })
    expect(card?.description).toBeUndefined()
  })
})

describe('image2TemplateCard', () => {
  it('resolves one card by id, and nothing for an absent or unset id', () => {
    const cards = image2TemplateCards({ saved: [], order: [], t })
    expect(image2TemplateCard(cards, 'tpl-ecommerce')?.kind).toBe('builtin')
    expect(image2TemplateCard(cards, null)).toBeUndefined()
    expect(image2TemplateCard(cards, undefined)).toBeUndefined()
    expect(image2TemplateCard(cards, 'tpl-gone')).toBeUndefined()
    expect(image2TemplateCard(cards, 'tpl-design-to-photo')).toMatchObject({
      title: '设计稿转实拍', structuredMode: 'design-to-photo', slotKeys: ['slot.design', 'slot.photo'],
    })
    expect(image2TemplateCard(cards, 'tpl-design-to-photo')).not.toHaveProperty('variants')
    expect(image2TemplateCard(cards, 'tpl-viral-hero')).toMatchObject({
      title: '爆款主图裂变', minImages: 1, aspectRatio: '1:1',
    })
    expect(image2TemplateCard(cards, 'tpl-viral-hero')).not.toHaveProperty('structuredMode')
    expect(image2TemplateCard(cards, 'tpl-viral-hero')).not.toHaveProperty('slotKeys')
    expect(image2TemplateCard(cards, 'tpl-viral-hero')).not.toHaveProperty('variants')
    expect(image2TemplateCard(cards, 'tpl-viral-hero')).not.toHaveProperty('baseImages')
    expect(image2TemplateCard(cards, 'tpl-scarf-fold')).toMatchObject({
      aspectRatio: '3:4', variants: 4, minImages: 1,
    })
    expect(image2TemplateCard(cards, 'tpl-scarf-fold')).not.toHaveProperty('baseImage')
    expect(image2TemplateCard(cards, 'tpl-scarf-fold')).not.toHaveProperty('baseImages')
  })
})

describe('placeImage2TemplateFirst', () => {
  it('puts a new saved template ahead of built-ins and keeps the previous order', () => {
    const previous = ['tpl-triptych', 's1']
    const next = placeImage2TemplateFirst(previous, 's2')
    expect(next).toEqual(['s2', 'tpl-triptych', 's1'])
    const cards = image2TemplateCards({
      saved: [saved('s1', '旧的'), saved('s2', '新的', { createdAt: 2 })],
      order: next,
      t,
    })
    expect(cards[0]).toMatchObject({ id: 's2', kind: 'saved', title: '新的' })
    expect(cards[0]?.id).not.toBe(IMAGE2_TEMPLATE_IDS[0])
    expect(cards.map(card => card.id).filter(id => previous.includes(id))).toEqual(previous)
    expect(cards.find(card => card.id === 's2')?.description).toBeUndefined()
  })

  it('moves an id that was already named to the front without repeating it', () => {
    expect(placeImage2TemplateFirst(['a', 's2', 'b'], 's2')).toEqual(['s2', 'a', 'b'])
  })

  it('leaves an arrangement unchanged when the id is already first', () => {
    const order = ['s2', 'tpl-triptych']
    expect(placeImage2TemplateFirst(order, 's2')).toBe(order)
    expect(placeImage2TemplateFirst([], 's2')).toEqual(['s2'])
  })
})

describe('moveImage2TemplateCard', () => {
  const ids = ['a', 'b', 'c', 'd']

  it('drops a card in front of the one it was dropped on', () => {
    expect(moveImage2TemplateCard(ids, 'd', 'b')).toEqual(['a', 'd', 'b', 'c'])
    expect(moveImage2TemplateCard(ids, 'a', 'c')).toEqual(['b', 'a', 'c', 'd'])
  })

  it('drops a card at the end when it lands on nothing', () => {
    expect(moveImage2TemplateCard(ids, 'a', null)).toEqual(['b', 'c', 'd', 'a'])
  })

  it('changes nothing when the drag names an id the track does not hold', () => {
    expect(moveImage2TemplateCard(ids, 'z', 'b')).toBe(ids)
    expect(moveImage2TemplateCard(ids, 'a', 'z')).toBe(ids)
    expect(moveImage2TemplateCard(ids, 'a', 'a')).toBe(ids)
  })
})
