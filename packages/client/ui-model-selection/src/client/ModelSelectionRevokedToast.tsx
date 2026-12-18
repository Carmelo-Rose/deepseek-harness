/** App-wide notice that a request used the default after the selected model became unavailable. */
import type { ReactNode } from 'react'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'

const NS = 'model'

/** One correction event; the sequence restarts a toast for repeated corrections. */
export interface ModelSelectionRevokedToastNotice {
  /** Stable catalog name, or provider model id when the catalog no longer contains it. */
  readonly model: string
  /** Distinguishes this display from the preceding toast. */
  readonly sequence: number
}

/** The one app-wide Toast source receives Host correction notifications. */
export interface ModelSelectionRevokedToastSource {
  /** Observable notice consumed by the `shell.overlay` entry. */
  readonly hooks: { readonly modelSelectionRevoked: HostObservable<ModelSelectionRevokedToastNotice | null> }
  /** Report the model that the Host selected for this request. */
  readonly report: (model: string) => void
  /** Clear the current notice after its fade. */
  readonly dismiss: () => void
}

/**
 * Create the source shared by the Remote event listener and the shell overlay.
 * @returns the observable notice source.
 */
export function createModelSelectionRevokedToastSource(): ModelSelectionRevokedToastSource {
  const store: SnapshotStore<ModelSelectionRevokedToastNotice | null> = createSnapshotStore<ModelSelectionRevokedToastNotice | null>(null)
  let sequence = 0
  return {
    hooks: { modelSelectionRevoked: store },
    report: (model) => { store.set({ model, sequence: ++sequence }) },
    dismiss: () => { store.set(null) },
  }
}

/** Props of the root overlay entry. */
export type ModelSelectionRevokedToastProps = PropsRuntime<'shell.overlay'>
  & PropsLocale<typeof NS>
  & InjectFace<Pick<ModelSelectionRevokedToastSource, 'hooks' | 'dismiss'>>

/**
 * Render the current model-correction notice outside conversation panels.
 * @param props - notice state, dismissal, and localized copy.
 * @returns the toast while a correction notice is active.
 */
export function ModelSelectionRevokedToast({ useModelSelectionRevoked, dismiss, t }: ModelSelectionRevokedToastProps): ReactNode {
  const notice = useModelSelectionRevoked(value => value)
  if (notice === null) return null
  return <Toast
    key={`model-selection-revoked-${String(notice.sequence)}`}
    text={t('notice.unavailable', { model: notice.model })}
    holdMs={6000}
    icon={<IconWarningOutlineRegular />}
    onDone={dismiss}
  />
}
