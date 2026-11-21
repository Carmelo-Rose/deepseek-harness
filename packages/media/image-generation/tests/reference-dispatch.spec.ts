import { describe, expect, it } from 'vitest'
import { resolveImageReferenceDispatch } from '../src/reference-dispatch.ts'

const EACH = '每张图分别改成白底，保留商品'

describe('resolveImageReferenceDispatch', () => {
  it('edits each source image when the prompt asks for the same edit on every image', () => {
    expect(resolveImageReferenceDispatch({ prompt: EACH, imageCount: 3, variants: 1 })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别把这三张图改成白底', imageCount: 3,
    })).toEqual({ kind: 'each' })
  })

  it('keeps a combined poster and extra versions as one joint reference', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '参考三图合成一张海报', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '合成海报分别出两版', imageCount: 3, variants: 2,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别处理一下', imageCount: 3,
    })).toEqual({ kind: 'joint' })
  })

  it('does not split a single image, a locked template, or a prompt with no edit', () => {
    expect(resolveImageReferenceDispatch({ prompt: EACH, imageCount: 1 })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: EACH, imageCount: 3, locked: true,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张图都很清楚', imageCount: 3,
    })).toEqual({ kind: 'joint' })
  })

  it('edits every image background when the prompt names that edit on each image', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色', imageCount: 3, variants: 1,
    })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色', imageCount: 3,
    })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '每一张的背景换成蓝色', imageCount: 3,
    })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '各张背景换颜色', imageCount: 2,
    })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别把这三张背景改成白底', imageCount: 3,
    })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '每一张都换背景', imageCount: 3,
    })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张的照片改成白底', imageCount: 3,
    })).toEqual({ kind: 'each' })
  })

  it('asks before generating when a per-image background edit also asks for something else', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色', imageCount: 3, variants: 4,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色', imageCount: 3, variants: 2,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色，再合成一张海报', imageCount: 3,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色，第一张的颜色用到第二张', imageCount: 3,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色', imageCount: 3, includeReferenceModels: true,
    })).toEqual({ kind: 'clarify' })
  })

  it('keeps a vague background request and a bare 分别 as one joint reference', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别换一下背景', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景都很好看', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张的照片都很清楚', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色', imageCount: 1,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色', imageCount: 3, locked: true,
    })).toEqual({ kind: 'joint' })
  })

  it('asks instead of splitting when the each-image edit conflicts with another reading', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '每张图分别改成白底，再合成一张海报', imageCount: 3,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张图分别改白底，第一张的帽子用到第二张', imageCount: 3,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: EACH, imageCount: 3, variants: 2,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: EACH, imageCount: 3, includeReferenceModels: true,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '用第一张的模特换到第二张', imageCount: 2,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '第一张是商品图', imageCount: 2,
    })).toEqual({ kind: 'joint' })
  })
})
