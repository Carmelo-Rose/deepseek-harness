/** Composer entry and single-file inventory reconciliation dialog. */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Button, IconCompareSplitOutlineRegular, Modal, ModeChip, StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { InventoryWorkbookError, type InventoryRunResult } from './protocol.ts'
import css from './Chip.module.css'

/** Local calculation supplied by the browser plugin. */
export interface InventoryChipInjected {
  /** Process one selected workbook within the dialog's lifetime. */
  run: (file: File, signal: AbortSignal) => Promise<InventoryRunResult>
}

type Copy = PropsLocale<'inventoryReconciliation'>
type DialogProps = Copy & InventoryChipInjected & { onClose: () => void }
type Selection =
  | { kind: 'selected' | 'running'; file: File }
  | { kind: 'failed'; file: File; reason: unknown }
  | { kind: 'ready'; file: File; result: InventoryRunResult; downloadFailed?: boolean }

/**
 * Render the same entry for the pinned chip and the composer's More menu.
 * @param props - localized copy, activation registration, and local calculation.
 * @returns a composer shortcut with its dialog when open.
 */
export function InventoryChip({ registerActivation, t, run }:
  Pick<PropsRuntime<'conversation.input.left'>, 'registerActivation'> & Copy & InjectFace<InventoryChipInjected>) {
  const [open, setOpen] = useState(false)
  const activate = useCallback(() => { setOpen(true) }, [])
  useEffect(() => registerActivation(activate), [activate, registerActivation])

  return <>
    <ModeChip>
      <ModeChip.Segment kind="identity" label={t('title')} onClick={activate}
        icon={<IconCompareSplitOutlineRegular size={14} />}>{t('title')}</ModeChip.Segment>
    </ModeChip>
    {open && <InventoryDialog t={t} run={run} onClose={() => { setOpen(false) }} />}
  </>
}

/** Resolve a workbook failure to actionable copy and its optional cell location. */
function describeFailure(reason: unknown, t: Copy['t']): string {
  if (!(reason instanceof InventoryWorkbookError)) return t('error.unavailable')
  const issue = t(`error.${reason.code}`)
  if (reason.sheet === undefined) return issue
  if (reason.cell === undefined) return t('error.atSheet', { sheet: reason.sheet, issue })
  return t('error.atCell', { sheet: reason.sheet, cell: reason.cell, issue })
}

/** Give the workbook bytes to the browser's download manager. */
function downloadWorkbook(file: File, bytes: ArrayBuffer): void {
  const url = URL.createObjectURL(new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }))
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${file.name.replace(/\.xlsx$/iu, '')}-库存核对.xlsx`
    anchor.click()
  } finally {
    setTimeout(() => { URL.revokeObjectURL(url) }, 0)
  }
}

/** A mounted dialog owns one selection and at most one active request. */
function InventoryDialog({ t, run, onClose }: DialogProps) {
  const input = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  const [selection, setSelection] = useState<Selection>()
  useEffect(() => () => { request.current?.abort() }, [])

  const close = (): void => {
    request.current?.abort()
    onClose()
  }

  const calculate = async (file: File): Promise<void> => {
    if (request.current !== null) return
    const controller = new AbortController()
    request.current = controller
    setSelection({ kind: 'running', file })
    try {
      const result = await run(file, controller.signal)
      if (!controller.signal.aborted) setSelection({ kind: 'ready', file, result })
    } catch (reason) {
      if (!controller.signal.aborted) setSelection({ kind: 'failed', file, reason })
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  const submit = (selected: Selection): void => {
    if (selected.kind !== 'ready') {
      void calculate(selected.file)
      return
    }
    try {
      downloadWorkbook(selected.file, selected.result.bytes)
      if (selected.downloadFailed) setSelection({ ...selected, downloadFailed: false })
    } catch {
      setSelection({ ...selected, downloadFailed: true })
    }
  }

  const ready = selection?.kind === 'ready' ? selection.result.summary : undefined
  return <Modal open title={t('title')} description={t('description')} closeLabel={t('close')} onClose={close}
    className={css.dialog} contentClassName={css.content}
    footer={<Button variant="primary" disabled={selection === undefined || selection.kind === 'running'}
      onClick={selection === undefined ? undefined : () => { submit(selection) }}>
      {t(ready === undefined ? 'calculate' : 'download')}
    </Button>}>
    <div className={css.panel}>
      <input ref={input} type="file" hidden accept=".xlsx" aria-label={t('select')} onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file == null) return
        request.current?.abort()
        request.current = null
        setSelection({ kind: 'selected', file })
      }} />
      <div className={css.fileRow}>
        <Button variant="outline" data-modal-autofocus onClick={() => { input.current?.click() }}>
          {t(selection === undefined ? 'select' : 'replace')}
        </Button>
        {selection !== undefined && <bdi className={css.filename}>{selection.file.name}</bdi>}
      </div>
      <div className={css.status} role="status">
        {selection?.kind === 'running' && <div className={css.statusLine}>
          <StateDot state="ongoing" /> {t('running')}
        </div>}
        {ready !== undefined && <>
          <p>{t('summary.debts', { count: ready.debtCount, quantity: ready.debtQuantity })}</p>
          <p className={css.statusLine}>
            {ready.shortageQuantity > 0 && <StateDot state="warning" />}
            {t('summary.shortage', { quantity: ready.shortageQuantity })}
          </p>
        </>}
      </div>
      {selection?.kind === 'failed' &&
        <p className={css.error} role="alert">{describeFailure(selection.reason, t)}</p>}
      {selection?.kind === 'ready' && selection.downloadFailed &&
        <p className={css.error} role="alert">{t('error.download')}</p>}
    </div>
  </Modal>
}
