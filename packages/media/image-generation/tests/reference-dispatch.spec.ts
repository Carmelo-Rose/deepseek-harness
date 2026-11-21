import { describe, expect, it } from 'vitest'
import {
  IMAGE_REFERENCE_COUNT_MODEL_MESSAGE, IMAGE_REFERENCE_COUNT_USER_MESSAGE, imageReferenceClarifyText,
  imageReferenceCountText, resolveImageReferenceDispatch,
} from '../src/reference-dispatch.ts'

describe('resolveImageReferenceDispatch', () => {
  it('edits each source once when an ordinary edit asks for the same total', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '保留商品', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张图分别改成白底，保留商品', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别把这三张图改成白底', imageCount: 4, variants: 4,
    })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'each' })
  })

  it('asks and does not choose images when an ordinary edit total differs', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 2,
    })).toEqual({ kind: 'clarify', reason: 'count' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 3, variants: 2,
    })).toEqual({ kind: 'clarify', reason: 'count' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色', imageCount: 2, variants: 4,
    })).toEqual({ kind: 'clarify', reason: 'count' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别处理一下', imageCount: 2, variants: 4,
    })).toEqual({ kind: 'clarify', reason: 'count' })
    expect(imageReferenceClarifyText('user', 'count')).toBe(IMAGE_REFERENCE_COUNT_USER_MESSAGE)
    expect(imageReferenceClarifyText('model', 'count')).toBe(IMAGE_REFERENCE_COUNT_MODEL_MESSAGE)
    expect(imageReferenceCountText('user', [1, 2])).toContain('生成张数当前可以是 1、2。')
    expect(imageReferenceCountText('user', [1, 2])).not.toContain('4')
    expect(imageReferenceCountText('model', [1, 2])).toBe(`${IMAGE_REFERENCE_COUNT_MODEL_MESSAGE} Variants currently available: 1, 2.`)
    expect(imageReferenceCountText('user', [1, 2, 4, 6, 8])).toContain('1、2、4、6、8')
  })

  it('keeps an explicit composite, poster, or shared reference as one joint request', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '参考三图合成一张海报', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '把这三个商品放进同一张海报', imageCount: 3, variants: 4,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '合成海报分别出两版', imageCount: 3, variants: 2,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '这几张共同参考', imageCount: 2, variants: 4,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '这几张共同参考，分别出两版', imageCount: 2, variants: 4,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '一起参考，出两个版本', imageCount: 3, variants: 2,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '把这三个商品放进同一张海报，三个商品都要保留，背景为纯白色。', imageCount: 3, variants: 1,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '共同参考，都要保留', imageCount: 2, variants: 4,
    })).toEqual({ kind: 'joint' })
  })

  it('does not split a single image, a locked template, or a prompt with no edit', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 1, variants: 4,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 2, variants: 2, locked: true,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张图都很清楚', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景都很好看', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张的照片都很清楚', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '第一张是商品图', imageCount: 2,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别出两版', imageCount: 1, variants: 2,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别出两版', imageCount: 2, variants: 2, locked: true,
    })).toEqual({ kind: 'joint' })
  })

  it('asks instead of generating when an edit conflicts with a composite or different roles', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '每张图分别改成白底，再合成一张海报', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景，再合成一张海报', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色，再合成一张海报', imageCount: 3,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张图分别改白底，第一张的帽子用到第二张', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '用第一张的模特换到第二张', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 2, variants: 2, includeReferenceModels: true,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别出两版', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '出两个版本', imageCount: 3, variants: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景，分别出两版', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '用第一张的模特换到第二张，分别出两版', imageCount: 2, variants: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
  })
})
