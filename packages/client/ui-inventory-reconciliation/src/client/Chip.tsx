/** Composer entry and dedicated native picker for a local workbook. */
import { useCallback, useEffect, useRef, type Ref } from 'react'
import { IconCompareSplitOutlineRegular, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerSubmitInterceptor, ComposerToolChipInjected, TokenSpan } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { INVENTORY_REFERENCE_SOURCE, INVENTORY_TOOL_ID } from './constants.ts'

/** Stage workbooks in the current session's composer. */
export interface InventoryPickerInjected {
  /** Insert one reference per workbook at the live editor selection. */
  stage: (files: readonly File[], selection: () => TokenSpan) => void
}

type Copy = PropsLocale<'inventoryReconciliation'>
export interface InventoryChipInjected extends InventoryPickerInjected, ComposerToolChipInjected {
  /** Register the session's inventory submission handler. */
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  /** Submit staged workbooks through the browser worker. */
  submit: ComposerSubmitInterceptor
  /** Remove staged workbooks and leave inventory mode. */
  clear: () => void
}

/**
 * Open a workbook through the pinned chip or the composer's More menu.
 * @param props - Localized copy, activation registration, and workbook intake.
 * @returns The inventory shortcut and its own file input.
 */
export function InventoryChip({ registerActivation, inputActions, useInput, useToolFocus,
  registerSubmitInterceptor, submit, clear, t, stage }:
  PropsRuntime<'conversation.input.left'> & Copy & InjectFace<InventoryChipInjected>) {
  const input = useRef<HTMLInputElement>(null)
  const focusedId = useToolFocus(value => value)
  const focused = focusedId === INVENTORY_TOOL_ID
  const references = useInput(value => value.occurrences)
  const sending = useInput(value => value.phase === 'sending')
  const activate = useCallback(() => { input.current?.click() }, [])
  useEffect(() => registerActivation(activate), [activate, registerActivation])
  useEffect(() => registerSubmitInterceptor(submit), [registerSubmitInterceptor, submit])
  useEffect(() => {
    const hasWorkbook = references.some(reference => reference.source === INVENTORY_REFERENCE_SOURCE)
    if (focused !== hasWorkbook) clear()
  }, [clear, focused, references, sending])

  if (focusedId !== null && !focused) return null

  return <>
    <ModeChip focused={focused}>
      <ModeChip.Segment kind="identity" label={t('shortcut')} onClick={activate}
        icon={<IconCompareSplitOutlineRegular size={14} />}>{t('shortcut')}</ModeChip.Segment>
      {focused && <ModeChip.Exit label={t('exit')} onClick={clear} />}
    </ModeChip>
    {focused && sending && <span role="status">{t('running')}</span>}
    <WorkbookPicker input={input} label={t('select')} onSelect={(files) => { stage(files, () => inputActions.captureInsertion()) }} />
  </>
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
