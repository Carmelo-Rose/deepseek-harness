/** Composer entry that gathers one video and script before normal message admission. */
import { useEffect, useRef, useState } from 'react'
import { Button, IconVideoPromptOutlineRegular, Modal, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerToolChipInjected, PickedAttachments } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { Recent } from './wire.ts'
import type { PrefillResult } from './prefill.ts'
import css from './Review.module.css'

/** Intake callbacks projected by the plugin's apply closure. */
export interface IntakeInjected extends ComposerToolChipInjected {
  recent: () => Promise<Recent>
  openReview: (id: string) => void
  /** Fill the owning session's empty input, retaining the selected attachment. */
  prefill: (text: string, withVideo: boolean) => PrefillResult
  /** Focus the composer after its modal closes. */
  focusInput: () => void
}
type Props = PropsRuntime<'conversation.input.left'> & InjectFace<IntakeInjected> & PropsLocale<'scriptCut'>
const stamp = new Intl.DateTimeFormat(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
/** Short local creation time that tells repeated imports of one video apart. */
const created = (iso: string): string => { const date = new Date(iso); return Number.isNaN(date.getTime()) ? iso : stamp.format(date) }
/**
 * Render the composer chip and script intake dialog.
 * @param props - framework composer capabilities and localized copy.
 * @returns chip and its native DSH dialog.
 */
export function Intake({
  inputActions, useInput, pickAttachments, useToolFocus, setFocus, recent, openReview, prefill, focusInput, t,
}: Props) {
  const focused = useToolFocus(id => id)
  const attachments = useInput(state => state.attachmentIds)
  const [open, setOpen] = useState(false)
  const [script, setScript] = useState('')
  const [roles, setRoles] = useState('')
  const [requirements, setRequirements] = useState('')
  const [sources, setSources] = useState<Recent>([])
  const [selected, setSelected] = useState('')
  const [failed, setFailed] = useState(false)
  const [notice, setNotice] = useState<Exclude<PrefillResult, 'filled'> | null>(null)
  const picked = useRef<PickedAttachments[]>([])
  const focusAfterClose = useRef(false)
  useEffect(() => {
    if (!open && focusAfterClose.current) { focusAfterClose.current = false; focusInput() }
  }, [open, focusInput])
  useEffect(() => {
    if (!open) return
    let disposed = false
    recent().then((rows) => { if (!disposed) { setSources(rows); setFailed(false) } }, () => { if (!disposed) setFailed(true) })
    return () => { disposed = true }
  }, [open, recent])
  if (focused !== null && focused !== 'script-cut') return null
  const hasVideo = attachments.length === 1
  const chosen = sources.find(source => source.id === selected)
  return <>
    <ModeChip focused={focused === 'script-cut'}>
      <ModeChip.Segment kind="identity" label={t('label')} icon={<IconVideoPromptOutlineRegular size={14} />} onClick={() => { setFocus('script-cut'); setOpen(true) }}>{t('label')}</ModeChip.Segment>
      {focused === 'script-cut' && <ModeChip.Exit label={t('close')} onClick={() => { setFocus(null); setOpen(false); for (const batch of picked.current) batch.remove(); picked.current = [] }} />}
    </ModeChip>
    <Modal open={open} title={t('label')} closeLabel={t('close')} onClose={() =>{  setOpen(false) }} className={css.dialog}>
      <div className={css.form}>
        <Button variant="outline" disabled={selected !== '' || attachments.length > 0} onClick={() => { pickAttachments((batch) => { picked.current.push(batch) }) }}>{t('source')}</Button>
        <span>{attachments.length > 1 ? t('oneVideo') : hasVideo || selected !== '' ? t('selected') : t('upload')}</span>
        <label>{t('recent')}<select disabled={attachments.length > 0} value={selected} onChange={(event) =>{ setSelected(event.target.value); setNotice(null) }}><option value="">{t('source')}</option>{sources.map(source => <option value={source.id} key={source.id}>{t('recent.option', { time: created(source.createdAt), session: source.sessionTitle, source: source.sourceName, script: source.script.replace(/\s+/gu, ' ').slice(0, 16) })}</option>)}</select></label>
        {chosen !== undefined && !chosen.canReview && <span role="note">{t('recent.elsewhere', { session: chosen.sessionTitle })}</span>}
        {attachments.length > 0 && <Button variant="outline" onClick={() => { for (const id of attachments) inputActions.removeAttachment(id); picked.current = [] }}>{t('removeVideo')}</Button>}
        {failed && <span role="status">{t('failed')}</span>}
        <label>{t('script')}<textarea data-modal-autofocus value={script} onChange={(event) =>{  setScript(event.target.value) }} rows={5} /></label>
        <label>{t('roles')}<textarea value={roles} onChange={(event) =>{  setRoles(event.target.value) }} rows={2} /></label>
        <label>{t('requirements')}<textarea value={requirements} onChange={(event) =>{  setRequirements(event.target.value) }} rows={2} /></label>
        <span>{t('draftHint')}</span>
        {notice !== null && <span role="alert">{t(`draft.${notice}`)}</span>}
        <div className={css.actions}>
          {chosen?.canReview === true && <Button onClick={() => { openReview(selected); setOpen(false) }}>{t('open')}</Button>}
          <Button variant="primary" disabled={script.trim() === '' || (selected === '' && !hasVideo) || (selected !== '' && attachments.length !== 0)} onClick={() => {
            const result = prefill(t('request.create', { script, roles, requirements, source: selected === '' ? t('request.file') : t('request.recent', { id: selected }) }), selected === '')
            if (result !== 'filled') { setNotice(result); return }
            picked.current = []; setOpen(false); setFocus(null)
            setNotice(null); focusAfterClose.current = true
          }}>{t('start')}</Button>
        </div>
      </div>
    </Modal>
  </>
}
