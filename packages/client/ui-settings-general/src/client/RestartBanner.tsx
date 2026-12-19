/**
 * Frame-wide notice for a deliberate Host restart. It is the one place the
 * user can tell "the system is updating" from "something broke": it shows only
 * while Connection reports `restarting` (the Host announced the restart before
 * closing), swaps to a retry offer when the update runs long, and confirms
 * recovery before leaving. Plain connection loss keeps the sidebar indicator.
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  IconCheckOutlineRegular, IconLoadingOutlineRegular, IconWarningOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './RestartBanner.module.css'

/** How long a restart may run before the banner stops promising a short wait. */
export const RESTART_SLOW_AFTER_MS = 60_000

/** How long the recovery confirmation stays before it starts leaving. */
export const RESTART_RECOVERED_MS = 2_000

/** Exit-fade length; keep equal to the `leaving` animation duration in the stylesheet. */
const RESTART_LEAVE_MS = 200

/** Registrant-private share: the connection state source and the reconnect command. */
export interface RestartBannerInjected {
  /** Request a fresh attempt immediately. */
  reconnect: () => void
  hooks: {
    /** Connection-owned recovery lifecycle. */
    connectionState: HostObservable<ConnectionState | undefined>
  }
}

type Phase = 'restarting' | 'slow' | 'recovered'

/**
 * @param props - framework-bound connection state, reconnect command and localized copy.
 * @returns the banner while a restart is running or just finished, otherwise null.
 */
export function RestartBanner({ useConnectionState, reconnect, t }:
  PropsRuntime<'shell.overlay'> & PropsLocale<'settings'> & InjectFace<RestartBannerInjected>) {
  const state = useConnectionState(value => value)
  const restarting = state === 'restarting'
  const [slow, setSlow] = useState(false)
  const [recovered, setRecovered] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const wasRestarting = useRef(false)

  useEffect(() => {
    if (!restarting) {
      setSlow(false)
      return
    }
    const timer = window.setTimeout(() => { setSlow(true) }, RESTART_SLOW_AFTER_MS)
    return () => { window.clearTimeout(timer) }
  }, [restarting])

  useEffect(() => {
    if (restarting) {
      wasRestarting.current = true
      setRecovered(false)
      setLeaving(false)
      return
    }
    // A restart that ends in anything but a re-established connection keeps its mark:
    // the next restarting state continues the same update.
    if (state !== 'connected' || !wasRestarting.current) return
    wasRestarting.current = false
    setRecovered(true)
  }, [state, restarting])

  useEffect(() => {
    if (!recovered) return
    const leave = window.setTimeout(() => { setLeaving(true) }, RESTART_RECOVERED_MS)
    const done = window.setTimeout(() => {
      setRecovered(false)
      setLeaving(false)
    }, RESTART_RECOVERED_MS + RESTART_LEAVE_MS)
    return () => {
      window.clearTimeout(leave)
      window.clearTimeout(done)
    }
  }, [recovered])

  let phase: Phase | undefined
  if (restarting) phase = slow ? 'slow' : 'restarting'
  else if (recovered) phase = 'recovered'
  else phase = undefined
  if (phase === undefined) return null
  let title: string
  if (phase === 'recovered') title = t('restart.recovered')
  else if (phase === 'slow') title = t('restart.slowTitle')
  else title = t('restart.title')
  let icon: ReactNode
  if (phase === 'recovered') icon = <IconCheckOutlineRegular size={18} />
  else if (phase === 'slow') icon = <IconWarningOutlineRegular size={18} />
  else icon = <IconLoadingOutlineRegular className={css.spinner} size={18} />
  return (
    <div className={css.banner} data-phase={phase} data-leaving={leaving || undefined} role="status" aria-live="polite">
      <span className={css.icon} aria-hidden="true">
        {icon}
      </span>
      <span className={css.text}>
        <span className={css.title}>{title}</span>
        {phase !== 'recovered' && (
          <span className={css.detail}>{phase === 'slow' ? t('restart.slowDetail') : t('restart.detail')}</span>
        )}
      </span>
      {phase === 'slow' && (
        <button type="button" className={css.action} onClick={reconnect}>{t('restart.retry')}</button>
      )}
      {phase === 'restarting' && <span className={css.stream} aria-hidden="true" />}
    </div>
  )
}
