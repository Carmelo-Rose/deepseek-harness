/** Workbook picker for a result card, and the hidden inventory slot occupant. */
import type { Ref } from 'react'
import type { ComposerSubmitInterceptor, ComposerToolChipInjected, TokenSpan } from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Stage workbooks in the current session's composer. */
export interface InventoryPickerInjected {
  /** Insert one reference per workbook at the live editor selection. */
  stage: (files: readonly File[], selection: () => TokenSpan) => void
}

export interface InventoryChipInjected extends InventoryPickerInjected, ComposerToolChipInjected {
  /** Register the session's inventory submission handler. */
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  /** Submit staged workbooks through the browser worker. */
  submit: ComposerSubmitInterceptor
  /** Remove staged workbooks and leave inventory mode. */
  clear: () => void
}

/**
 * Occupant for the focused-only inventory slot.
 * Dropping or picking `.xlsx` files enters the mode. This entry stays mounted
 * only while that focus is active and draws nothing of its own. The workbook
 * names in the draft are the visible affordance; deleting them leaves the mode.
 * @returns nothing.
 */
export function InventoryChip(): null {
  return null
}

/**
 * Accept one or more workbooks and reset the input so the same paths can be chosen again.
 * @param props - Native input ref, accessible label, and selection callback.
 * @returns A hidden file input owned by the inventory workflow.
 */
export function WorkbookPicker({ input, label, onSelect }: {
  input: Ref<HTMLInputElement>
  label: string
  onSelect: (files: readonly File[]) => void
}) {
  return <input ref={input} type="file" hidden multiple accept=".xlsx" aria-label={label} onChange={(event) => {
    const selected = event.currentTarget.files
    const files = selected === null ? [] : [...selected]
    event.currentTarget.value = ''
    if (files.length > 0) onSelect(files)
  }} />
}
