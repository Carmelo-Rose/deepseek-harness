/**
 * The inspiration-template track's card list: this build's templates merged
 * with the reader's saved ones, arranged the way they dragged them.
 */
import { describe, expect, it } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { IMAGE2_BUILTIN_INSPIRATION } from '@deepseek-ai/dsh-image2-mode/src/inspiration-builtins.ts'
import {
  IMAGE2_LAYER_SPLIT_INSTRUCTION, type Image2SavedTemplate, type Image2SavedTemplateId,
} from '@deepseek-ai/dsh-image2-mode/types'
import { zh } from '../src/client/locales.ts'
import {
  image2TemplateCard, image2TemplateCards, moveImage2TemplateCard, placeImage2TemplateFirst,
} from '../src/client/template-cards.ts'
import { IMAGE2_LEADING_TEMPLATE_IDS, IMAGE2_TEMPLATE_IDS, IMAGE2_TEMPLATES } from '../src/client/templates.ts'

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
    expect(IMAGE2_TEMPLATE_IDS.slice(0, 3)).toEqual([...IMAGE2_LEADING_TEMPLATE_IDS])
    expect([...IMAGE2_TEMPLATE_IDS].slice(3)).toEqual([
      'tpl-ecommerce', 'tpl-replace-product', 'tpl-design-to-photo', 'tpl-ref-gen', 'tpl-viral-hero', 'tpl-scarf-fold',
    ])
    const removed = ['tpl-night-flash', 'tpl-mid-century', 'tpl-triptych'] as const
    expect(IMAGE2_TEMPLATE_IDS).not.toEqual(expect.arrayContaining([...removed]))
    expect(IMAGE2_BUILTIN_INSPIRATION.map(item => item.name)).not.toEqual(expect.arrayContaining([
      '夜间直闪人像', '中世纪现代风室内', '电影感三联剧照',
    ]))
    const titles: Record<string, string> = zh
    for (const template of IMAGE2_TEMPLATES) {
      const builtin = IMAGE2_BUILTIN_INSPIRATION.find(item => item.id === template.id)
      expect(builtin?.prompt).toBe(template.prompt)
      expect(builtin?.name).toBe(titles[`template.${template.id}.title`])
    }
  })
})

describe('image2TemplateCards', () => {
  it('lists this build first, then saved templates, when nothing was arranged', () => {
    const cards = image2TemplateCards({ saved: [saved('s1', '我的一号')], order: [], t })
    expect(cards.map(card => card.id)).toEqual([...IMAGE2_TEMPLATE_IDS, 's1'])
    expect(cards.slice(0, 3).map(card => card.id)).toEqual([
      'tpl-split-layers', 'tpl-transparent', 'tpl-miniso-logo',
    ])
    expect(cards[0]).toMatchObject({
      kind: 'builtin', title: '拆分图层', prompt: IMAGE2_LAYER_SPLIT_INSTRUCTION, operation: 'split-layers',
    })
    expect(cards[0]?.thumbnail).toMatch(/^data:image\/svg\+xml,/)
    expect(cards[1]).toMatchObject({ kind: 'builtin', title: '透明背景' })
    expect(cards[2]).toMatchObject({ kind: 'builtin', title: '批量 Logo 处理' })
    expect(cards[3]).toMatchObject({ kind: 'builtin', title: '电商详情页' })
    expect(cards.at(-1)).toMatchObject({ kind: 'saved', title: '我的一号', prompt: '我的一号 的提示词' })
  })

  it('draws the leading built-ins before a stored order and leaves saved cards behind them', () => {
    const cards = image2TemplateCards({
      saved: [saved('s-old', '旧的', { createdAt: 1 }), saved('s-new', '新的', { createdAt: 2 })],
      order: ['s-new', 'tpl-viral-hero', 'tpl-ecommerce', 'tpl-miniso-logo', 'tpl-transparent', 'tpl-split-layers'],
      t,
    })
    const ids = cards.map(card => card.id)
    expect(ids.slice(0, 3)).toEqual(['tpl-split-layers', 'tpl-transparent', 'tpl-miniso-logo'])
    expect(ids.filter(id => id === 'tpl-split-layers')).toEqual(['tpl-split-layers'])
    expect(ids.filter(id => id === 'tpl-transparent')).toEqual(['tpl-transparent'])
    expect(ids.filter(id => id === 'tpl-miniso-logo')).toEqual(['tpl-miniso-logo'])
    expect(ids.slice(3, 6)).toEqual(['s-new', 'tpl-viral-hero', 'tpl-ecommerce'])
    expect(ids.filter(id => id === 's-new' || id === 's-old').slice(0, 1)).toEqual(['s-new'])
    expect(ids.indexOf('s-new')).toBeGreaterThan(2)
    expect(ids.filter(id => [
      'tpl-replace-product', 'tpl-design-to-photo', 'tpl-ref-gen', 'tpl-scarf-fold',
    ].includes(id))).toEqual([
      'tpl-replace-product', 'tpl-design-to-photo', 'tpl-ref-gen', 'tpl-scarf-fold',
    ])
    expect(ids.at(-1)).toBe('s-old')
  })

  it('puts the arranged cards first and keeps the rest in their natural order', () => {
    const cards = image2TemplateCards({
      saved: [saved('s1', '我的一号')],
      order: ['s1', 'tpl-scarf-fold'],
      t,
    })
    expect(cards.slice(0, 5).map(card => card.id)).toEqual([
      'tpl-split-layers', 'tpl-transparent', 'tpl-miniso-logo', 's1', 'tpl-scarf-fold',
    ])
    expect(cards.map(card => card.id).filter(id => id === 'tpl-scarf-fold')).toHaveLength(1)
    expect(cards).toHaveLength(IMAGE2_TEMPLATE_IDS.length + 1)
  })

  it('ignores an arrangement id no card answers to, and a repeated one', () => {
    const cards = image2TemplateCards({
      saved: [],
      order: ['tpl-gone', 'tpl-scarf-fold', 'tpl-scarf-fold'],
      t,
    })
    expect(cards.slice(0, 4).map(card => card.id)).toEqual([
      'tpl-split-layers', 'tpl-transparent', 'tpl-miniso-logo', 'tpl-scarf-fold',
    ])
    expect(cards).toHaveLength(IMAGE2_TEMPLATE_IDS.length)
  })

  it('carries the settings a saved card reproduces', () => {
    const cards = image2TemplateCards({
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
    const card = cards.find(item => item.id === 's1')
    expect(cards.slice(0, 3).map(item => item.id)).toEqual([
      'tpl-split-layers', 'tpl-transparent', 'tpl-miniso-logo',
    ])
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
    expect(image2TemplateCard(cards, 'tpl-split-layers')).toMatchObject({
      prompt: IMAGE2_LAYER_SPLIT_INSTRUCTION, operation: 'split-layers',
    })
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
    const previous = ['tpl-scarf-fold', 's1']
    const next = placeImage2TemplateFirst(previous, 's2')
    expect(next).toEqual(['s2', 'tpl-scarf-fold', 's1'])
    const cards = image2TemplateCards({
      saved: [saved('s1', '旧的'), saved('s2', '新的', { createdAt: 2 })],
      order: next,
      t,
    })
    expect(cards.slice(0, 4).map(card => card.id)).toEqual([
      'tpl-split-layers', 'tpl-transparent', 'tpl-miniso-logo', 's2',
    ])
    expect(cards[3]).toMatchObject({ id: 's2', kind: 'saved', title: '新的' })
    expect(cards.map(card => card.id).filter(id => previous.includes(id))).toEqual(previous)
    expect(cards.find(card => card.id === 's2')?.description).toBeUndefined()
  })

  it('moves an id that was already named to the front without repeating it', () => {
    expect(placeImage2TemplateFirst(['a', 's2', 'b'], 's2')).toEqual(['s2', 'a', 'b'])
  })

  it('leaves an arrangement unchanged when the id is already first', () => {
    const order = ['s2', 'tpl-scarf-fold']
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
