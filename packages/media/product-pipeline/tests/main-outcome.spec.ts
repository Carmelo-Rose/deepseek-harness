import { describe, expect, it } from 'vitest'
import { cloudMainCheckpointSchema } from '../src/cloud-main.ts'
import { summarizeInterruptedMain, summarizeMainResult } from '../src/main-outcome.ts'
import { productJobRecordSchema } from '../src/product-jobs.ts'
import { renderInterruptedProductSetJobOutput } from '../src/job-output.ts'

function checkpoint(stem: string, state: 'accepted' | 'failed' | 'published' | 'classified') {
  const image = { attachmentId: 'sha256:reference', mediaType: 'image/jpeg', bytes: 1, width: 1, height: 1 }
  return cloudMainCheckpointSchema.parse({
    stem, name: stem + '.jpg', sourceHash: stem, model: 'test', promptVersion: 'v1', prompt: 'keep product',
    classificationVersion: 'v1', classifierKey: 'test', deadline: 60_000, state, sourceAttachment: image,
    classification: { kind: 'full', confidence: 1, reason: 'whole article' },
    ...(state === 'classified' ? {} : { taskId: stem + '-task' }),
    ...(state === 'failed' ? { attempts: 3, reason: 'generate failed', failureLog: [
      { attempt: 1, at: 1, taskId: 'first', error: 'generate failed', errorCode: 'vendor-task-failed' },
      { attempt: 2, at: 2, taskId: 'second', error: 'generate failed', errorCode: 'vendor-task-failed' },
      { attempt: 3, at: 3, taskId: stem + '-task', error: 'generate failed', errorCode: 'vendor-task-failed' },
    ] } : {}),
    ...(state !== 'published' ? {} : { resultAttachment: image, record: {
      stem, fileName: stem + '.png', attempts: 1, qa: 'review', sha256: 'hash', actualVersion: 'cloud-reference-v1',
      model: 'test', promptVersion: 'v1', sourceHash: stem, sourceAttachment: image, resultAttachment: image,
    } }),
  })
}

describe('main image outcome reports', () => {
  it('keeps unrecorded local attempts unknown and does not infer safe retries from a message', () => {
    expect(summarizeMainResult([{ stem: 'a', name: 'a.jpg', reason: 'vendor task failed' }], 1)).toEqual({
      planned: 2, completed: 1, failed: [{ stem: 'a', name: 'a.jpg', reason: 'vendor task failed',
        reasonCode: 'generation-failed', attempts: null, retryable: false }],
    })
  })

  it.each([false, true])('reports published files beside vendor failures while retaining accepted tasks (cancelled=%s)', (cancelled) => {
    const record = productJobRecordSchema.parse({
      id: 'product-set-00000000-0000-0000-0000-000000000000', owner: 'session-test', tenant: 'test',
      sourceRoot: '/source', detailRoot: '/detail', request: { relativePath: 'p1', workflowId: 'hat-main', mainBackend: 'cloud', range: 'main' },
      cloudConfig: { model: 'test', promptVersion: 'v1', prompt: 'keep product', concurrency: 1,
        referenceMaxEdge: 1000, referenceJpegQuality: 95, sourceVisionMaxTokens: 256, classificationVersion: 'v1',
        classifier: { enabled: true, baseUrl: 'https://vision.example', model: 'test', apiKeyEnv: 'TEST', minConfidence: 0.7, timeoutMs: 1000 } },
      sourceManifest: ['done', 'failed', 'accepted'].map(stem => ({ stem, name: stem + '.jpg', hash: stem })),
      stagingRoot: '/staging', startedAt: 1, deadline: 60_000, status: 'running',
      read: false, noticeAck: false, removed: false, settledLogged: false, ready: true, comfy: {}, published: [],
      cloud: { done: checkpoint('done', 'published'), failed: checkpoint('failed', 'failed'), accepted: checkpoint('accepted', 'accepted') },
      plan: { eligible: 3, pending: 3, model: 'test', sourceStems: ['done', 'failed', 'accepted'] },
    })
    const outcome = summarizeInterruptedMain(record, ['主图/done.png'])
    expect(outcome).toMatchObject({ planned: 3, completed: 1, failed: [
      { stem: 'failed', attempts: 3, retryable: true },
      { stem: 'accepted', attempts: 1, reasonCode: 'submission-outcome-unknown', retryable: false },
    ] })
    const text = renderInterruptedProductSetJobOutput({ relativePath: 'p1', main: outcome,
      publishedFiles: ['主图/done.png'], cancelled, unresolved: true, reason: 'task deadline reached' }, '/detail/p1')
    expect(text).toContain(cancelled ? '商品任务已取消，已完成成品保留' : '部分成功，已交付 1 张')
    expect(text).toContain('主图成功 1/3 张')
    expect(text).toContain('failed.jpg（已尝试 3 次）')
    expect(text).toContain('仅重新生成失败图片」重试 failed.jpg，已成功图片保留')
    expect(text).toContain('请先核查原任务，勿重复提交')
    expect(text).toContain('成品目录：\n```text\n/detail/p1\n```')
    expect(text).not.toContain('接单结果未知')
  })
})
