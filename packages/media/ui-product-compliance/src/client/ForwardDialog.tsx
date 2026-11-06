/** Forward one saved report through WeCom or a login-required dsh share. */
import { useEffect, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceForwardOptions, ComplianceReportId, ComplianceSharedListing } from '@deepseek-ai/dsh-product-compliance/types'
import { ComplianceForwardError, type ComplianceApi } from './api.ts'
import css from './compliance.module.css'

type Copy = PropsLocale<'productCompliance'>

/**
 * Choose a configured WeCom UserID or dsh account. Repeat WeCom sends ask before calling again.
 * @param props - report callbacks and the recipient's open action.
 * @returns the forward dialog.
 */
export function ForwardDialog({ sessionId, reportId, api, onClose, onOpenShared, t }: Copy & {
  readonly sessionId: SessionId
  readonly reportId: ComplianceReportId
  readonly api: ComplianceApi
  readonly onClose: () => void
  readonly onOpenShared: (reportId: ComplianceReportId) => void
}) {
  const [options, setOptions] = useState<ComplianceForwardOptions | undefined>()
  const [received, setReceived] = useState<readonly ComplianceSharedListing[] | undefined>()
  const [pending, setPending] = useState<string | undefined>()
  const [notice, setNotice] = useState<string | undefined>()
  const [repeatUserId, setRepeatUserId] = useState<string | undefined>()
  useEffect(() => {
    const controller = new AbortController()
    void api.forwardOptions(sessionId, { reportId }, controller.signal).then(setOptions, () => { setNotice(t('operationFailed')) })
    void api.sharedReports(sessionId, controller.signal).then(setReceived, () => { setReceived([]) })
    return () => { controller.abort() }
  }, [api, reportId, sessionId, t])
  const send = (userId: string, confirmRepeat = false): void => {
    setPending(userId)
    setNotice(undefined)
    void api.forwardWecom(sessionId, { reportId, userId, ...(confirmRepeat ? { confirmRepeat: true } : {}) }).then(() => {
      setRepeatUserId(undefined)
      setNotice(t('forward.sent'))
    }, (error: unknown) => {
      if (error instanceof ComplianceForwardError && error.reason === 'already-sent') setRepeatUserId(userId)
      setNotice(error instanceof ComplianceForwardError ? error.message : t('operationFailed'))
    }).finally(() => { setPending(undefined) })
  }
  const share = (accountId: string): void => {
    setPending(accountId)
    setNotice(undefined)
    void api.shareReport(sessionId, { reportId, accountId }).then(() => {
      setNotice(t('forward.shared'))
    }, (error: unknown) => {
      setNotice(error instanceof ComplianceForwardError ? error.message : t('operationFailed'))
    }).finally(() => { setPending(undefined) })
  }
  return <Modal open title={t('forward.title')} description={t('forward.description')} closeLabel={t('forward.close')} onClose={onClose}>
    <div className={css.forward}>
      {notice !== undefined && <p role="alert" className={css.notice}>{notice}</p>}
      <section>
        <h3>{t('forward.wecom')}</h3>
        <p className={css.hint}>{t('forward.wecomHint')}</p>
        {options !== undefined && !options.wecomReady && <p className={css.notice}>{t('forward.notConfigured')}</p>}
        <ul className={css.forwardList}>
          {options?.wecom.map(recipient => <li key={`${recipient.label}:${recipient.userId}`}>
            <span>{recipient.label}{recipient.userId === '' ? '' : ` · ${recipient.userId}`}</span>
            {recipient.ready ? <Button size="sm" disabled={pending !== undefined || options?.wecomReady !== true}
              onClick={() => { send(recipient.userId) }}>{t('forward.send')}</Button>
              : <span className={css.hint}>{t('forward.missingUserId', { label: recipient.label })}</span>}
          </li>)}
        </ul>
        {repeatUserId !== undefined && <Button size="sm" disabled={pending !== undefined} onClick={() => { send(repeatUserId, true) }}>{t('forward.confirmRepeat')}</Button>}
      </section>
      <section>
        <h3>{t('forward.share')}</h3>
        <p className={css.hint}>{t('forward.shareHint')}</p>
        {options !== undefined && options.share.length === 0 && <p className={css.hint}>{t('forward.noneShare')}</p>}
        <ul className={css.forwardList}>
          {options?.share.map(recipient => <li key={recipient.accountId}>
            <span>{recipient.label} · {recipient.accountId}</span>
            <Button size="sm" disabled={pending !== undefined || recipient.shared} onClick={() => { share(recipient.accountId) }}>
              {recipient.shared ? t('forward.shared') : t('forward.shareAction')}
            </Button>
          </li>)}
        </ul>
      </section>
      <section>
        <h3>{t('forward.received')}</h3>
        {received !== undefined && received.length === 0 && <p className={css.hint}>{t('forward.receivedEmpty')}</p>}
        <ul className={css.forwardList}>
          {received?.map(item => <li key={item.reportId}>
            <span>{t('overview.fix')} {item.fix} · {t('overview.confirm')} {item.confirm} · {t('overview.unchecked')} {item.unchecked}</span>
            <Button size="sm" onClick={() => { onOpenShared(item.reportId) }}>{t('forward.openShared')}</Button>
          </li>)}
        </ul>
      </section>
    </div>
  </Modal>
}
