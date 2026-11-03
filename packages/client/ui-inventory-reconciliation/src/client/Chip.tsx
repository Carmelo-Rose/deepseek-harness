/** Composer entry and dedicated native picker for a local workbook. */
import { useCallback, useEffect, useRef, type Ref } from 'react'
import { IconCompareSplitOutlineRegular, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'

/** Submit one workbook directly to the local inventory activity. */
export interface InventoryPickerInjected {
  /** Start calculating the selected workbook. */
  start: (file: File) => void
}

type Copy = PropsLocale<'inventoryReconciliation'>

/**
 * Open a workbook through the pinned chip or the composer's More menu.
 * @param props - Localized copy, activation registration, and workbook intake.
 * @returns The inventory shortcut and its own file input.
 */
export function InventoryChip({ registerActivation, t, start }:
  Pick<PropsRuntime<'conversation.input.left'>, 'registerActivation'> & Copy & InjectFace<InventoryPickerInjected>) {
  const input = useRef<HTMLInputElement>(null)
  const activate = useCallback(() => { input.current?.click() }, [])
  useEffect(() => registerActivation(activate), [activate, registerActivation])

  return <>
    <ModeChip>
      <ModeChip.Segment kind="identity" label={t('title')} onClick={activate}
        icon={<IconCompareSplitOutlineRegular size={14} />}>{t('title')}</ModeChip.Segment>
    </ModeChip>
    <WorkbookPicker input={input} label={t('select')} start={start} />
  </>
}

/**
 * Accept one workbook and reset the input so the same path can be chosen again.
 * @param props - Native input ref, accessible label, and selection callback.
 * @returns A hidden file input owned by the inventory workflow.
 */
export function WorkbookPicker({ input, label, start }: InventoryPickerInjected & {
  input: Ref<HTMLInputElement>
  label: string
}) {
  return <input ref={input} type="file" hidden accept=".xlsx" aria-label={label} onChange={(event) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file !== undefined) start(file)
  }} />
}
