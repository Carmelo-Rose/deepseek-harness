/** One horizontal material row above the composer description. */
import { useRef } from 'react'
import { IconCloseFillRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { DraftAttachmentId, PickedAttachments } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComposerAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

/** Drafts and the shared picker the material row binds to roles. */
export type VideoMaterialsProps = PropsStore<ReturnType<typeof createVideoStore>> & PropsLocale<'generateVideo'> & {
  attachments: readonly ComposerAttachment[]
  onRemoveAttachment: (id: DraftAttachmentId) => void
  pickAttachments?: (onPicked?: (picked: PickedAttachments) => void) => void
}

/**
 * Show the active mode's materials in one scrolling row.
 * An empty mode renders nothing. Roles stay on their saved attachment ids.
 * @param props - session bindings, draft attachments, and the composer picker.
 * @returns the row, or nothing when this mode has no materials to show.
 */
export function VideoMaterials({ useStore, actions, t, attachments, onRemoveAttachment, pickAttachments }: VideoMaterialsProps) {
  const settings = useStore(value => value)
  const root = useRef<HTMLDivElement>(null)
  const add = useRef<HTMLButtonElement>(null)
  if (settings.workflow === 'hat-reference-v1' || settings.inputMode === 'video-reference') return null
  const referenceIds = new Set(settings.referenceItems.map(item => item.attachmentId))
  const frameIds = new Set([settings.frameFirstId, settings.frameLastId].filter((id): id is DraftAttachmentId => id !== null))
  const images = attachments.filter(item => item.kind === 'image')
  const unbound = images.filter(item => !referenceIds.has(item.id) && !frameIds.has(item.id))
  const files = attachments.filter(item => item.kind === 'file')
  const references = settings.referenceItems.flatMap((item) => {
    const attachment = images.find(image => image.id === item.attachmentId)
    return attachment === undefined ? [] : [{ attachment, label: t('materials.referenceLabel', { n: item.n }) }]
  })
  const frames = (['first', 'last'] as const).flatMap((role) => {
    const id = role === 'first' ? settings.frameFirstId : settings.frameLastId
    const attachment = id === null ? undefined : images.find(image => image.id === id)
    if (attachment === undefined) return []
    return [{ role, attachment, label: t(role === 'first' ? 'materials.first' : 'materials.last') }]
  })
  const visible = settings.inputMode === 'frames' ? frames.length + unbound.length + files.length : references.length + unbound.length + files.length
  if (visible === 0) return null
  const stillUsed = (id: DraftAttachmentId, ignore: { reference?: boolean; first?: boolean; last?: boolean }): boolean =>
    (!ignore.reference && settings.referenceItems.some(item => item.attachmentId === id))
    || (!ignore.first && settings.frameFirstId === id)
    || (!ignore.last && settings.frameLastId === id)
  const focusAfter = (remaining: readonly string[], removedIndex: number, rowSurvives: boolean): void => {
    const next = remaining[removedIndex] ?? remaining[removedIndex - 1]
    if (next === undefined && !rowSurvives) {
      actions.requestMaterialsFocus()
      return
    }
    const node = next === undefined ? add.current : root.current?.querySelector(`[data-remove="${next}"]`)
    if (node instanceof HTMLElement) node.focus({ preventScroll: true })
  }
  const pick = (role: 'reference' | 'first' | 'last'): void => {
    pickAttachments?.((picked) => {
      const [first] = picked.ids
      if (first === undefined) return
      if (role === 'reference') {
        for (const id of picked.ids) actions.addReference(id)
        return
      }
      actions.setFrame(role, first)
    })
  }
  const removeReference = (id: DraftAttachmentId, index: number): void => {
    const remaining = references.filter(item => item.attachment.id !== id).map(item => item.attachment.id)
    const released = !stillUsed(id, { reference: true })
    actions.removeReference(id)
    if (released) onRemoveAttachment(id)
    const keptUnbound = released ? unbound.filter(item => item.id !== id) : unbound
    focusAfter(remaining, index, remaining.length > 0 || keptUnbound.length > 0 || files.length > 0)
  }
  const removeFrame = (role: 'first' | 'last', index: number): void => {
    const id = role === 'first' ? settings.frameFirstId : settings.frameLastId
    if (id === null) return
    const remaining = frames.filter(item => item.role !== role).map(item => item.attachment.id)
    const released = !stillUsed(id, role === 'first' ? { first: true } : { last: true })
    actions.clearFrame(role)
    if (released) onRemoveAttachment(id)
    const keptUnbound = released ? unbound.filter(item => item.id !== id) : unbound
    focusAfter(remaining, index, remaining.length > 0 || keptUnbound.length > 0 || files.length > 0)
  }
  return <div className={css.materialRow} ref={root} role="group" aria-label={t('materials.row')}>
    {settings.inputMode === 'references' && references.map((item, index) => <figure className={css.material} key={item.attachment.id}>
      <img src={item.attachment.previewUrl} alt={item.label} />
      <figcaption>{item.label}</figcaption>
      <button type="button" data-remove={item.attachment.id} aria-label={t('materials.remove', { label: item.label })}
        onClick={() => { removeReference(item.attachment.id, index) }}><IconCloseFillRegular size={12} /></button>
    </figure>)}
    {settings.inputMode === 'frames' && frames.map((item, index) => <figure className={css.material} key={item.role}>
      <img src={item.attachment.previewUrl} alt={item.label} />
      <figcaption>{item.label}</figcaption>
      <button type="button" data-remove={item.attachment.id} aria-label={t('materials.remove', { label: item.label })}
        onClick={() => { removeFrame(item.role, index) }}><IconCloseFillRegular size={12} /></button>
    </figure>)}
    {unbound.map(item => <figure className={css.material} key={item.id}>
      <img src={item.previewUrl} alt={t('materials.unassigned')} />
      <figcaption>{t('materials.unassigned')}</figcaption>
      {settings.inputMode === 'references'
        ? <button type="button" onClick={() => { actions.addReference(item.id) }}>{t('materials.assignReference')}</button>
        : <>
          <button type="button" onClick={() => { actions.setFrame('first', item.id) }}>{t('materials.assignFirst')}</button>
          <button type="button" onClick={() => { actions.setFrame('last', item.id) }}>{t('materials.assignLast')}</button>
        </>}
      <button type="button" data-remove={item.id} aria-label={t('materials.remove', { label: t('materials.unassigned') })}
        onClick={() => { onRemoveAttachment(item.id) }}><IconCloseFillRegular size={12} /></button>
    </figure>)}
    {files.map(item => <figure className={css.material} key={item.id}>
      <figcaption>{item.file.name}</figcaption>
      <button type="button" aria-label={t('materials.remove', { label: item.file.name })}
        onClick={() => { onRemoveAttachment(item.id) }}><IconCloseFillRegular size={12} /></button>
    </figure>)}
    {settings.inputMode === 'frames' ? <>
      <button type="button" className={css.materialAdd} ref={settings.frameFirstId === null ? add : undefined}
        onClick={() => { pick('first') }}>{settings.frameFirstId === null ? t('materials.addFirst') : t('materials.replaceFirst')}</button>
      <button type="button" className={css.materialAdd} ref={settings.frameFirstId !== null ? add : undefined}
        onClick={() => { pick('last') }}>{settings.frameLastId === null ? t('materials.addLast') : t('materials.replaceLast')}</button>
    </> : <button type="button" className={css.materialAdd} ref={add} onClick={() => { pick('reference') }}>{t('materials.addReference')}</button>}
  </div>
}
