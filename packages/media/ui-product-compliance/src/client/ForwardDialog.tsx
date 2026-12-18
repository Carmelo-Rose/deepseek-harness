/** Forward one saved report through WeCom or a login-required workbench share. */
import { useEffect, useState } from 'react'
import { Button, Checkbox, IconCloseOutlineRegular, IconSearchOutlineRegular, Input, Modal, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceForwardOptions, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import { ComplianceForwardError, type ComplianceApi } from './api.ts'
import { forwardFailureText, gatewayPersonText } from './forward-text.ts'
import css from './compliance.module.css'

type Copy = PropsLocale<'productCompliance'>
type Channel = 'wecom' | 'share'
interface Notice { readonly text: string; readonly error: boolean }
interface SharePerson { readonly accountId: string; readonly label: string }
type DirectoryState =
  | { readonly status: 'idle' | 'loading' | 'failed' }
  | { readonly status: 'ready'; readonly people: readonly SharePerson[] }

/** Document-relative directory, same as `__gw/whoami`. The gateway authenticates the cookie. */
const DIRECTORY_ROUTE = '__gw/directory'
const LOGIN_NAME = /^[^\s\p{C}]{1,128}$/u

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
  const [directory, setDirectory] = useState<DirectoryState>({ status: 'idle' })
  const [results, setResults] = useState<readonly { readonly name: string; readonly ok: boolean }[] | undefined>()
  useEffect(() => {
    const controller = new AbortController()
    void api.forwardOptions(sessionId, { reportId }, controller.signal).then(setOptions, () => {
      if (controller.signal.aborted) return
      setNotice({ text: t('operationFailed'), error: true })
    })
    return () => { controller.abort() }
  }, [api, reportId, sessionId, t])
  useEffect(() => {
    if (options?.gateway !== true) return undefined
    if (options.gatewayUser === undefined || options.gatewayUser === '') {
      setDirectory({ status: 'failed' })
      return undefined
    }
    const controller = new AbortController()
    const self = options.gatewayUser
    setDirectory({ status: 'loading' })
    void loadDirectory(self, controller.signal).then((people) => {
      if (!controller.signal.aborted) setDirectory({ status: 'ready', people })
    }, () => {
      if (!controller.signal.aborted) setDirectory({ status: 'failed' })
    })
    return () => { controller.abort() }
  }, [options])

  const query = queries[channel].trim().toLocaleLowerCase()
  const wecomOpen = options !== undefined && (options.wecomReady || options.wecomDemo === true)
  const wecomListed = wecomOpen ? options.wecom : []
  const gatewayShare = options?.gateway === true
  const shareListed: readonly SharePerson[] = gatewayShare
    ? (directory.status === 'ready' ? directory.people : [])
    : (options?.share ?? [])
  const listed = channel === 'wecom' ? wecomListed : shareListed
  const visibleWecom = query === '' ? wecomListed : wecomListed.filter(person => person.label.toLocaleLowerCase().includes(query))
  const visibleShare = shareListed.filter(person => matchesShare(person, query, gatewayShare))
  const visibleCount = channel === 'wecom' ? visibleWecom.length : visibleShare.length
  const selectedIds = channel === 'wecom'
    ? wecomListed.filter(person => person.ready && wecomIds.has(person.userId)).map(person => person.userId)
    : shareListed.filter(person => shareIds.has(person.accountId)).map(person => person.accountId)
  const directoryBlock = channel === 'wecom' && options?.wecomBlock !== undefined ? wecomBlockCopy(options.wecomBlock, t) : undefined
  const shareDirectoryFailed = channel === 'share' && gatewayShare && directory.status === 'failed'
  const shareDirectoryLoading = channel === 'share' && gatewayShare && directory.status === 'loading'
  const blocked = options === undefined ? undefined
    : directoryBlock !== undefined ? directoryBlock
      : channel === 'wecom' && !wecomOpen ? t('forward.wecomUnavailable')
        : shareDirectoryFailed ? t('forward.directoryFailed')
          : shareDirectoryLoading ? undefined
            : listed.length === 0 ? t('forward.noRecipients')
              : undefined
  const unmatched = options !== undefined && blocked === undefined && !shareDirectoryLoading && visibleCount === 0
  const sendDisabled = sending || options === undefined || blocked !== undefined || selectedIds.length === 0
    || (channel === 'share' && gatewayShare && directory.status !== 'ready')

  const send = (): void => {
    /* v8 ignore next -- Send stays disabled until options load and a recipient is checked. */
    if (options === undefined || sendDisabled) return
    const sentChannel = channel
    const ids = selectedIds
    setSending(true)
    setNotice(undefined)
    setResults(undefined)
    const repeats = new Set(repeatWecom)
    void (async () => {
      let hard: string | undefined
      let repeatMessage: string | undefined
      let simulated = false
      let partial = false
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
      } else if (options.gateway === true) {
        try {
          const result = await api.shareReport(sessionId, { reportId, recipients: ids })
          if (result.results === undefined) hard = t('forward.gatewayRejected')
          else {
            partial = result.results.some(item => !item.ok)
            setResults(result.results)
          }
        } catch (error: unknown) {
          hard = error instanceof ComplianceForwardError
            ? forwardFailureText(t, { reason: error.reason })
            : t('operationFailed')
        }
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
      if (failure === undefined && partial) return
      setNotice(failure === undefined
        ? { text: t(simulated ? 'forward.demoSent' : sentChannel === 'wecom' ? 'forward.sent' : 'forward.shared'), error: false }
        : { text: failure, error: true })
    })().finally(() => { setSending(false) })
  }

  return <Modal open title={t('forward.title')} closeLabel={t('forward.close')} onClose={onClose} className={css.forwardDialog}>
    <div className={css.forward}>
      <p className={css.forwardReportName} title={reportName}>{reportName}</p>
      <SegmentedControl id="product-compliance-forward" label={t('forward.channel')} value={channel} disabled={sending}
        className={css.forwardChannels} onChange={setChannel} options={[
          { value: 'wecom', label: t('forward.wecom') },
          { value: 'share', label: t('forward.share') },
        ]} />
      <div id={`product-compliance-forward-${channel}-panel`} className={css.forwardPanel} role="tabpanel" aria-labelledby={`product-compliance-forward-${channel}`}>
        {channel === 'wecom' && options?.wecomDemo === true && <p className={css.forwardDemo} role="status">{t('forward.demoMode')}</p>}
        {options === undefined && notice === undefined && <p className={css.forwardEmpty} role="status">{t('loading')}</p>}
        {shareDirectoryLoading && <p className={css.forwardEmpty} role="status">{t('loading')}</p>}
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
      {results !== undefined && <ul className={css.forwardResults} role={results.some(result => !result.ok) ? 'alert' : 'status'}>
        {results.map(result => <li key={result.name}>{gatewayPersonText(t, result)}</li>)}
      </ul>}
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

/** Keep a share row when the query is empty, or when the visible label matches. Gateway search also matches the login name. */
function matchesShare(person: SharePerson, query: string, gateway: boolean): boolean {
  if (query === '') return true
  if (person.label.toLocaleLowerCase().includes(query)) return true
  return gateway && person.accountId.toLocaleLowerCase().includes(query)
}

/**
 * Read the gateway directory and drop the current login.
 * A failed response or a body that is not the directory fails the whole list.
 * @param self - `DSH_GATEWAY_USER` published by the server.
 * @param signal - cancelled when the dialog closes or the options change.
 * @returns login names and display labels. Extra directory fields are ignored.
 */
async function loadDirectory(self: string, signal: AbortSignal): Promise<readonly SharePerson[]> {
  const response = await fetch(DIRECTORY_ROUTE, { credentials: 'same-origin', cache: 'no-store', signal })
  if (!response.ok || !(response.headers.get('content-type') ?? '').includes('application/json')) {
    throw new Error('directory unavailable')
  }
  const body: unknown = await response.json()
  const people = directoryPeople(body, self)
  if (people === undefined) throw new Error('directory unavailable')
  return people
}

/** Whether a value is an array without widening its elements to `any`. */
function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value)
}

function directoryPeople(body: unknown, self: string): SharePerson[] | undefined {
  if (typeof body !== 'object' || body === null || !('users' in body) || !isUnknownArray(body.users)) return undefined
  const people: SharePerson[] = []
  for (const entry of body.users) {
    if (typeof entry !== 'object' || entry === null || !('name' in entry) || typeof entry.name !== 'string') return undefined
    if (!LOGIN_NAME.test(entry.name)) return undefined
    if ('displayName' in entry && entry.displayName !== undefined && typeof entry.displayName !== 'string') return undefined
    const display = 'displayName' in entry && typeof entry.displayName === 'string' ? entry.displayName.trim() : ''
    if (entry.name === self) continue
    people.push({ accountId: entry.name, label: display === '' ? entry.name : display })
  }
  return people
}

/** Copy a selection set with one id added or removed. */
function toggleId(ids: ReadonlySet<string>, id: string, checked: boolean): ReadonlySet<string> {
  const next = new Set(ids)
  if (checked) next.add(id)
  else next.delete(id)
  return next
}
