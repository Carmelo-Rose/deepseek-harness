/**
 * Success notice after a prompt is stored as an inspiration template.
 * Rendered from `shell.overlay`, so closing the naming dialog does not take
 * the notice with it.
 */

import type { ReactNode } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { Image2TemplateSaveNotice } from './template-save-notice.ts'

/**
 * What `shell.overlay` injects into the save-success toast.
 * Locate state stays on the dock; this entry only shows the notice and View.
 */
export interface Image2TemplateSaveToastInject {
  readonly hooks: {
    readonly savedNotice: ObservableSnapshot<Image2TemplateSaveNotice | null>
  }
  /** Remove the success notice. */
  dismiss: () => void
  /**
   * Ask the dock to bring this template's card into view.
   * @param id - the template the reader asked to see.
   */
  requestReveal: (id: string) => void
}

/** Props of the `shell.overlay` entry: the notice, View, and localized copy. */
export type Image2TemplateSaveToastProps = PropsRuntime<'shell.overlay'>
  & PropsLocale<'image2'>
  & InjectFace<Image2TemplateSaveToastInject>

/**
 * The current save-success notice, or nothing while none is showing.
 * View locates the new card and dismisses the notice.
 * A press anywhere on the notice does the same locate: the word is only two
 * glyphs, and a press that misses them would otherwise hit the page.
 * @param props - the notice hook, View, dismissal, and the locale seat.
 * @returns the banner, or null.
 */
export function Image2TemplateSaveToast({
  useSavedNotice, dismiss, requestReveal, t,
}: Image2TemplateSaveToastProps): ReactNode {
  const notice = useSavedNotice(current => current)
  if (notice === null) return null
  return (
    <Toast
      key={notice.seq}
      text={t('template.save.saved', { title: notice.title })}
      tone="success"
      live="status"
      bannerActivates
      actions={[{
        label: t('template.save.view'),
        onClick: () => {
          requestReveal(notice.id)
          dismiss()
        },
      }]}
      onDone={dismiss}
    />
  )
}
