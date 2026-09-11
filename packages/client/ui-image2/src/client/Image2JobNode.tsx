import { useEffect, useRef } from 'react'
import { IconSparkle16, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2JobId, Image2ModelSelection } from '@deepseek-ai/dsh-image2-mode/types'
import { BatchPromptHeader } from './BatchPromptHeader.tsx'
import { IMAGE2_DEFAULT_MODEL } from './constants.ts'
import type {} from './image2-job-definition.ts'
import { Image2SlotGallery } from './ImageGallery.tsx'
import type { Image2SplitVerbs } from './Image2SplitFlow.tsx'
import { galleryFromSnapshot } from './meta.ts'
import type { GenerateImageFace } from './slots.ts'
import css from './GenerateImageRow.module.css'
import jobCss from './Image2JobNode.module.css'

/** Injected verbs for one Image2 job node. */
export interface Image2JobInjected extends GenerateImageFace {
  cancel: (jobId: Image2JobId) => Promise<void>
  /**
   * Re-run one settled slot of this job, in place. An optional `model`
   * overrides the job's own model + quality for this one slot (a downgrade
   * retry); omit to replay the job's own model, unchanged.
   */
  retrySlot: (jobId: Image2JobId, index: number, model?: Image2ModelSelection) => Promise<void>
  /** Attach one or more results to the composer as references and re-enter the mode. */
  useAsReference: (images: readonly ImageAttachmentRef[]) => Promise<void>
  /** Propose and commit the panels of one result. */
  split: Image2SplitVerbs
}

/** Full Image2 job node props. */
export type Image2JobNodeProps =
  PropsRuntime<'conversation.chat.node', 'image2-job'>
  & InjectFace<Image2JobInjected>
  & PropsLocale<'image2'>

/**
 * Conversation Node for one Image2 job: prompt-titled batch header, soft-stop,
 * and the live slot gallery — every requested slot holds its place from the
 * first frame, so the run is watched here instead of appearing only at the end.
 */
export function Image2JobNode({
  node, loadImage, cancel, retrySlot, useAsReference, split, t,
}: Image2JobNodeProps) {
  const { jobId, prompt, aspectRatio, variants, snapshot, status, model } = node.data
  const jobModel = model ?? IMAGE2_DEFAULT_MODEL
  const cardRef = useRef<HTMLDivElement | null>(null)
  const revealed = useRef(false)
  const gallery = galleryFromSnapshot(snapshot, aspectRatio)
  const reading = status === 'running' ? 'running'
    : snapshot.stopped ? 'stopped'
      : gallery === null ? 'ok'
        : gallery.images.length === 0 ? 'failed'
          : gallery.failedSlots.length > 0 ? 'partial'
            : 'ok'
  const summary = status === 'running'
    ? t('row.progress', { done: snapshot.succeeded, total: variants })
    : reading === 'stopped' ? t('row.stopped')
      : reading === 'failed' ? t('row.failed')
        : reading === 'partial' ? t('row.partial')
          : t('row.summary', {
            succeeded: snapshot.succeeded,
            variants,
            ratio: aspectRatio,
          })
  // A run the reader just started must be watchable. The Chat scrollport reads
  // an unrecorded scroll as reader input, so landing at the floor hands follow
  // ownership back — which is exactly what someone who just pressed Send wants.
  useEffect(() => {
    if (revealed.current || status !== 'running') return
    revealed.current = true
    cardRef.current?.scrollIntoView({ block: 'nearest' })
  }, [status])

  return (
    <div ref={cardRef} className={`${css.card} ${jobCss.job}`} data-single={variants === 1 || undefined} data-image2-job={jobId} data-state={reading}>
      <BatchPromptHeader
        prompt={prompt}
        fallbackTitle={t('job.title')}
        status={summary}
        icon={reading === 'failed'
          ? <StateDot state="error" />
          : reading === 'stopped'
            ? <StateDot state="warning" />
            : <IconSparkle16 size={14} />}
        trailing={status === 'running'
          ? (
            <button
              type="button"
              className={jobCss.stop}
              onClick={() => { void cancel(jobId) }}
            >
              {t('job.stop')}
            </button>
          )
          : undefined}
        t={t}
      />
      {snapshot.slots.length > 0 && (
        <Image2SlotGallery
          slots={snapshot.slots}
          aspectRatio={aspectRatio}
          loadImage={loadImage}
          // A re-run only makes sense once this job settled: a live run may
          // still turn the slot around on its own retries.
          onRetry={status === 'completed'
            ? (index: number) => { void retrySlot(jobId, index) }
            : undefined}
          onUseAsReference={(images) => { void useAsReference(images) }}
          split={split}
          selectionScope={jobId}
          jobModel={jobModel}
          onDowngrade={status === 'completed'
            ? (indices: readonly number[], selection: Image2ModelSelection) => {
              void Promise.all(indices.map(async index => retrySlot(jobId, index, selection)))
            }
            : undefined}
          t={t}
        />
      )}
    </div>
  )
}
