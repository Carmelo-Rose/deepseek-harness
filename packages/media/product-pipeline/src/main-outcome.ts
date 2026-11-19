/** Structured main-image completion and safe retry decisions. @module @deepseek-ai/dsh-product-pipeline/main-outcome */
import type { FailedMainFrame } from './main.ts'
import type { ProductJobRecord } from './product-jobs.ts'
import type { ProductPipelineMainOutcome } from './types.ts'
import { canRetryCloudMain, cloudMainAttemptCount } from './cloud-main.ts'

/**
 * Summarize a settled main branch without treating a local unrecorded count as zero.
 * @param failed - unfinished originals returned by the renderer.
 * @param completed - verified published main-image count.
 * @returns counts and safe retry decisions.
 */
export function summarizeMainResult(failed: readonly FailedMainFrame[], completed: number): ProductPipelineMainOutcome {
  return { planned: completed + failed.length, completed, failed: failed.map(frame => ({
    stem: frame.stem, name: frame.name, reason: frame.reason,
    reasonCode: frame.reasonCode ?? 'generation-failed', attempts: frame.attempts ?? null,
    retryable: frame.retryable === true,
  })) }
}

/**
 * Recover unfinished originals after interruption, keeping accepted tasks out of fresh retries.
 * @param record - latest durable job and source checkpoints.
 * @param publishedFiles - destination files whose saved hashes still match.
 * @returns recorded main-image counts and unfinished source states.
 */
export function summarizeInterruptedMain(record: ProductJobRecord, publishedFiles: readonly string[]): ProductPipelineMainOutcome {
  const completed = new Set(publishedFiles.filter(file => file.startsWith('主图/')).map(file => file.slice(3, -4)))
  const planned = new Set(record.plan?.sourceStems ?? [])
  for (const checkpoint of Object.values(record.cloud)) {
    if (checkpoint.classification?.kind !== 'detail' || checkpoint.manualSelection === true) planned.add(checkpoint.stem)
  }
  const failed = [...planned].filter(stem => !completed.has(stem)).map((stem) => {
    const checkpoint = record.cloud[stem]
    const source = record.sourceManifest.find(item => item.stem === stem)
    const unknown = checkpoint !== undefined && ['submitting', 'accepted', 'unknown'].includes(checkpoint.state)
    return { stem, name: checkpoint?.name ?? source?.name ?? stem,
      attempts: cloudMainAttemptCount(checkpoint),
      reasonCode: unknown ? 'submission-outcome-unknown' as const : 'generation-failed' as const,
      reason: unknown ? '云端任务结果尚未确认，请先核查原任务' : checkpoint?.reason ?? '生成未完成',
      retryable: canRetryCloudMain(checkpoint),
    }
  })
  return { planned: completed.size + failed.length, completed: completed.size, failed }
}
