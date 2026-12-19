/** Forward one saved report through WeCom or a login-required workbench share. */
import { useCallback, useEffect, useState } from 'react'
import type { ChangeEvent } from 'react'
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

function sentNoticeText(
  t: Copy['t'], simulated: boolean, sentChannel: Channel,
): string {
  if (simulated) return t('forward.demoSent')
  return sentChannel === 'wecom' ? t('forward.sent') : t('forward.shared')
}

/** One WeCom recipient row with a handler bound to its account id. */
function WecomRecipientRow({ recipient, checked, disabled, onToggle, t }: {
  readonly recipient: ComplianceForwardOptions['wecom'][number]
  readonly checked: boolean
  readonly disabled: boolean
  readonly onToggle: (userId: string, checked: boolean) => void
  readonly t: Copy['t']
}) {
  const toggle = useCallback((next: boolean) => {
    onToggle(recipient.userId, next)
  }, [onToggle, recipient.userId])
  if (!recipient.ready) {
    return <li>
      <div className={css.forwardStatic}><span>{recipient.label}</span><span>{t('forward.unconfigured')}</span></div>
    </li>
  }
  return <li>
    <Checkbox className={css.forwardChoice} label={recipient.label} disabled={disabled}
      checked={checked} onChange={toggle} />
  </li>
}

/** One share recipient row with a handler bound to its account id. */
function ShareRecipientRow({ recipient, checked, disabled, onToggle }: {
  readonly recipient: SharePerson
  readonly checked: boolean
  readonly disabled: boolean
  readonly onToggle: (accountId: string, checked: boolean) => void
}) {
  const toggle = useCallback((next: boolean) => {
    onToggle(recipient.accountId, next)
  }, [onToggle, recipient.accountId])
  return <li>
    <Checkbox className={css.forwardChoice} label={recipient.label} disabled={disabled}
      checked={checked} onChange={toggle} />
  </li>
}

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
  let shareListed: readonly SharePerson[]
  if (!gatewayShare) shareListed = options?.share ?? []
  else shareListed = directory.status === 'ready' ? directory.people : []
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
  let blocked: string | undefined
  if (options === undefined) blocked = undefined
  else if (directoryBlock !== undefined) blocked = directoryBlock
  else if (channel === 'wecom' && !wecomOpen) blocked = t('forward.wecomUnavailable')
  else if (shareDirectoryFailed) blocked = t('forward.directoryFailed')
  else if (shareDirectoryLoading) blocked = undefined
  else if (listed.length === 0) blocked = t('forward.noRecipients')
  else blocked = undefined
  const unmatched = options !== undefined && blocked === undefined && !shareDirectoryLoading && visibleCount === 0
  const sendDisabled = sending || options === undefined || blocked !== undefined || selectedIds.length === 0
    || (channel === 'share' && gatewayShare && directory.status !== 'ready')

  const send = useCallback((): void => {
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
        ? { text: sentNoticeText(t, simulated, sentChannel), error: false }
        : { text: failure, error: true })
    })().finally(() => { setSending(false) })
  }, [api, channel, options, repeatWecom, reportId, selectedIds, sendDisabled, sessionId, t])
  const changeQuery = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    const value = event.target.value
    setQueries(current => ({ ...current, [channel]: value }))
  }, [channel])
  const toggleWecom = useCallback((userId: string, checked: boolean): void => {
    setWecomIds(current => toggleId(current, userId, checked))
  }, [])
  const toggleShare = useCallback((accountId: string, checked: boolean): void => {
    setShareIds(current => toggleId(current, accountId, checked))
  }, [])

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
            onChange={changeQuery} />
          {queries[channel] !== '' && <button type="button" className={css.forwardSearchClear} aria-label={t('forward.clearSearch')}
            onClick={() => { setQueries(current => ({ ...current, [channel]: '' })) }}>
            <IconCloseOutlineRegular size={14} />
          </button>}
        </div>}
        {blocked !== undefined && <p className={css.forwardEmpty}>{blocked}</p>}
        {unmatched && <p className={css.forwardEmpty}>{t('forward.noMatches')}</p>}
        {options !== undefined && blocked === undefined && !unmatched && channel === 'wecom' && <ul className={css.forwardPeople}>
          {visibleWecom.map(recipient => <WecomRecipientRow
            key={recipient.ready ? recipient.userId : `${recipient.label}:${recipient.userId}`}
            recipient={recipient}
            checked={wecomIds.has(recipient.userId)}
            disabled={sending}
            onToggle={toggleWecom}
            t={t}
          />)}
        </ul>}
        {options !== undefined && blocked === undefined && !unmatched && channel === 'share' && <ul className={css.forwardPeople}>
          {visibleShare.map(recipient => <ShareRecipientRow
            key={recipient.accountId}
            recipient={recipient}
            checked={shareIds.has(recipient.accountId)}
            disabled={sending}
            onToggle={toggleShare}
          />)}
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
  throw /* plain-error: assertNever throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`Unexpected WeCom directory result: ${String(value)}`)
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
    throw /* plain-error: loadDirectory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('directory unavailable')
  }
  const body: unknown = await response.json()
  const people = directoryPeople(body, self)
  if (people === undefined) throw /* plain-error: loadDirectory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('directory unavailable')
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
