/** Report-link loading and errors live outside any guessed Session. */
import { useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './report.module.css'

/** Deep-link navigation is authorized before a Session is selected. */
export interface ReportLinkActions {
  destination: string | null
  /** Resolve report access, then select its existing Session. */
  navigate: (signal: AbortSignal) => Promise<void>
}

/**
 * Navigate an incoming report URL and show recoverable errors.
 * @param props - current destination, navigation callback, and copy.
 * @returns an error dialog or no additional UI.
 */
export function ReportLink({ destination, navigate, t }: ReportLinkActions & PropsLocale<'luopanReport'>) {
  const [failed, setFailed] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (destination === null) return
    const controller = new AbortController()
    setFailed(false)
    void navigate(controller.signal).catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => { controller.abort() }
  }, [destination, navigate, attempt])
  if (!failed || dismissed) return null
  return <div className={css.overlay}><section className={css.dialog} role="alertdialog" aria-label={t('title')}>
    <p>{t('unavailable')}</p>
    <button onClick={() => { setAttempt(value => value + 1) }}>{t('retry')}</button>
    <a href="__gw/login">{t('account')}</a>
    <button onClick={() => { setDismissed(true) }}>{t('dismiss')}</button>
  </section></div>
}

/** Session-mounted opener waits until the sidebar store has been instantiated. */
export interface ReportAutoOpenActions {
  reportId: string | null
  openReport: (reportId: string, signal: AbortSignal) => Promise<void>
}

/**
 * Open the requested report after the selected Session's UI commits.
 * @param props - validated incoming report and Session-bound navigation.
 * @returns a retry control only when the report could not be opened.
 */
export function ReportAutoOpen({ reportId, openReport, t }: ReportAutoOpenActions & PropsLocale<'luopanReport'>) {
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (reportId === null) return
    const controller = new AbortController()
    setFailed(false)
    void openReport(reportId, controller.signal).catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => { controller.abort() }
  }, [reportId, openReport, attempt])
  return failed ? <button title={t('failed')} onClick={() => { setAttempt(value => value + 1) }}>{t('retry')}</button> : null
}
