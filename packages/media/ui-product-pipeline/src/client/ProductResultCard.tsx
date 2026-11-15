/** Explicit partial results and source-limited manual retries for product image jobs. */
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProductPipelineJobSettledEventData } from '@deepseek-ai/dsh-product-pipeline/types'
import { uiActionTarget, type UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { productSetUserMessage } from './prompt.ts'
import type {} from './result-definition.ts'
import css from './ProductResultCard.module.css'

/** Composer action scoped to the receiving Session; it never submits the request. */
export interface ProductResultActions {
  /**
   * Insert the retry request into an empty composer without submitting it.
   * @param text - request limited to safe failed main-image sources.
   * @returns whether the draft was inserted or existing composer work was retained.
   */
  readonly prefillRetry: (text: string) => 'filled' | 'occupied'
  /** Local click log. */
  readonly recordUiAction?: UiActionRecorder
}

/**
 * Render the durable result and every failed source recorded by the job.
 * @param props - persistent outcome, translated copy, and a manual draft action.
 * @returns a result card whose retry request includes only safe failed main sources.
 */
export function ProductResultCard({ node, prefillRetry, recordUiAction = () => undefined, t }:
  Pick<PropsRuntime<'conversation.chat.node', 'product-pipeline-result'>, 'node'>
  & PropsLocale<'productPipeline'> & ProductResultActions) {
  const result: ProductPipelineJobSettledEventData = node.data
  const [feedback, setFeedback] = useState<'filled' | 'occupied' | undefined>()
  const failures = result.main?.failed ?? []
  const retryStems = failures.filter(frame => frame.retryable).map(frame => frame.stem)
  const selected = result.branches.filter(branch => branch.status !== 'not-selected')
  const legacyFailures = result.main === undefined
    ? result.branches.find(branch => branch.branch === 'main')?.failedSources ?? [] : []
  const retry = (): void => {
    recordUiAction('product-pipeline', 'retry', uiActionTarget(result.jobId))
    const text = productSetUserMessage(result.relativePath, [
      t('prompt.range', { label: t('range.main'), range: 'main' }),
      t('result.retry.sources', { sources: JSON.stringify(retryStems) }),
    ].join('\n'))
    setFeedback(prefillRetry(text))
  }
  return <section className={css.card} aria-label={t('result.title')} data-product-result={result.jobId}>
    <div className={css.heading}>
      <span className={css.title}>{t('result.title')}</span>
      <span className={css.status} data-outcome={result.overall}>{t(`result.${result.overall}`)}</span>
    </div>
    <p className={css.path}>{result.relativePath}</p>
    {result.main !== undefined && <p className={css.summary}>
      {t('result.main.count', { completed: result.main.completed, total: result.main.planned })}
    </p>}
    <ul className={css.branches}>{selected.map(branch => <li key={branch.branch}>
      {t(`result.branch.${branch.branch}`)}{t('result.separator')}{t(branch.status === 'succeeded'
        ? 'result.branch.succeeded' : 'result.branch.failed')}
    </li>)}</ul>
    {failures.length > 0 && <ul className={css.failures} aria-label={t('result.failures')}>
      {failures.map(frame => <li key={frame.stem} className={css.failure}>
        <span className={css.file}>{frame.name}</span>
        <span>{frame.attempts === null ? t('result.attempts.unknown') : t('result.attempts', { count: frame.attempts })}</span>
        <span className={css.reason}>{t(`result.reason.${frame.reasonCode}`)}</span>
      </li>)}
    </ul>}
    {legacyFailures.length > 0 && <ul className={css.failures} aria-label={t('result.failures')}>
      {legacyFailures.map(name => <li key={name} className={css.failure}><span className={css.file}>{name}</span></li>)}
    </ul>}
    {failures.some(frame => !frame.retryable) && <p className={css.hint}>{t('result.verify')}</p>}
    {retryStems.length > 0 && <div className={css.actions}>
      <Button variant="outline" size="sm" onClick={retry}>{t('result.retry')}</Button>
      <span className={css.hint}>{t('result.retry.hint')}</span>
    </div>}
    {feedback !== undefined && <p className={css.hint} role="status">{t(`result.prefill.${feedback}`)}</p>}
  </section>
}
