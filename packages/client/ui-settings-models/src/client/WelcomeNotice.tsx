/** Product-wide, versioned preview notice. */

import { useCallback, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { WelcomeNoticeState, WelcomeNoticeStore } from './welcome-store.ts'
import type { en } from './locales.ts'
import { OnboardingModal } from './OnboardingModal.tsx'
import css from './WelcomeNotice.module.css'

/** Registration-side dependencies of {@link WelcomeNotice}. */
export interface WelcomeNoticeInjected {
  hooks: {
    /** Durable acknowledgement state. */
    welcome: SnapshotStore<WelcomeNoticeState>
  }
  /** Welcome acknowledgement controller. */
  controller: WelcomeNoticeStore
  /** Onboarding copy. */
  t: (key: keyof typeof en) => string
}

/** Coordinator owner props plus this step's injected face. */
export type WelcomeNoticeProps =
  PropsRuntime<'settings.onboarding'> & InjectFace<WelcomeNoticeInjected>

/**
 * Render the current notice until its exact copy version is acknowledged.
 * @param props - settings-shell owner state and welcome dependencies.
 * @returns the welcome modal or null while the step decides not to show.
 */
export function WelcomeNotice(props: WelcomeNoticeProps): ReactNode {
  const { complete, controller, useWelcome, t } = props
  const state = useWelcome(snapshot => snapshot)
  // complete() hands the onboarding coordinator to the next ordered step and
  // must run at most once per mount: a successful acknowledge and the
  // acknowledgement effect below can both reach it.
  const finished = useRef(false)
  const finish = useCallback((): void => {
    if (finished.current) return
    finished.current = true
    complete()
  }, [complete])

  // One idempotent load from idle; later scope pushes arrive through the
  // controller's own subscription.
  useEffect(() => {
    if (state.status === 'idle') void controller.load()
  }, [controller, state.status])

  // Rendering null cannot advance the coordinator: an already acknowledged
  // copy version still owes one complete() so the next step can take
  // ownership (returning users pass straight through).
  useEffect(() => {
    if (state.acknowledged) finish()
  }, [finish, state.acknowledged])

  // Continue advances only when the acknowledgement actually persisted; a
  // refused write keeps the modal open on the error alert.
  const acknowledge = useCallback((): void => {
    void controller.acknowledge().then((ok) => { if (ok) finish() })
  }, [controller, finish])

  // Nothing to show while the scope answer is pending or this copy version is
  // already acknowledged; ready, saving, and error all render the modal.
  if (state.status === 'idle' || state.status === 'loading' || state.acknowledged) return null
  const paragraphs = t('welcomeBody').split('\n\n')

  return (
    <OnboardingModal title={t('welcomeTitle')} focusTitle>
      <div className={css.copy}>
        {paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
      </div>
      {state.error === null ? null : <p className={css.error} role="alert">{t('welcomeError')}</p>}
      <div className={css.actions}>
        <Button
          variant="primary"
          className={css.primary}
          disabled={state.status === 'saving'}
          onClick={acknowledge}
        >
          {t('welcomeContinue')}
        </Button>
      </div>
    </OnboardingModal>
  )
}
