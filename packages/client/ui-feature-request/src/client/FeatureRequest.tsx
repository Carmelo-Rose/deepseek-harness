/**
 * Sidebar foot entry for a short request. It stays unmounted until the host
 * route reports that a token is configured. Success replaces the form with one
 * sentence and does not show an issue link or number.
 */
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactElement } from 'react'
import clsx from 'clsx'
import { Button, IconEditOutlineMedium, Input, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { FeatureRequestKey } from './locales.ts'
import css from './FeatureRequest.module.css'

/** Composed props: the footer seat and the request dictionary. */
export type FeatureRequestProps = PropsRuntime<'sidebar.footer.action'> & PropsLocale<'featureRequest'>

const ROUTE = 'api/feature-request'
const WHOAMI = '__gw/whoami'
const TITLE_LIMIT = 120
const DESCRIPTION_LIMIT = 8000
const SCREENSHOT_LIMIT = 2_000_000
const ACCEPTED = new Set(['image/png', 'image/jpeg', 'image/webp'])

type Copy = FeatureRequestProps['t']

/**
 * Render the request entry, or nothing when the route is not configured.
 * @param props - column state and the locale function.
 * @returns the foot control, or null while hidden.
 */
export function FeatureRequestEntry({ wide, t }: FeatureRequestProps): ReactElement | null {
  const [available, setAvailable] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    fetch(ROUTE, { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        if (!live || !response.ok) return
        const body: unknown = await response.json()
        if (!live || !isRecord(body) || body.available !== true) return
        setAvailable(true)
      })
      .catch((statusError: unknown) => {
        // A missing route or a transport failure hides the entry.
        /* v8 ignore next -- fetch rejects with Error */
        if (!(statusError instanceof Error)) return
      })
    return () => { live = false }
  }, [])
  if (!available) return null
  const trigger = (
    <button
      type="button"
      className={clsx(css.trigger, !wide && css.rail)}
      aria-label={wide ? undefined : t('entry')}
      onClick={() => { setOpen(true) }}
    >
      <IconEditOutlineMedium size={wide ? 16 : 18} />
      {wide && <span className={css.label}>{t('entry')}</span>}
    </button>
  )
  return (
    <>
      {wide ? trigger : <Tooltip label={t('entry')} side="right">{trigger}</Tooltip>}
      <RequestDialog open={open} t={t} onClose={() => { setOpen(false) }} />
    </>
  )
}

function RequestDialog({ open, t, onClose }: { open: boolean; t: Copy; onClose: () => void }): ReactElement {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [file, setFile] = useState<File | undefined>()
  const [notice, setNotice] = useState<string | undefined>()
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)
  const pendingRef = useRef(false)
  const openRef = useRef(open)
  const fileInput = useRef<HTMLInputElement>(null)
  openRef.current = open
  useEffect(() => {
    if (open) return
    setTitle('')
    setDescription('')
    setFile(undefined)
    setNotice(undefined)
    setDone(false)
    setPending(false)
    pendingRef.current = false
  }, [open])

  async function send(): Promise<void> {
    if (pendingRef.current) return
    const trimmedTitle = title.trim()
    const trimmedDescription = description.trim()
    if (trimmedTitle === '' || trimmedDescription === '') {
      setNotice(t('invalid'))
      return
    }
    if (trimmedTitle.length > TITLE_LIMIT || trimmedDescription.length > DESCRIPTION_LIMIT) {
      setNotice(t('tooLong'))
      return
    }
    if (file !== undefined && (!ACCEPTED.has(file.type) || file.size > SCREENSHOT_LIMIT)) {
      setNotice(t('screenshotRejected'))
      return
    }
    pendingRef.current = true
    setPending(true)
    setNotice(undefined)
    try {
      const submitter = await readSubmitter()
      const screenshot = file === undefined ? undefined : { mediaType: file.type, data: await fileToBase64(file) }
      const payload: Record<string, unknown> = {
        title: trimmedTitle,
        description: trimmedDescription,
        page: window.location.pathname,
        submitterName: submitter.name,
        submitterDisplayName: submitter.displayName,
      }
      if (screenshot !== undefined) payload.screenshot = screenshot
      const response = await fetch(ROUTE, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body: unknown = await response.json()
      if (!openRef.current) return
      if (isRecord(body) && body.ok === true) {
        setDone(true)
        return
      }
      const code = isRecord(body) && typeof body.code === 'string' ? body.code : undefined
      setNotice(noticeFor(code, t))
    } catch (transportError) {
      // The browser could not finish the request. The thrown message stays off the form.
      /* v8 ignore next -- fetch rejects with Error */
      if (!(transportError instanceof Error)) return
      if (openRef.current) setNotice(t('unreachable'))
    } finally {
      pendingRef.current = false
      if (openRef.current) setPending(false)
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    void send()
  }

  function onFile(event: ChangeEvent<HTMLInputElement>): void {
    setFile(event.target.files?.[0])
    setNotice(undefined)
  }

  function removeFile(): void {
    setFile(undefined)
    const input = fileInput.current
    /* v8 ignore next -- the file input stays mounted while its name is shown */
    if (input === null) return
    input.value = ''
  }

  return (
    <Modal open={open} onClose={onClose} title={t('formTitle')} closeLabel={t('close')}>
      {done
        ? (
          <div className={css.successPane}>
            <p className={css.success}>{t('success')}</p>
            <div className={css.actions}>
              <Button variant="primary" onClick={onClose}>{t('close')}</Button>
            </div>
          </div>
        )
        : (
          <form className={css.form} onSubmit={onSubmit}>
            <label className={css.field} htmlFor="feature-request-title">
              <span className={css.fieldLabel}>{t('title')}</span>
              <Input
                id="feature-request-title"
                value={title}
                placeholder={t('titlePlaceholder')}
                disabled={pending}
                data-modal-autofocus
                onChange={(event) => { setTitle(event.target.value) }}
              />
            </label>
            <label className={css.field} htmlFor="feature-request-description">
              <span className={css.fieldLabel}>{t('description')}</span>
              <textarea
                id="feature-request-description"
                className={css.text}
                value={description}
                placeholder={t('descriptionPlaceholder')}
                disabled={pending}
                onChange={(event) => { setDescription(event.target.value) }}
              />
            </label>
            <label className={css.field} htmlFor="feature-request-screenshot">
              <span className={css.fieldLabel}>{t('screenshot')}</span>
              <input
                ref={fileInput}
                id="feature-request-screenshot"
                className={css.file}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={pending}
                onChange={onFile}
              />
            </label>
            {file !== undefined && (
              <span className={css.fileRow}>
                <span className={css.fileName}>{file.name}</span>
                <button type="button" className={css.remove} onClick={removeFile}>{t('removeScreenshot')}</button>
              </span>
            )}
            {notice !== undefined && <p className={css.notice} role="alert">{notice}</p>}
            <div className={css.actions}>
              <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>{t('cancel')}</Button>
              <Button type="submit" variant="primary" disabled={pending}>{t('submit')}</Button>
            </div>
          </form>
        )}
    </Modal>
  )
}

function noticeFor(code: string | undefined, t: Copy): string {
  if (code === 'invalid') return t('invalid')
  if (code === 'screenshot') return t('screenshotFailed')
  if (code === 'unreachable') return t('unreachable')
  return t('failed')
}

async function readSubmitter(): Promise<{ name: string; displayName: string }> {
  const empty = { name: '', displayName: '' }
  try {
    const response = await fetch(WHOAMI, { credentials: 'same-origin', cache: 'no-store' })
    if (!response.ok) return empty
    const body: unknown = await response.json()
    if (!isRecord(body)) return empty
    return {
      name: typeof body.name === 'string' ? body.name : '',
      displayName: typeof body.displayName === 'string' ? body.displayName : '',
    }
  } catch (whoamiError) {
    // The gateway is optional. A failed lookup still sends the request as 未知.
    /* v8 ignore next -- fetch rejects with Error */
    if (!(whoamiError instanceof Error)) return empty
    return empty
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (typeof result !== 'string') {
        reject(new Error('unreadable screenshot'))
        return
      }
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => {
      const failure = reader.error
      reject(failure instanceof Error ? failure : new Error('unreadable screenshot'))
    }
    reader.readAsDataURL(file)
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
