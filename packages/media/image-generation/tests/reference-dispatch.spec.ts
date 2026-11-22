import { describe, expect, it } from 'vitest'
import {
  IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE, IMAGE_REFERENCE_CLARIFY_USER_MESSAGE, imageReferenceClarifyText,
  resolveImageReferenceDispatch,
} from '../src/reference-dispatch.ts'

describe('resolveImageReferenceDispatch', () => {
  it('edits each source once for an ordinary edit of several images', () => {
    for (const prompt of [
      '改背景', '保留商品', '每张图分别改成白底，保留商品', '分别把这三张图改成白底',
      '每张背景各换不同颜色', '分别把图片背景换不同颜色', '换不同的背景', '分别处理一下',
    ]) {
      expect(resolveImageReferenceDispatch({ prompt, imageCount: 2 })).toEqual({ kind: 'each' })
    }
    expect(resolveImageReferenceDispatch({ prompt: '换不同的背景', imageCount: 3 })).toEqual({ kind: 'each' })
    expect(resolveImageReferenceDispatch({ prompt: '换不同的背景', imageCount: 5 })).toEqual({ kind: 'each' })
  })

  it('names the audience in the clarify sentence', () => {
    expect(imageReferenceClarifyText('user')).toBe(IMAGE_REFERENCE_CLARIFY_USER_MESSAGE)
    expect(imageReferenceClarifyText('model')).toBe(IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE)
  })

  it('keeps an explicit composite, poster, or shared reference as one joint request', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '参考三图合成一张海报', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '把这三个商品放进同一张海报', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '合成海报分别出两版', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '这几张共同参考', imageCount: 2,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '这几张共同参考，分别出两版', imageCount: 2,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '一起参考，出两个版本', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '把这三个商品放进同一张海报，三个商品都要保留，背景为纯白色。', imageCount: 3,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '共同参考，都要保留', imageCount: 2,
    })).toEqual({ kind: 'joint' })
  })

  it('does not split a single image, a locked template, or a prompt with no edit', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 1,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 2, locked: true,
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
      prompt: '分别出两版', imageCount: 1,
    })).toEqual({ kind: 'joint' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别出两版', imageCount: 2, locked: true,
    })).toEqual({ kind: 'joint' })
  })

  it('asks instead of generating when an edit conflicts with a composite or different roles', () => {
    expect(resolveImageReferenceDispatch({
      prompt: '每张图分别改成白底，再合成一张海报', imageCount: 2,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景，再合成一张海报', imageCount: 2,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色，再合成一张海报', imageCount: 3,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张图分别改白底，第一张的帽子用到第二张', imageCount: 2,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '把每张图的衣服分别穿到第二张的模特身上', imageCount: 3,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 2, includeReferenceModels: true,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别出两版', imageCount: 2,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '出两个版本', imageCount: 3,
    })).toEqual({ kind: 'clarify' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景，分别出两版', imageCount: 2,
    })).toEqual({ kind: 'clarify' })
  })

  it('keeps one image acting on another as one joint request, as before per-image edits', () => {
    for (const prompt of [
      '把图1的衣服换到图2的模特身上', '给模特换上这件衣服', '模特穿上这件衣服，保留模特的脸',
      '把这个商品换到这个场景里', '把产品放到这个背景里，保留产品细节', '把logo印到这个杯子上',
      '参考这张图的风格改一下我的产品图', '参考第二张的风格，把第一张改成同样的风格',
      '参考图2的构图，把图1的产品换上去', '用第一张的模特换到第二张', '把两张图融合一下',
      '用第一张的模特换到第二张，分别出两版',
    ]) {
      expect(resolveImageReferenceDispatch({ prompt, imageCount: 2 }), prompt).toEqual({ kind: 'joint' })
    }
  })

  it('still edits each image when a model or a count word is only part of the edit', () => {
    for (const prompt of ['换背景，模特保持不动', '每张图的模特都换成白底', '把这两张图的颜色换一下']) {
      expect(resolveImageReferenceDispatch({ prompt, imageCount: 2 }), prompt).toEqual({ kind: 'each' })
    }
  })
})
