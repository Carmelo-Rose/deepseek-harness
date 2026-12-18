import type { ComponentProps } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'

type SpanClassName = ComponentProps<'span'>['className']

/**
 * Render the in-row confirmation shared by history and saved-template actions.
 * @param props - Localized copy, marker kind, optional group label, and actions.
 * @returns The confirmation text and its confirm/cancel buttons.
 */
export function Image2DeleteConfirmation({
  className,
  textClassName,
  text,
  groupLabel,
  marker,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: {
  className: SpanClassName
  textClassName: SpanClassName
  text: string
  groupLabel?: string
  marker: 'history' | 'template'
  confirmLabel: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const accessibility = groupLabel === undefined
    ? {}
    : { role: 'group' as const, 'aria-label': groupLabel }
  const markerAttribute = marker === 'history'
    ? { 'data-image2-history-delete': 'confirm' }
    : { 'data-image2-template-delete': 'confirm' }
  return (
    <span className={className} {...accessibility}>
      <span className={textClassName}>{text}</span>
      <Button size="sm" variant="outline" {...markerAttribute} onClick={onConfirm}>
        {confirmLabel}
      </Button>
      <Button size="sm" variant="ghost" onClick={onCancel}>
        {cancelLabel}
      </Button>
    </span>
  )
}
