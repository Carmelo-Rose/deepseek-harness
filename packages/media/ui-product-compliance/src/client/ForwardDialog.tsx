/** Forward one saved report through WeCom or a login-required workbench share. */
import { useEffect, useState } from 'react'
import { Button, Checkbox, IconCloseOutlineRegular, IconSearchOutlineRegular, Input, Modal, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceForwardOptions, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import { ComplianceForwardError, type ComplianceApi } from './api.ts'
import css from './compliance.module.css'

type Copy = PropsLocale<'productCompliance'>
type Channel = 'wecom' | 'share'
interface Notice { readonly text: string; readonly error: boolean }

/**
 * Choose recipients on one channel and send only that channel's selection.
 * The dialog opens with nobody selected. Each channel keeps its own checks.
 * A second click sends again only after the existing API asks for confirmation.
 * @param props - report name from saved products, and the existing forward API.
 * @returns the forward dialog.
 */
export function ForwardDialog({ sessionId, reportId, reportName, api, onClose, t }: Copy & {
  readonly sessionId: SessionId
  readonly reportId: ComplianceReportId
  /** Product names already stored on the report, or the report title when none are named. */
  readonly reportName: string
  readonly api: ComplianceApi
  readonly onClose: () => void
}) {
  const [options, setOptions] = useState<ComplianceForwardOptions | undefined>()
  const [channel, setChannel] = useState<Channel>('wecom')
  const [wecomIds, setWecomIds] = useState<ReadonlySet<string>>(new Set())
  const [shareIds, setShareIds] = useState<ReadonlySet<string>>(new Set())
  const [queries, setQueries] = useState<{ wecom: string; share: string }>({ wecom: '', share: '' })
  const [repeatWecom, setRepeatWecom] = useState<ReadonlySet<string>>(new Set())
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState<Notice | undefined>()
  useEffect(() => {
    const controller = new AbortController()
    void api.forwardOptions(sessionId, { reportId }, controller.signal).then(setOptions, () => {
      if (controller.signal.aborted) return
      setNotice({ text: t('operationFailed'), error: true })
    })
    return () => { controller.abort() }
  }, [api, reportId, sessionId, t])

  const query = queries[channel].trim().toLocaleLowerCase()
  const wecomOpen = options !== undefined && (options.wecomReady || options.wecomDemo === true)
  const wecomListed = wecomOpen ? options.wecom : []
  const shareListed = options?.share ?? []
  const listed = channel === 'wecom' ? wecomListed : shareListed
  const visibleWecom = query === '' ? wecomListed : wecomListed.filter(person => person.label.toLocaleLowerCase().includes(query))
  const visibleShare = query === '' ? shareListed : shareListed.filter(person => person.label.toLocaleLowerCase().includes(query))
  const visibleCount = channel === 'wecom' ? visibleWecom.length : visibleShare.length
  const selectedIds = channel === 'wecom'
    ? wecomListed.filter(person => person.ready && wecomIds.has(person.userId)).map(person => person.userId)
    : shareListed.filter(person => shareIds.has(person.accountId)).map(person => person.accountId)
  const directoryBlock = channel === 'wecom' && options?.wecomBlock !== undefined ? wecomBlockCopy(options.wecomBlock, t) : undefined
  const blocked = options === undefined ? undefined
    : directoryBlock !== undefined ? directoryBlock
      : channel === 'wecom' && !wecomOpen ? t('forward.wecomUnavailable')
        : listed.length === 0 ? t('forward.noRecipients')
          : undefined
  const unmatched = options !== undefined && blocked === undefined && visibleCount === 0
  const sendDisabled = sending || options === undefined || blocked !== undefined || selectedIds.length === 0

  const send = (): void => {
    /* v8 ignore next -- Send stays disabled until options load and a recipient is checked. */
    if (options === undefined || sendDisabled) return
    const sentChannel = channel
    const ids = selectedIds
    setSending(true)
    setNotice(undefined)
    const repeats = new Set(repeatWecom)
    void (async () => {
      let hard: string | undefined
      let repeatMessage: string | undefined
      let simulated = false
      if (sentChannel === 'wecom') {
        for (const userId of ids) {
          try {
            const result = await api.forwardWecom(sessionId, repeats.has(userId)
              ? { reportId, userId, confirmRepeat: true }
              : { reportId, userId })
            if (result.demo === true) simulated = true
            repeats.delete(userId)
          } catch (error: unknown) {
            if (error instanceof ComplianceForwardError && error.reason === 'already-sent') {
              repeats.add(userId)
              repeatMessage ??= error.message
            } else {
              hard ??= error instanceof ComplianceForwardError ? error.message : t('operationFailed')
            }
          }
        }
        setRepeatWecom(repeats)
      } else {
        for (const accountId of ids) {
          try {
            await api.shareReport(sessionId, { reportId, accountId })
          } catch (error: unknown) {
            hard ??= error instanceof ComplianceForwardError ? error.message : t('operationFailed')
          }
        }
      }
      const failure = hard ?? repeatMessage
      setNotice(failure === undefined
        ? { text: t(simulated ? 'forward.demoSent' : sentChannel === 'wecom' ? 'forward.sent' : 'forward.shared'), error: false }
        : { text: failure, error: true })
    })().finally(() => { setSending(false) })
  }

  return <Modal open title={t('forward.title')} closeLabel={t('forward.close')} onClose={onClose} className={css.forwardDialog}>
    <div className={css.forward}>
      <p className={css.forwardReportName} title={reportName}>{reportName}</p>
      {options?.wecomDemo === true && <p className={css.forwardDemo} role="status">{t('forward.demoMode')}</p>}
      <SegmentedControl id="product-compliance-forward" label={t('forward.channel')} value={channel} disabled={sending}
        className={css.forwardChannels} onChange={setChannel} options={[
          { value: 'wecom', label: t('forward.wecom') },
          { value: 'share', label: t('forward.share') },
        ]} />
      <div id={`product-compliance-forward-${channel}-panel`} className={css.forwardPanel} role="tabpanel" aria-labelledby={`product-compliance-forward-${channel}`}>
        {options === undefined && notice === undefined && <p className={css.forwardEmpty} role="status">{t('loading')}</p>}
        {options !== undefined && <div className={css.forwardSearch}>
          <Input className={css.forwardSearchField} icon={<IconSearchOutlineRegular size={16} />} value={queries[channel]}
            placeholder={t('forward.search')} aria-label={t('forward.search')}
            onChange={(event) => {
              const value = event.target.value
              setQueries(current => ({ ...current, [channel]: value }))
            }} />
          {queries[channel] !== '' && <button type="button" className={css.forwardSearchClear} aria-label={t('forward.clearSearch')}
            onClick={() => { setQueries(current => ({ ...current, [channel]: '' })) }}>
            <IconCloseOutlineRegular size={14} />
          </button>}
        </div>}
        {blocked !== undefined && <p className={css.forwardEmpty}>{blocked}</p>}
        {unmatched && <p className={css.forwardEmpty}>{t('forward.noMatches')}</p>}
        {options !== undefined && blocked === undefined && !unmatched && channel === 'wecom' && <ul className={css.forwardPeople}>
          {visibleWecom.map(recipient => <li key={recipient.ready ? recipient.userId : `${recipient.label}:${recipient.userId}`}>
            {recipient.ready ? <Checkbox className={css.forwardChoice} label={recipient.label} disabled={sending}
              checked={wecomIds.has(recipient.userId)}
              onChange={(checked) => { setWecomIds(current => toggleId(current, recipient.userId, checked)) }} />
              : <div className={css.forwardStatic}><span>{recipient.label}</span><span>{t('forward.unconfigured')}</span></div>}
          </li>)}
        </ul>}
        {options !== undefined && blocked === undefined && !unmatched && channel === 'share' && <ul className={css.forwardPeople}>
          {visibleShare.map(recipient => <li key={recipient.accountId}>
            <Checkbox className={css.forwardChoice} label={recipient.label} disabled={sending}
              checked={shareIds.has(recipient.accountId)}
              onChange={(checked) => { setShareIds(current => toggleId(current, recipient.accountId, checked)) }} />
          </li>)}
        </ul>}
      </div>
      {notice !== undefined && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? css.notice : css.hint}>{notice.text}</p>}
      <Button variant="primary" className={css.forwardSend} disabled={sendDisabled} onClick={send}>
        {selectedIds.length === 0 ? t('forward.send') : t('forward.sendCount', { count: selectedIds.length })}
      </Button>
    </div>
  </Modal>
}

/** One localized line for a failed department read. */
function wecomBlockCopy(block: NonNullable<ComplianceForwardOptions['wecomBlock']>, t: Copy['t']): string {
  switch (block) {
    case 'forbidden': return t('forward.wecomForbidden')
    case 'untrusted-ip': return t('forward.wecomUntrustedIp')
    case 'network': return t('forward.wecomNetwork')
    case 'unavailable': return t('forward.wecomDirectory')
    /* v8 ignore next -- the four directory results have arms above */
    default: return assertNever(block)
  }
}

/* v8 ignore start -- the four directory results have arms above */
function assertNever(value: never): never {
  throw new Error(`Unexpected WeCom directory result: ${String(value)}`)
}
/* v8 ignore stop */

/** Copy a selection set with one id added or removed. */
function toggleId(ids: ReadonlySet<string>, id: string, checked: boolean): ReadonlySet<string> {
  const next = new Set(ids)
  if (checked) next.add(id)
  else next.delete(id)
  return next
}
