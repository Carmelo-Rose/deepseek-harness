import { describe, expect, it } from 'vitest'
import {
  IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE, IMAGE_REFERENCE_CLARIFY_USER_MESSAGE, IMAGE_REFERENCE_MODELS_USER_MESSAGE,
  imageReferenceClarifyText, resolveImageReferenceDispatch,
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

  it('names the audience and the reason in the clarify sentence', () => {
    expect(imageReferenceClarifyText('user', 'conflict')).toBe(IMAGE_REFERENCE_CLARIFY_USER_MESSAGE)
    expect(imageReferenceClarifyText('user', 'reference-models')).toBe(IMAGE_REFERENCE_MODELS_USER_MESSAGE)
    expect(imageReferenceClarifyText('model', 'conflict')).toBe(IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE)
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
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景，再合成一张海报', imageCount: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张背景各换不同颜色，再合成一张海报', imageCount: 3,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '每张图分别改白底，第一张的帽子用到第二张', imageCount: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '把每张图的衣服分别穿到第二张的模特身上', imageCount: 3,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景', imageCount: 2, includeReferenceModels: true,
    })).toEqual({ kind: 'clarify', reason: 'reference-models' })
    expect(resolveImageReferenceDispatch({
      prompt: '分别出两版', imageCount: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '出两个版本', imageCount: 3,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
    expect(resolveImageReferenceDispatch({
      prompt: '改背景，分别出两版', imageCount: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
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

  it('reads a picture called by number, position, or role as one joint request, reference models or not', () => {
    for (const prompt of [
      '将图片1中的围巾的款式替换成图片2的款式，保留图片1围巾的系法。',
      '把图片一的围巾换成图片二的花纹', '照片1的帽子改成照片2的颜色', '图A的背景换成图B的背景',
      '图（1）的衣服改成图（2）的版型', '图1：模特，图2：衣服，把衣服换掉', '图片2版型不变，改成图片1的颜色',
      '把1号图的围巾换成2号图的款式', '第一幅的花纹换成第二幅的', '把围巾换成另一张的花纹',
      '左图的帽子改成右图的颜色', '把围巾换成这款', '模特衣服改成产品图里的花纹',
      '参考这条围巾的系法，改一下我的产品', '模仿这个系法改一下',
    ]) {
      for (const includeReferenceModels of [false, true]) {
        expect(resolveImageReferenceDispatch({ prompt, imageCount: 2, includeReferenceModels }), prompt)
          .toEqual({ kind: 'joint' })
      }
    }
  })

  it('does not read a ratio, size, count, or ordinary word after 图 as a picture number', () => {
    for (const prompt of [
      '把图片改成1:1', '图片1:1，换成白底', '图片3张都换成白底', '图2K高清，背景换掉', '图1.5倍放大，去掉文字',
      '图一起换成白底', '图片一键换背景', '把图四周的边框去掉', '去掉图二维码', '图片三个角的文字去掉',
      '换成另一种背景', '改成白底图', '为这件衣服换不同的背景', '处理图片 1.换背景 2.去水印',
    ]) {
      expect(resolveImageReferenceDispatch({ prompt, imageCount: 2 }), prompt).toEqual({ kind: 'each' })
    }
  })

  it('lets a shared reference also edit, unless it says every image is edited on its own', () => {
    for (const prompt of ['一起参考，把围巾换成红色', '共同参考，改成白底']) {
      expect(resolveImageReferenceDispatch({ prompt, imageCount: 2, includeReferenceModels: true }), prompt)
        .toEqual({ kind: 'joint' })
    }
    expect(resolveImageReferenceDispatch({
      prompt: '一起参考，每张分别改成白底', imageCount: 2,
    })).toEqual({ kind: 'clarify', reason: 'conflict' })
  })
})
