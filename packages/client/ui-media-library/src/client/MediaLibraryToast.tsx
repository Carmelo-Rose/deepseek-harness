/**
 * App-wide toast overlay for media library feedback (upload, dedup, rename,
 * subject pin, save, remove, and error notices).
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/MediaLibraryToast
 */

import React, { type ReactNode } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import css from './MediaLibrary.module.css'

/** One transient feedback notice emitted by media-library actions. */
export interface MediaLibraryNotice {
  readonly seq: number
  readonly text: string
  readonly tone: 'success' | 'info' | 'error'
}

/** What `shell.overlay` injects into {@link MediaLibraryOverlayToast}. */
export interface MediaLibraryOverlayToastInject {
  readonly hooks: {
    readonly notice: ObservableSnapshot<MediaLibraryNotice | null>
  }
  /** Dismiss the active toast notice. */
  dismiss: () => void
}

/** Props injected into the `shell.overlay` toast slot. */
export type MediaLibraryOverlayToastProps = PropsRuntime<'shell.overlay'>
  & InjectFace<MediaLibraryOverlayToastInject>

/**
 * Render the active media-library notice through the shared `Toast` primitive
 * in `shell.overlay`, surviving modal/panel dismissal.
 * @param props - observable notice state and dismiss callback.
 * @returns the toast portal element, or null when idle.
 */
export function MediaLibraryOverlayToast({
  useNotice, dismiss,
}: MediaLibraryOverlayToastProps): ReactNode {
  const notice = useNotice(current => current)
  if (notice === null) return null

  if (notice.tone === 'error') {
    return (
      <Toast
        key={notice.seq}
        text={notice.text}
        icon={<IconWarningOutlineRegular size={16} />}
        live="alert"
        holdMs={4500}
        onDone={dismiss}
      />
    )
  }

  return (
    <Toast
      key={notice.seq}
      text={notice.text}
      {...notice.tone === 'success' ? { tone: 'success' as const } : {}}
      live="status"
      onDone={dismiss}
    />
  )
}

/** Pure props for `MediaLibraryToast`. */
export interface MediaLibraryToastProps {
  readonly message: string | null
}

/** Transient inline status banner retained for pure component usage/tests. */
export function MediaLibraryToast(props: MediaLibraryToastProps): React.ReactElement | null {
  if (props.message === null) return null
  return (
    <div className={css.toast} role="status" aria-live="polite">
      {props.message}
    </div>
  )
}
