/** Shared Taobao login window: frames and input never become chat attachments. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, IconLoadingOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  ComplianceAccount, ComplianceBrowserAction, ComplianceBrowserFrame, ComplianceControlId,
} from '@deepseek-ai/dsh-product-compliance/types'
import type { ComplianceApi } from './api.ts'
import css from './compliance.module.css'

/**
 * Map a scaled screenshot point to its fixed browser viewport.
 * @param client - pointer coordinates in the local viewport.
 * @param bounds - rendered image rectangle.
 * @param frame - remote image dimensions.
 * @returns a clamped remote point, or absence for an unmeasured image.
 */
export function browserPoint(
  client: { readonly x: number; readonly y: number },
  bounds: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  frame: Pick<ComplianceBrowserFrame, 'width' | 'height'>,
): { x: number; y: number } | undefined {
  if (bounds.width <= 0 || bounds.height <= 0) return undefined
  return {
    x: Math.min(frame.width - 1, Math.max(0, Math.round((client.x - bounds.left) * frame.width / bounds.width))),
    y: Math.min(frame.height - 1, Math.max(0, Math.round((client.y - bounds.top) * frame.height / bounds.height))),
  }
}

/** Login window props. */
export interface BrowserLoginProps extends PropsLocale<'productCompliance'> {
  readonly sessionId: SessionId
  readonly api: ComplianceApi
  /** Called after the window closed, with the account state when the Host could read it. */
  readonly onDone: (account: ComplianceAccount | undefined) => void
}

/**
 * Show the shared browser's Taobao login page so the operator can scan its QR code.
 * @param props - Session, login callbacks, and localized copy.
 * @returns a keyboard-accessible screenshot control.
 */
export function BrowserLogin({ sessionId, api, onDone, t }: BrowserLoginProps) {
  const [frame, setFrame] = useState<{ url: string; width: number; height: number; hostname: string } | null>(null)
  const [error, setError] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const surface = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const lease = useRef<ComplianceControlId | null>(null)
  const lifecycle = useRef<AbortController | null>(null)
  const actions = useRef<ComplianceBrowserAction[]>([])
  const sending = useRef(false)
  const inputSettlement = useRef<Promise<void> | null>(null)
  const released = useRef(false)
  const closing = useRef(false)
  const current = useRef(api)
  current.current = api

  useEffect(() => {
    const abort = new AbortController()
    lifecycle.current = abort
    released.current = false
    let controlId: ComplianceControlId | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let reading = false
    const unavailable = (): boolean => abort.signal.aborted || document.hidden
    const release = (): void => {
      if (controlId === undefined || released.current) return
      void current.current.loginClose(sessionId, controlId).catch(() => {
        // The Host expires abandoned leases; a closed window sends no further input.
      })
    }
    const readFrame = async (): Promise<void> => {
      if (unavailable() || controlId === undefined || reading) return
      reading = true
      try {
        const next = await current.current.loginFrame(sessionId, controlId, abort.signal)
        if (unavailable()) return
        const url = URL.createObjectURL(new Blob([new Uint8Array(next.data)], { type: 'image/jpeg' }))
        setFrame({ url, width: next.width, height: next.height, hostname: next.hostname })
        setError(false)
        timer = setTimeout(() => { void readFrame() }, 1000)
      } catch (reason) {
        // Authentication input and browser exceptions are never echoed to the UI.
        void reason
        if (!unavailable()) setError(true)
      } finally {
        reading = false
      }
    }
    const visibility = (): void => {
      if (timer !== undefined) { clearTimeout(timer); timer = undefined }
      if (!document.hidden) void readFrame()
    }
    document.addEventListener('visibilitychange', visibility)
    void current.current.loginOpen(sessionId).then((next) => {
      controlId = next.controlId
      if (abort.signal.aborted) { release(); return }
      lease.current = controlId
      void readFrame()
    }, () => { if (!unavailable()) setError(true) })
    return () => {
      abort.abort()
      document.removeEventListener('visibilitychange', visibility)
      if (timer !== undefined) clearTimeout(timer)
      actions.current.length = 0
      lease.current = null
      release()
    }
  }, [sessionId])

  useEffect(() => () => { if (frame !== null) URL.revokeObjectURL(frame.url) }, [frame])

  const enqueue = useCallback((action: ComplianceBrowserAction): void => {
    const controlId = lease.current
    const abort = lifecycle.current
    if (controlId === null || abort === null || abort.signal.aborted) return
    const previous = actions.current.at(-1)
    if (action.kind === 'move' && previous?.kind === 'move') actions.current[actions.current.length - 1] = action
    else actions.current.push(action)
    if (sending.current) return
    sending.current = true
    const drain = async (): Promise<void> => {
      try {
        while (!abort.signal.aborted) {
          const next = actions.current.shift()
          if (next === undefined) break
          await current.current.loginInput(sessionId, controlId, next, abort.signal)
        }
      } catch (reason) {
        // Do not retain or expose input values when an interaction fails.
        void reason
        actions.current.length = 0
        if (!abort.signal.aborted) setError(true)
      } finally {
        sending.current = false
      }
    }
    inputSettlement.current = drain()
  }, [sessionId])

  const point = (event: { clientX: number; clientY: number }, viewport: Pick<ComplianceBrowserFrame, 'width' | 'height'>): { x: number; y: number } | undefined => {
    const screenshot = image.current as HTMLImageElement
    return browserPoint({ x: event.clientX, y: event.clientY }, screenshot.getBoundingClientRect(), viewport)
  }

  const enterText = useCallback((): void => {
    const field = input.current
    if (field === null || field.value === '') return
    const text = field.value
    field.value = ''
    enqueue({ kind: 'text', text })
    surface.current?.focus()
  }, [enqueue])

  const finish = useCallback(async (): Promise<void> => {
    if (closing.current) return
    const controlId = lease.current
    if (controlId === null) { onDone(undefined); return }
    closing.current = true
    setFinishing(true)
    lifecycle.current?.abort()
    actions.current.length = 0
    if (input.current !== null) input.current.value = ''
    try {
      await inputSettlement.current
      const account = await current.current.loginClose(sessionId, controlId)
      released.current = true
      lease.current = null
      onDone(account)
    } catch (reason) {
      // The Host expires abandoned leases; the caller re-reads the account state.
      void reason
      released.current = true
      lease.current = null
      onDone(undefined)
    } finally {
      closing.current = false
      setFinishing(false)
    }
  }, [onDone, sessionId])
  const requestFinish = useCallback((): void => { void finish() }, [finish])

  return <Modal open title={t('loginTitle')} closeLabel={t('close')} description={t('loginHint')} onClose={requestFinish}
    className={css.loginModal} contentClassName={css.modalContent}
    footer={<div className={css.actions}><Button disabled={finishing} onClick={requestFinish}>{t('close')}</Button>
      <Button variant="primary" disabled={frame === null || finishing} onClick={requestFinish}>{t('loginContinue')}</Button></div>}>
    <div className={css.loginBody}>
      <p className={css.hint}>{t('screenshotPrivate')}</p>
      {error && <p role="alert" className={css.notice}>{t('loginFailed')}</p>}
      {frame === null ? <div className={css.loading} role="status" aria-label={t('loading')}><IconLoadingOutlineRegular className={css.spinner} /></div>
        : <>
          <small>{t('loginHost', { host: frame.hostname })}</small>
          <div ref={surface} className={css.browserSurface} tabIndex={0} role="application" aria-label={t('loginSurface')}
            onPointerDown={(event) => {
              const next = point(event, frame)
              if (next === undefined) return
              event.preventDefault()
              event.currentTarget.focus()
              event.currentTarget.setPointerCapture(event.pointerId)
              enqueue({ kind: 'down', ...next })
            }}
            onPointerMove={(event) => { const next = point(event, frame); if (next !== undefined && event.buttons !== 0) enqueue({ kind: 'move', ...next }) }}
            onPointerUp={(event) => {
              const next = point(event, frame)
              if (next !== undefined) enqueue({ kind: 'up', ...next })
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
            }}
            onPointerCancel={(event) => { const next = point(event, frame); if (next !== undefined) enqueue({ kind: 'up', ...next }) }}
            onWheel={(event) => { event.preventDefault(); enqueue({ kind: 'wheel', deltaX: event.deltaX, deltaY: event.deltaY }) }}
            onPaste={(event) => { const text = event.clipboardData.getData('text/plain'); if (text !== '') { event.preventDefault(); enqueue({ kind: 'text', text }) } }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' || event.nativeEvent.isComposing || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') return
              event.preventDefault()
              event.stopPropagation()
              if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) enqueue({ kind: 'text', text: event.key })
              else {
                const modifiers = [event.ctrlKey ? 'Control' : '', event.metaKey ? 'Meta' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : ''].filter(Boolean)
                enqueue({ kind: 'key', key: [...modifiers, event.key].join('+') })
              }
            }}>
            <img ref={image} src={frame.url} alt={t('loginFrame')} draggable={false} width={frame.width} height={frame.height} />
          </div>
          <label className={css.field}>{t('loginText')}<input ref={input} autoComplete="off" spellCheck={false} placeholder={t('loginTextHint')}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); enterText() } }} /></label>
          <Button variant="outline" onClick={enterText}>{t('sendText')}</Button>
        </>}
    </div>
  </Modal>
}
