/** Conversation card for one logo-removal batch: previews, downloads, and unfinished reasons. */
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  logoCountLine, logoItemFailureLine, logoLocationUncertain, logoRemovalCounts,
} from '@deepseek-ai/dsh-product-pipeline/logo-removal-publication'
import type { LogoRemovalPublication, LogoRemovalPublicationItem } from '@deepseek-ai/dsh-product-pipeline/types'
import type {} from './logo-result-definition.ts'
import { logoArchiveUrl, logoFileUrl, logoProgressUrl } from './logo-api.ts'
import css from './LogoResultCard.module.css'

/** Status reads, one-image retry, and the image-generation handoff. */
export interface LogoResultActions {
  /**
   * @param batchId - batch shown on the card.
   * @param signal - cancelled when the card unmounts.
   * @returns the latest snapshot, or undefined when unavailable.
   */
  readonly readStatus: (batchId: string, signal: AbortSignal) => Promise<LogoRemovalPublication | undefined>
  /**
   * @param batchId - batch shown on the card.
   * @param itemId - failed image to process again.
   * @param signal - cancelled when the card unmounts.
   * @returns whether the host accepted the retry.
   */
  readonly retryItem?: (batchId: string, itemId: string, signal: AbortSignal) =>
  Promise<{ readonly ok: true } | { readonly ok: false; readonly code?: string }>
  /**
   * Stage one finished image in image generation. Does not start a job.
   * @param fileName - file name shown on the composer.
   * @param url - same-origin result URL.
   * @returns whether the image was added.
   */
  readonly sendToImage2?: (fileName: string, url: string) => Promise<boolean>
  /** Session that owns the card. The progress page uses it to return here. */
  readonly sessionId?: SessionId | string
  /** Active interface language, or a reader for it. */
  readonly language?: string | (() => string)
}

/**
 * Show finished previews, downloads, unfinished reasons, and a link to the read-only progress page.
 * @param props - persisted snapshot, actions, and localized labels.
 * @returns the result card.
 */
export function LogoResultCard({
  node, readStatus, retryItem, sendToImage2, sessionId = '', language = 'zh', t,
}: Pick<PropsRuntime<'conversation.chat.node', 'logo-removal-result'>, 'node'>
  & PropsLocale<'productPipeline'> & LogoResultActions) {
  const [live, setLive] = useState(node.data)
  const [unavailable, setUnavailable] = useState(false)
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const [note, setNote] = useState<Readonly<Record<string, string>>>({})
  const [pollEpoch, setPollEpoch] = useState(0)
  useEffect(() => {
    setLive(node.data)
    setUnavailable(false)
  }, [node.data])
  useEffect(() => {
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
  }, [node.data, readStatus, pollEpoch])
  const data = live
  const lang = surfaceLanguage(language)
  const counts = logoRemovalCounts(data.items, data.phase)
  const terminal = data.phase === 'done'
  const active = data.items.filter(item => !item.ignored)
  const finished = terminal ? active.filter(item => item.status === 'done' || item.status === 'skipped') : []
  const unfinished = terminal ? active.filter(item => item.status !== 'done' && item.status !== 'skipped') : []
  const heading = !terminal ? 'logo.outcome.running' : counts.failed > 0 ? 'logo.outcome.partial' : 'logo.outcome.repaired'
  const percent = data.totalCount > 0 ? Math.min(100, Math.round(data.completedCount / data.totalCount * 100)) : terminal ? 100 : 0
  const progressHref = logoProgressUrl(data.id, sessionId, lang)
  async function onRetry(item: LogoRemovalPublicationItem): Promise<void> {
    if (retryItem === undefined) return
    setBusy(item.id)
    const outcome = await retryItem(data.id, item.id, new AbortController().signal)
    if (!outcome.ok) {
      const text = outcome.code === 'needs-confirm' ? t('logo.batch.uncertain')
        : outcome.code === 'not-found' ? t('logo.batch.missing')
          : outcome.code === 'stopping' ? t('logo.batch.stopping')
            : t('logo.batch.host')
      setNote(current => ({ ...current, [item.id]: text }))
    } else {
      const next = await readStatus(data.id, new AbortController().signal)
      if (next !== undefined) setLive(next)
      // Retry moves the batch back to running without a new session event, so polling must re-arm.
      setPollEpoch(epoch => epoch + 1)
    }
    setBusy(undefined)
  }
  async function onImage2(item: LogoRemovalPublicationItem): Promise<void> {
    if (sendToImage2 === undefined) return
    setBusy(item.id)
    const added = await sendToImage2(fileLabel(item.name), logoFileUrl(data.id, item.id, 'result'))
    setNote(current => added ? clearNote(current, item.id) : { ...current, [item.id]: t('logo.image2Failed') })
    setBusy(undefined)
  }
  return <section className={css.card}>
    <h3 className={css.title}>{t(heading)}</h3>
    {!terminal && <div className={css.bar} role="progressbar" aria-label={t('logo.chip')}
      aria-valuemin={0} aria-valuemax={Math.max(1, data.totalCount)} aria-valuenow={data.completedCount}>
      <div className={css.fill} style={{ width: `${String(percent)}%` }} />
    </div>}
    <p className={css.summary} aria-live="polite">
      {terminal ? logoCountLine(counts, lang) : t('logo.progressSimple', { completed: data.completedCount, total: data.totalCount })}
    </p>
    {finished.length > 0 && <ul className={css.items}>
      {finished.map(item => <li key={item.id} className={css.item}>
        <img className={css.thumb} alt={fileLabel(item.name)} src={logoFileUrl(data.id, item.id, 'result-preview')} />
        <div>
          <p className={css.name}>{fileLabel(item.name)}</p>
          <p className={css.actions}>
            <a className={css.action} href={logoFileUrl(data.id, item.id, 'result')} download={fileLabel(item.name)}>{t('logo.download')}</a>
            <button type="button" className={css.action} disabled={busy === item.id} onClick={() => { void onImage2(item) }}>{t('logo.toImage2')}</button>
          </p>
          {note[item.id] !== undefined && <p className={css.notice}>{note[item.id]}</p>}
        </div>
      </li>)}
    </ul>}
    {finished.length > 0 && <p className={css.actions}>
      <a className={css.action} href={logoArchiveUrl(data.id)}>{t('logo.downloadAll')}</a>
    </p>}
    {unfinished.length > 0 && <>
      <h4 className={css.title}>{t('logo.incompleteTitle')}</h4>
      <ul className={css.items}>
        {unfinished.map((item) => {
          const uncertain = item.verdict === 'needs-confirm' || logoLocationUncertain(item.error)
          return <li key={item.id} className={css.item}>
            <img className={css.thumb} alt={fileLabel(item.name)} src={logoFileUrl(data.id, item.id, 'preview')} />
            <div>
              <p className={css.name}>{fileLabel(item.name)}：{logoItemFailureLine(item.error, lang)}</p>
              {uncertain && <p className={css.summary}>{t('logo.uncertainHint')}</p>}
              <p className={css.actions}>
                {!uncertain && <button type="button" className={css.action} disabled={busy === item.id} onClick={() => { void onRetry(item) }}>{t('logo.retry')}</button>}
                <a className={css.action} href={logoFileUrl(data.id, item.id, 'original')} download={fileLabel(item.name)}>{t('logo.downloadOriginal')}</a>
              </p>
              {note[item.id] !== undefined && <p className={css.notice}>{note[item.id]}</p>}
            </div>
          </li>
        })}
      </ul>
    </>}
    <p className={css.actions}><a className={css.action} href={progressHref}>{t('logo.progress')}</a></p>
    {unavailable && <p className={css.notice} role="status">{t('logo.statusUnavailable')}</p>}
  </section>
}

function surfaceLanguage(language: string | (() => string)): 'zh' | 'en' {
  const value = typeof language === 'function' ? language() : language
  return value.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

function fileLabel(name: string): string {
  const parts = name.split('/')
  return parts[parts.length - 1] || name
}

function clearNote(current: Readonly<Record<string, string>>, id: string): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(current).filter(([key]) => key !== id))
}
