/** The composer entry opens intake while retaining unsent selections locally. */
import { useState } from 'react'
import { IconWarningOutlineRegular, ModeChip, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import type { ComplianceApi } from './api.ts'
import { IntakePanel } from './IntakePanel.tsx'

/** Plain, Session-bound actions injected into the composer entry. */
export interface ComplianceChipInjected {
  readonly api: ComplianceApi
  readonly openReport: (reportId: ComplianceReportId) => void
  readonly setFocus: (id: string | null) => void
  readonly hooks: { readonly toolFocus: ObservableSnapshot<string | null> }
}

/** Framework-owned composer seats plus the compliance actions. */
export type ComplianceChipProps = PropsRuntime<'conversation.input.left'> & PropsLocale<'productCompliance'> & InjectFace<ComplianceChipInjected>

/**
 * Open inspection intake and keep the tool selected when its draft is filled.
 * @param props - composer scope, focus source, and inspection callbacks.
 * @returns the standard mode chip, intake modal, and its longer-lived notice host.
 */
export function ComplianceChip({ sessionId, api, inputActions, openReport, setFocus, useToolFocus, t }: ComplianceChipProps) {
  const focusedId = useToolFocus(value => value)
  const active = focusedId === 'product-compliance'
  // Another composer tool holds the row and renders alone; keep the panel mounted so unsent selections survive.
  const hidden = focusedId !== null && !active
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState<{ seq: number; text: string } | null>(null)
  const close = (): void => { setOpen(false) }
  return <>
    {!hidden && <ModeChip focused={active}>
      <ModeChip.Segment kind="identity" label={t('title')} icon={<IconWarningOutlineRegular size={16} />}
        tag={t('chip.beta')} onClick={() => { setOpen(true); setFocus('product-compliance') }}>{t('title')}</ModeChip.Segment>
      {active && <ModeChip.Exit label={t('close')} onClick={() => { close(); setFocus(null) }} />}
    </ModeChip>}
    <IntakePanel sessionId={sessionId} open={open} api={api} inputActions={inputActions} onClose={close} openReport={openReport} t={t}
      notify={(text) => { setNotice(current => ({ seq: (current?.seq ?? 0) + 1, text })) }} />
    {notice !== null && <Toast key={notice.seq} text={notice.text} onDone={() => { setNotice(null) }} />}
  </>
}
