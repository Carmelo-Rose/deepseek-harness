/** Explicit, session-scoped selection of a product workbook row. */
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Button, IconLoadingOutlineRegular, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceProductId, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import type { ComplianceApi, ComplianceMasterChoices } from './api.ts'
import css from './compliance.module.css'

/** Required authorization and callbacks for a workbook choice. */
export interface MasterPickerProps extends PropsLocale<'productCompliance'> {
  readonly sessionId: SessionId
  readonly reportId: ComplianceReportId
  readonly productId: ComplianceProductId
  readonly api: ComplianceApi
  readonly onClose: () => void
  readonly onSaved: () => void
}

/**
 * Choose one workbook row using the version that supplied the choices.
 * @param props - owning session, product and report callbacks.
 * @returns a dialog with search, selection and explicit confirmation.
 */
export function MasterPicker({ sessionId, reportId, productId, api, onClose, onSaved, t }: MasterPickerProps) {
  const [choices, setChoices] = useState<ComplianceMasterChoices | undefined>()
  const [query, setQuery] = useState('')
  const [row, setRow] = useState<number | undefined>()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<'load' | 'save' | undefined>()
  const [revision, setRevision] = useState(0)
  const submitting = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setChoices(undefined)
    setError(undefined)
    setRow(undefined)
    void api.masterChoices(sessionId, { reportId, productId }, controller.signal).then((result) => {
      if (!controller.signal.aborted) setChoices(result)
    }, () => { if (!controller.signal.aborted) setError('load') }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => { controller.abort() }
  }, [api, sessionId, reportId, productId, revision])
  const needle = query.trim().toLocaleLowerCase()
  const filtered = choices?.rows.filter(item => `${item.code} ${item.name} ${item.row}`.toLocaleLowerCase().includes(needle)) ?? []
  const reload = useCallback((): void => { setRevision(previous => previous + 1) }, [])
  const save = useCallback(async (): Promise<void> => {
    if (submitting.current || row === undefined || choices === undefined) return
    submitting.current = true
    setSaving(true)
    setError(undefined)
    try {
      await api.selectMaster(sessionId, { reportId, productId, row, version: choices.version })
      onSaved()
    } catch (reason) {
      void reason
      setError('save')
    } finally { submitting.current = false; setSaving(false) }
  }, [api, sessionId, reportId, productId, row, choices, onSaved])
  const confirm = useCallback((): void => { void save() }, [save])
  const handleClose = useCallback((): void => { if (!saving) onClose() }, [saving, onClose])
  const handleSearch = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    setQuery(event.currentTarget.value)
    setRow(undefined)
  }, [])
  const renderBody = () => {
    if (loading) return <div className={css.loading} role="status" aria-label={t('loading')}><IconLoadingOutlineRegular className={css.spinner} /></div>
    if (error === 'load') return <p className={css.notice} role="alert">{t('masterLoadFailed')}</p>
    if (filtered.length === 0) return <p className={css.hint}>{t('masterNoMatches')}</p>
    return <fieldset className={css.organizerGroups} disabled={saving}>
      {filtered.map(item => <label key={item.row} className={css.organizerGroup}>
        <input type="radio" name="workbook-product" checked={row === item.row}
          onChange={() => { setRow(item.row) }} /> {t('masterRow', { code: item.code, name: item.name, row: item.row })}
      </label>)}
    </fieldset>
  }
  return <Modal open title={t('masterChoose')} description={t('masterDescription')} closeLabel={t('close')}
    onClose={handleClose} className={css.organizer} contentClassName={css.modalContent}
    footer={<><Button disabled={saving} onClick={onClose}>{t('close')}</Button>
      <Button variant="primary" disabled={saving || loading || row === undefined || choices === undefined}
        onClick={confirm}>{t('masterConfirm')}</Button></>}>
    <label className={css.field}>{t('masterSearch')}<Input value={query} disabled={loading || saving}
      onChange={handleSearch} /></label>
    {renderBody()}
    {error === 'save' && <p className={css.notice} role="alert">{t('masterSaveFailed')}</p>}
    {error !== undefined && <Button size="sm" disabled={saving} onClick={reload}>{t('masterReload')}</Button>}
  </Modal>
}
