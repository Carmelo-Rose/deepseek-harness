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
