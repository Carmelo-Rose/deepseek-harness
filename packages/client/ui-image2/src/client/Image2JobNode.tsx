import { IconSparkle16, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2JobId } from '@deepseek-ai/dsh-image2-mode/types'
import type {} from './image2-job-definition.ts'
import { ImageGallery } from './ImageGallery.tsx'
import { galleryFromSnapshot } from './meta.ts'
import type { GenerateImageFace } from './slots.ts'
import css from './GenerateImageRow.module.css'
import jobCss from './Image2JobNode.module.css'

/** Injected verbs for one Image2 job node. */
export interface Image2JobInjected extends GenerateImageFace {
  cancel: (jobId: Image2JobId) => Promise<void>
}

/** Full Image2 job node props. */
export type Image2JobNodeProps =
  PropsRuntime<'conversation.chat.node', 'image2-job'>
  & InjectFace<Image2JobInjected>
  & PropsLocale<'image2'>

/**
 * Conversation Node for one Image2 job: running status, soft-stop, gallery.
 */
export function Image2JobNode({ node, loadImage, cancel, t }: Image2JobNodeProps) {
  const { jobId, prompt, aspectRatio, variants, snapshot, status } = node.data
  const gallery = galleryFromSnapshot(snapshot, aspectRatio)
  const reading = status === 'running' ? 'running'
    : snapshot.stopped ? 'stopped'
      : gallery === null ? 'ok'
        : gallery.images.length === 0 ? 'failed'
          : gallery.failedSlots.length > 0 ? 'partial'
            : 'ok'
  const summary = status === 'running' ? t('row.running')
    : reading === 'failed' ? t('row.failed')
      : reading === 'partial' ? t('row.partial')
        : t('row.summary', {
          succeeded: snapshot.succeeded,
          variants,
          ratio: aspectRatio,
        })
  return (
    <div className={css.card} data-image2-job={jobId} data-state={reading}>
      <div className={css.row}>
        <span className={css.icon}>
          {reading === 'failed'
            ? <StateDot state="error" />
            : reading === 'stopped'
              ? <StateDot state="warning" />
              : <IconSparkle16 size={14} />}
        </span>
        <span className={css.title}>{t('job.title')}</span>
        <span className={css.separator} aria-hidden />
        <span className={css.summary}>{prompt}</span>
        <span className={css.status}>{summary}</span>
        {status === 'running' && (
          <button
            type="button"
            className={jobCss.stop}
            onClick={() => { void cancel(jobId) }}
          >
            {t('job.stop')}
          </button>
        )}
      </div>
      {gallery !== null && <ImageGallery gallery={gallery} loadImage={loadImage} t={t} />}
    </div>
  )
}
