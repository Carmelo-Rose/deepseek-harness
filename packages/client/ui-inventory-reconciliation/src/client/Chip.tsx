/** Composer entry, guide, and dedicated native picker for a local workbook. */
import { useCallback, useEffect, type Ref } from 'react'
import { Button, IconCompareSplitOutlineRegular, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerSubmitInterceptor, ComposerToolChipInjected, TokenSpan } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { INVENTORY_REFERENCE_SOURCE, INVENTORY_TOOL_ID } from './constants.ts'
import css from './Chip.module.css'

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
  /** Keep the hidden file input the guide's choose button clicks. */
  bindPicker: (node: HTMLInputElement | null) => void
}

/** Limits the guide prints, taken from the plugin configuration. */
export interface InventoryGuideLimits {
  readonly maxFileBytes: number
  readonly maxRowsPerSheet: number
  readonly maxWorkbooks: number
}

/** Guide actions for the dock above the composer. */
export interface InventoryGuideInjected {
  /** Workbook budgets shown in the guide. */
  limits: InventoryGuideLimits
  /** Open the chip's file dialog. */
  chooseFile: () => void
  /** Download the workbook template. */
  downloadTemplate: () => void
  hooks: {
    /** The entry id holding composer tool focus, or null while none does. */
    toolFocus: ObservableSnapshot<string | null>
  }
}

/**
 * Open a workbook through the pinned chip or the composer's More menu.
 * @param props - Localized copy, activation registration, and workbook intake.
 * @returns The inventory shortcut and its own file input.
 */
export function InventoryChip({ registerActivation, inputActions, useInput, useToolFocus, setFocus,
  registerSubmitInterceptor, submit, clear, bindPicker, t, stage }:
  PropsRuntime<'conversation.input.left'> & Copy & InjectFace<InventoryChipInjected>) {
  const focused = useToolFocus(value => value === INVENTORY_TOOL_ID)
  const references = useInput(value => value.occurrences)
  const sending = useInput(value => value.phase === 'sending')
  const activate = useCallback(() => { setFocus(INVENTORY_TOOL_ID) }, [setFocus])
  useEffect(() => registerActivation(activate), [activate, registerActivation])
  useEffect(() => registerSubmitInterceptor(submit), [registerSubmitInterceptor, submit])
  useEffect(() => {
    const hasWorkbook = references.some(reference => reference.source === INVENTORY_REFERENCE_SOURCE)
    if (!focused && hasWorkbook) clear()
  }, [clear, focused, references])

  return <>
    <ModeChip focused={focused}>
      <ModeChip.Segment kind="identity" label={t('shortcut')} onClick={activate}
        icon={<IconCompareSplitOutlineRegular size={14} />}>{t('shortcut')}</ModeChip.Segment>
      {focused && <ModeChip.Exit label={t('exit')} onClick={clear} />}
    </ModeChip>
    {focused && sending && <span role="status">{t('running')}</span>}
    <WorkbookPicker input={bindPicker} label={t('select')} onSelect={(files) => { stage(files, () => inputActions.captureInsertion()) }} />
  </>
}

/**
 * Explain the workbook and offer the template while inventory mode has no file yet.
 * @param props - localized copy, the live composer, and the guide actions.
 * @returns the guide, or null once a workbook is staged or the mode is closed.
 */
export function InventoryGuide({ useInput, useToolFocus, t, limits, chooseFile, downloadTemplate }:
  PropsRuntime<'conversation.input.dock'> & Copy & InjectFace<InventoryGuideInjected>) {
  const focused = useToolFocus(value => value === INVENTORY_TOOL_ID)
  const references = useInput(value => value.occurrences)
  const sending = useInput(value => value.phase === 'sending')
  const hasWorkbook = references.some(reference => reference.source === INVENTORY_REFERENCE_SOURCE)
  if (!focused || hasWorkbook || sending) return null
  return (
    <section className={css.guide}>
      <h2 className={css.guideTitle}>{t('guide.title')}</h2>
      <p>{t('guide.intro')}</p>
      <p>{t('guide.required')}</p>
      <p>{t('guide.optional')}</p>
      <p>{t('guide.headersLead')}</p>
      <p className={css.headers}>{t('guide.headers')}</p>
      <p>{t('guide.headersSwap')}</p>
      <p>{t('guide.prices')}</p>
      <p>{t('guide.quantities')}</p>
      <p>{t('guide.limits', {
        fileSize: inventoryFileSizeText(limits.maxFileBytes),
        rows: inventoryRowLimitText(limits.maxRowsPerSheet),
        workbooks: limits.maxWorkbooks,
      })}</p>
      <div className={css.actions}>
        <Button variant="outline" size="sm" onClick={downloadTemplate}>{t('guide.download')}</Button>
        <Button variant="outline" size="sm" onClick={chooseFile}>{t('select')}</Button>
      </div>
    </section>
  )
}

/**
 * Format a byte budget as megabytes when it divides evenly.
 * @param bytes - maximum workbook size.
 * @returns the size printed in the guide.
 */
function inventoryFileSizeText(bytes: number): string {
  const megabyte = 1024 * 1024
  if (bytes % megabyte === 0) return `${String(bytes / megabyte)} MB`
  return `${String(bytes)} B`
}

/**
 * Format the per-sheet row budget substituted for `{rows}` in `guide.limits`.
 * An empty `lang` or a `zh*` page uses compact notation when the count is a
 * multiple of 1000, and drops a space before the compact unit. Every other
 * count, and every other page language, uses that locale's grouping.
 * The unit word stays in the dictionary sentence.
 * @param rows - maximum rows per sheet, including the header.
 * @returns the number printed in the guide.
 */
function inventoryRowLimitText(rows: number): string {
  const lang = typeof document === 'undefined' ? '' : document.documentElement.lang
  const chinese = lang === '' || lang.toLowerCase().startsWith('zh')
  const locale = lang === '' ? 'zh-CN' : lang
  if (chinese && rows % 1000 === 0) {
    return new Intl.NumberFormat(locale, {
      notation: 'compact',
      compactDisplay: 'short',
      maximumFractionDigits: 1,
    }).format(rows).replace(/\s+/gu, '')
  }
  return new Intl.NumberFormat(locale).format(rows)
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
