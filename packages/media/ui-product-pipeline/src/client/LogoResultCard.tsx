/** Conversation progress and export location for one logo-removal batch. */
import { useEffect, useState } from 'react'
import {
  Button, IconCheckOutlineRegular, IconCopyOutlineRegular, IconDownloadOutlineRegular,
  IconFolderOpenOutlineRegular, useClipboardCopy,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LogoRemovalPublication } from '@deepseek-ai/dsh-product-pipeline/types'
import { LOGO_REMOVAL_PATH } from './logo-api.ts'
import type {} from './logo-result-definition.ts'
import css from './LogoResultCard.module.css'

/** Status reads are cancelled when the card unmounts. */
export interface LogoResultActions {
  /**
   * @param batchId - batch shown on the card.
   * @param signal - cancelled when the card unmounts.
   * @returns the latest snapshot, or undefined when unavailable.
   */
  readonly readStatus: (batchId: string, signal: AbortSignal) => Promise<LogoRemovalPublication | undefined>
}

/**
 * Show processing progress, incomplete counts, and the actual export location.
 * @param props - persisted snapshot, status reader, and localized labels.
 * @returns the result card.
 */
export function LogoResultCard({ node, readStatus, t }:
  Pick<PropsRuntime<'conversation.chat.node', 'logo-removal-result'>, 'node'>
  & PropsLocale<'productPipeline'> & LogoResultActions) {
  const [live, setLive] = useState(node.data)
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    setLive(node.data)
    setUnavailable(false)
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const pull = async (): Promise<void> => {
      let next: LogoRemovalPublication | undefined
      try {
        next = await readStatus(node.data.id, abort.signal)
      } catch (error: unknown) {
        // A failed read must not stop progress updates for the mounted card.
        void error
      }
      if (abort.signal.aborted) return
      setUnavailable(next === undefined)
      if (next !== undefined) setLive(next)
      if (next === undefined || next.phase !== 'done') timer = setTimeout(() => { void pull() }, 2000)
    }
    void pull()
    return () => {
      abort.abort()
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [node.data, readStatus])
  const data = live
  const { copied, onCopy } = useClipboardCopy(data.outputDir)
  const active = data.items.filter(item => !item.ignored)
  const incomplete = active.filter(item => item.status === 'failed' || item.status === 'pending').length
  const uncertain = active.filter(item => item.verdict === 'needs-confirm').length
  const saved = active.some(item => item.status === 'done' || item.status === 'skipped')
  const downloadable = active.filter(item => item.status === 'done' || item.status === 'skipped')
  const zipHref = downloadable.length > 0
    ? `${LOGO_REMOVAL_PATH}?${new URLSearchParams({ op: 'zip', batch: data.id, ids: downloadable.map(item => item.id).join(',') }).toString()}`
    : null
  const terminal = data.phase === 'done'
  let heading: 'logo.outcome.running' | 'logo.outcome.partial' | 'logo.outcome.repaired'
  if (!terminal) heading = 'logo.outcome.running'
  else if (incomplete > 0) heading = 'logo.outcome.partial'
  else heading = 'logo.outcome.repaired'
  let percent: number
  if (data.totalCount > 0) percent = Math.min(100, Math.round(data.completedCount / data.totalCount * 100))
  else if (terminal) percent = 100
  else percent = 0
  return <section className={css.card}>
    <h3 className={css.title}>
      {terminal && incomplete === 0 && <span className={css.titleMark} aria-hidden="true"><IconCheckOutlineRegular size={14} /></span>}
      {t(heading)}
    </h3>
    <div className={css.bar} role="progressbar" aria-label={t('logo.chip')}
      aria-valuemin={0} aria-valuemax={Math.max(1, data.totalCount)} aria-valuenow={data.completedCount}>
      <div className={css.fill} style={{ width: `${String(percent)}%` }} />
    </div>
    <p className={css.summary} aria-live="polite">{t('logo.progressSimple', { completed: data.completedCount, total: data.totalCount })}</p>
    {terminal && incomplete > 0 && <p className={css.notice}>{t('logo.incomplete', { count: incomplete })}</p>}
    {terminal && uncertain > 0 && <p className={css.notice}>{t('logo.review', { count: uncertain })}</p>}
    {terminal && saved && <div className={css.location}>
      <span className={css.locationIcon} aria-hidden="true"><IconFolderOpenOutlineRegular size={14} /></span>
      <div className={css.locationBody}>
        <span className={css.locationLabel}>{t('logo.savedLabel')}</span>
        <span className={css.locationPath}>{data.outputDir}</span>
      </div>
      <Button variant="ghost" size="sm" className={css.copyButton}
        icon={copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
        onClick={onCopy}>
        {copied ? t('logo.copied') : t('logo.copyPath')}
      </Button>
    </div>}
    {terminal && zipHref !== null && <a className={css.downloadPrimary} href={zipHref} download aria-label={t('logo.downloadZip.aria')}>
      <span className={css.buttonIcon} aria-hidden="true"><IconDownloadOutlineRegular size={14} /></span>
      {t('logo.downloadZip')}
    </a>}
    {unavailable && <p className={css.notice} role="status">{t('logo.statusUnavailable')}</p>}
  </section>
}
