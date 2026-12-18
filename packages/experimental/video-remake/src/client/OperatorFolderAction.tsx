/** Request a one-use Windows folder action and wait for the installed opener's receipt. */
import { useEffect, useRef, useState } from 'react'
import { IconChevronRightOutlineRegular, IconFolderOpenOutlineRegular, PathLabel } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from './operator-locales.ts'
import css from './operator-card.module.css'

type FolderStatus = 'openingFolder' | 'openedFolder' | 'folderOpenFailed' | 'folderOpenUnconfirmed'

/** Read abort state without leaving it narrowed across a later await. */
function readAborted(signal: AbortSignal): boolean {
  return signal.aborted
}

function waitForNextPoll(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve(); return }
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, 1000)
    signal.addEventListener('abort', finish, { once: true })
  })
}

/** Open an authorized job directory in Windows Explorer.
 * @param props - Gateway job, displayed path and revision, directory role, availability, and localized labels.
 * @returns a full-width folder action with confirmation or retry feedback.
 */
export function OperatorFolderAction({ endpoint, revision, kind, label, path, disabled, t }: PropsLocale<'videoRemakeOperator'> & {
  endpoint: string
  revision: number | undefined
  kind: 'materials' | 'delivery'
  label: string
  path: string
  disabled?: boolean
}) {
  const [status, setStatus] = useState<FolderStatus>()
  const active = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => { active.current?.abort() }, [])

  const open = async (): Promise<void> => {
    if (active.current !== undefined) return
    const request = new AbortController()
    active.current = request
    setStatus('openingFolder')
    const route = endpoint + '/directory-open'
    let launched = false
    try {
      const response = await fetch(route, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind, revision }), signal: AbortSignal.any([request.signal, AbortSignal.timeout(4000)]),
      })
      if (!response.ok) { setStatus('folderOpenFailed'); return }
      const body: unknown = await response.json()
      if (typeof body !== 'object' || body === null || !('ticket' in body)
        || typeof body.ticket !== 'string' || !/^[a-f0-9]{64}$/u.test(body.ticket)) {
        setStatus('folderOpenFailed')
        return
      }
      request.signal.throwIfAborted()
      window.location.assign('baoluo-remake-folder://open/' + body.ticket)
      launched = true

      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)])
      while (!signal.aborted) {
        await waitForNextPoll(signal)
        if (readAborted(signal)) break
        const receipt = await fetch(`${route}?${String(new URLSearchParams({ ticket: body.ticket }))}`, { signal })
        if (!receipt.ok) break
        const state: unknown = await receipt.json()
        if (typeof state !== 'object' || state === null || !('status' in state)) break
        if (state.status === 'opened' || state.status === 'failed') {
          setStatus(state.status === 'opened' ? 'openedFolder' : 'folderOpenFailed')
          return
        }
        if (state.status !== 'pending') break
      }
      if (!request.signal.aborted) setStatus('folderOpenUnconfirmed')
    } catch {
      if (!request.signal.aborted) setStatus(launched ? 'folderOpenUnconfirmed' : 'folderOpenFailed')
    } finally {
      active.current = undefined
    }
  }

  return <div className={css.folder}>
    <button type="button" className={css.pathRow} aria-label={t('openFolderLabel', { label })}
      disabled={disabled === true || status === 'openingFolder'} onClick={() => { void open() }}>
      <IconFolderOpenOutlineRegular size={16} aria-hidden />
      <span className={css.pathKind}>{label}</span>
      <PathLabel path={path} className={css.pathText} />
      <span className={css.pathAction}>
        {t(status === 'folderOpenFailed' || status === 'folderOpenUnconfirmed' ? 'retryFolder' : 'openFile')}
        <IconChevronRightOutlineRegular size={14} aria-hidden />
      </span>
    </button>
    {status !== undefined && <span role="status" className={css.meta}>{t(status)}</span>}
  </div>
}
