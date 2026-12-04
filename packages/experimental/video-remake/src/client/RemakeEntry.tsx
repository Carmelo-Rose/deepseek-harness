/** Composer entry and material picker for the manual remake workflow. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, IconVideoGenerateOutlineRegular, Modal, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemakeMode } from '../record.ts'
import type { RemakeSubmission } from './submit.ts'
import css from './remake.module.css'

/** Submit operation supplied by the currently bound conversation. */
export interface RemakeEntryActions {
  submit: (value: RemakeSubmission, signal: AbortSignal) => Promise<'submitted' | 'unavailable'>
}

/** Render the initial shortcut and its role-labeled material fields.
 * @param props - composer activation, submission and localized copy.
 * @returns the composer shortcut and its dialog.
 */
export function RemakeEntry({ registerActivation, submit, t }: PropsRuntime<'conversation.input.left'> & PropsLocale<'videoRemake'> & InjectFace<RemakeEntryActions>) {
  const [open, setOpen] = useState(false)
  const activate = useCallback(() => { setOpen(true) }, [])
  useEffect(() => registerActivation(activate), [registerActivation, activate])
  return <>
    <ModeChip><ModeChip.Segment kind="identity" icon={<IconVideoGenerateOutlineRegular size={14} />}
      label={t('title')} onClick={activate}>{t('title')}</ModeChip.Segment></ModeChip>
    {open && <RemakeForm submit={submit} close={() => { setOpen(false) }} t={t} />}
  </>
}

function RemakeForm({ submit, close, t }: RemakeEntryActions & PropsLocale<'videoRemake'> & { close: () => void }) {
  const [mode, setMode] = useState<RemakeMode>('product')
  const [source, setSource] = useState<File | null>(null)
  const [products, setProducts] = useState<File[]>([])
  const [people, setPeople] = useState<File[]>([])
  const [notes, setNotes] = useState('')
  const [status, setStatus] = useState<'idle' | 'busy' | 'failed' | 'notAvailable'>('idle')
  const attempt = useRef<string | undefined>(undefined)
  const request = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => { request.current?.abort() }, [])
  const busy = status === 'busy'
  const ready = source !== null && products.length > 0 && (mode === 'product' || people.length > 0)
  function changed(): void { attempt.current = undefined; setStatus('idle') }
  async function send(): Promise<void> {
    if (source === null || !ready || request.current !== undefined) return
    const controller = new AbortController()
    request.current = controller
    attempt.current ??= randomUUID()
    const roles: RemakeSubmission['files'] = [
      { role: 'source', file: source },
      ...products.map(file => ({ role: 'product' as const, file })),
      ...(mode === 'both' ? people.map(file => ({ role: 'person' as const, file })) : []),
    ]
    setStatus('busy')
    try {
      const result = await submit({ jobId: attempt.current, notes: notes.trim(), mode, files: roles }, controller.signal)
      if (controller.signal.aborted) return
      if (result === 'submitted') close()
      else setStatus('notAvailable')
    } catch (error) {
      if (!controller.signal.aborted) setStatus('failed')
    } finally {
      request.current = undefined
    }
  }
  return <Modal open title={t('title')} closeLabel={t('close')} className={css.dialog} contentClassName={css.dialogContent}
    onClose={() => { if (!busy) close() }}>
    <form className={css.form} onSubmit={event => { event.preventDefault(); void send() }}>
      <fieldset disabled={busy}>
        <legend>{t('mode')}</legend>
        <div className={css.modes}>
          <label><input type="radio" name="remake-mode" checked={mode === 'product'} data-modal-autofocus
            onChange={() => { changed(); setPeople([]); setMode('product') }} />{t('product')}</label>
          <label><input type="radio" name="remake-mode" checked={mode === 'both'}
            onChange={() => { changed(); setMode('both') }} />{t('both')}</label>
        </div>
      </fieldset>
      <label className={css.field}>{t('source')}
        <input disabled={busy} required type="file" accept=".mp4,.mov,.webm"
          onChange={event => { changed(); setSource(event.currentTarget.files?.[0] ?? null) }} />
      </label>
      <label className={css.field}>{t('productImage')}
        <input disabled={busy} required multiple type="file" accept="image/jpeg,image/png,image/webp,image/avif"
          onChange={event => { changed(); setProducts(Array.from(event.currentTarget.files ?? [])) }} />
      </label>
      {mode === 'both' && <label className={css.field}>{t('personImage')}
        <input disabled={busy} required multiple type="file" accept="image/jpeg,image/png,image/webp,image/avif"
          onChange={event => { changed(); setPeople(Array.from(event.currentTarget.files ?? [])) }} />
      </label>}
      <label className={css.field}>{t('notes')}
        <textarea disabled={busy} rows={2} maxLength={2000} value={notes}
          onChange={event => { changed(); setNotes(event.target.value) }} />
      </label>
      {status !== 'idle' && status !== 'busy' && <p className={css.feedback} role="alert">{t(status)}</p>}
      <div className={css.actions}><Button type="submit" variant="primary" disabled={!ready || busy}>{t(busy ? 'submitting' : 'submit')}</Button></div>
    </form>
  </Modal>
}
