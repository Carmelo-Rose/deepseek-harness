/** Video remake choices and material tiles inside the shared composer. */
import { useEffect, useRef, useState } from 'react'
import {
  IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconCloseOutlineRegular,
  IconImageOutlineRegular, IconPlusOutlineRegular, IconUserOutlineRegular,
  IconVideoGenerateOutlineRegular, IconVideoPromptOutlineRegular, Menu, ModeChip, Tooltip, useObjectUrl,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-generate-video/client'
import type { RemakeMode } from '../record.ts'
import type { createRemakeDraft, DraftMaterial, RemakeRole } from './draft.ts'
import css from './remake.module.css'

type Draft = ReturnType<typeof createRemakeDraft>

/** Mode state and actions shared by the active remake chip. */
export interface RemakeEntryActions {
  select: Draft['select']
  backToGeneration: Draft['backToGeneration']
  setPlaceholder: Draft['setPlaceholder']
  hooks: { remake: Draft['state'] }
}

/** Role-specific originals, staged for the current Send attempt. */
export interface RemakeAttachmentActions {
  replace: Draft['replace']
  addImages: Draft['addImages']
  retryImage: Draft['retryImage']
  assignImage: Draft['assignImage']
  removePendingImage: Draft['removePendingImage']
  moveImage: Draft['moveImage']
  readFileDrag: (transfer: DataTransfer) => File | undefined
  hooks: { remake: Draft['state'] }
}

type ModeMenuProps = Pick<PropsRuntime<'conversation.video-generation.identity'>, 'label' | 'expanded' | 'onToggle' | 'onClose'> & {
  readonly items: readonly MenuEntry[]
  readonly choose: (id: string) => void
  readonly mode?: RemakeMode
  readonly visibleLabel?: string
  readonly disabled?: boolean
  readonly compact?: true
}

function remakeModes(t: PropsLocale<'videoRemake'>['t']): readonly MenuEntry[] {
  return [
    { id: 'product', label: <span className={css.choice}>
      <span>{t('product')}</span><span className={css.choiceDetail} aria-hidden>{t('productDetails')}</span>
    </span>, icon: <span className={css.choiceIcon}><IconImageOutlineRegular size={16} /></span> },
    { id: 'both', label: <span className={css.choice}>
      <span>{t('both')}</span><span className={css.choiceDetail} aria-hidden>{t('bothDetails')}</span>
    </span>, icon: <span className={css.choiceIcon}><IconUserOutlineRegular size={16} /></span> },
  ]
}

function ModeMenu({ label, visibleLabel, expanded, onToggle, onClose, items, choose, mode, disabled, compact }: ModeMenuProps) {
  return <Menu open={expanded} onClose={onClose} portal side="top" listClassName={css.menu}
    selectedId={mode} items={items} onSelect={choose} autoFocus
    anchor={<ModeChip.Segment kind="identity" label={label} expanded={expanded}
      icon={compact ? <IconVideoGenerateOutlineRegular size={14} /> : undefined} disabled={disabled ?? false} onClick={onToggle}>
      <span className={compact ? css.chipLabel : undefined}>{visibleLabel ?? label}</span>
    </ModeChip.Segment>}
  />
}

/** Open the video business menu, then advance to the selected business.
 * @param props - the generation trigger, its return action, and scoped remake selection.
 * @returns An anchored two-level menu.
 */
export function VideoRemakeMenu({ label, expanded, onToggle, onClose, onReturn, select, t }:
  PropsRuntime<'conversation.video-generation.identity'> & PropsLocale<'videoRemake'> & InjectFace<Pick<RemakeEntryActions, 'select'>> & { matched: true }) {
  const [level, setLevel] = useState<'video' | 'remake'>('video')
  useEffect(() => { if (!expanded) setLevel('video') }, [expanded])
  const items: readonly MenuEntry[] = level === 'video' ? [
    { id: 'remake', label: <span className={css.business}>
      <span>{t('title')}</span><IconChevronRightOutlineRegular aria-hidden size={14} />
    </span>, icon: <IconVideoPromptOutlineRegular size={16} /> },
  ] : [
    { type: 'label', id: 'remake', text: t('title') },
    ...remakeModes(t),
    { type: 'separator', id: 'back-separator' },
    { id: 'back', label: t('backToGeneration'), icon: <IconChevronLeftOutlineRegular size={14} /> },
  ]
  return <ModeMenu compact {...{ label, expanded, onToggle, onClose, items }}
    choose={(id) => {
      if (id === 'remake') setLevel('remake')
      else if (id === 'back' || ((id === 'product' || id === 'both') && select(id, onReturn))) onClose()
    }} />
}

/** Show the active remake's current mode and return control.
 * @param props - scoped mode actions and the shared composer state.
 * @returns The focused chip for the remake draft.
 */
export function RemakeEntry({ useRemake, useInput, select, backToGeneration, setPlaceholder, t }:
  PropsRuntime<'conversation.input.left'> & PropsLocale<'videoRemake'> & InjectFace<RemakeEntryActions>) {
  const [expanded, setExpanded] = useState(false)
  const draft = useRemake(value => value)
  const busy = useInput(input => input.phase !== 'plain')
  const placeholder = t('notes')
  useEffect(() => { if (draft.active) setPlaceholder(placeholder) }, [draft.active, placeholder, setPlaceholder])
  if (!draft.active || draft.mode === null) return null
  const mode = draft.mode
  return <ModeChip focused>
    <ModeMenu label={t(mode)} visibleLabel={t(mode === 'both' ? 'bothShort' : 'product')}
      expanded={expanded && !busy} onToggle={() => { setExpanded(value => !value) }}
      onClose={() => { setExpanded(false) }} disabled={busy} {...{ mode, items: remakeModes(t) }}
      choose={(id) => {
        if ((id === 'product' || id === 'both') && select(id)) setExpanded(false)
      }} />
    <ModeChip.Segment kind="param" label={t('backToGeneration')} disabled={busy} onClick={backToGeneration}>
      {t('backToGeneration')}
    </ModeChip.Segment>
  </ModeChip>
}

/** Render role-specific file pickers in the attachment row above the editor.
 * @param props - the mode-owned draft and ordinary file rail seats.
 * @returns The selected mode's material cards and any preexisting ordinary files.
 */
export function RemakeAttachments({
  useRemake, useInput, replace, addImages, retryImage, assignImage, removePendingImage, moveImage, readFileDrag,
  attachments, canAcceptDrop, canSubmit, onAddFiles, onRemoveAttachment,
  uploads, onRetryFile, uploadFailureText, dropLimits, renderFactorySlot, t,
}: PropsRuntime<'conversation.input.attachments.presentation'> & PropsLocale<'videoRemake'> & PropsRenderFactories
  & InjectFace<RemakeAttachmentActions> & { matched: true }) {
  const draft = useRemake(value => value)
  const busy = useInput(input => input.phase !== 'plain')
  const materials = useRef<HTMLDivElement>(null)
  const { pendingImages } = draft
  useEffect(() => {
    const card = materials.current?.closest<HTMLElement>('[data-composer-card]')
    if (card === null || card === undefined) return
    const addFiles = (files: readonly File[]): void => {
      const videos = files.filter(file => /\.(mp4|mov|webm)$/iu.test(file.name))
      const images = files.filter(file => !/\.(mp4|mov|webm)$/iu.test(file.name))
      if (videos.length > 0) replace('source', videos)
      if (images.length > 0) addImages(images)
    }
    const onPick = (event: Event): void => {
      const input = event.target
      if (busy || !(input instanceof HTMLInputElement) || input.type !== 'file'
        || input.closest('[data-remake-role]') !== null) return
      const files = Array.from(input.files ?? [])
      if (files.length === 0) return
      event.stopPropagation()
      input.value = ''
      addFiles(files)
    }
    const onDrop = (event: DragEvent): void => {
      if (busy || event.defaultPrevented || event.dataTransfer === null) return
      const localFile = event.target instanceof Element && card.contains(event.target) ? readFileDrag(event.dataTransfer) : undefined
      const files = localFile === undefined ? Array.from(event.dataTransfer.files) : [localFile]
      if (files.length === 0) return
      event.preventDefault()
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-remake-role]') : null
      const role = target?.dataset.remakeRole
      if (role === 'source' || role === 'product' || role === 'person') {
        replace(role, files)
        return
      }
      addFiles(files)
    }
    card.addEventListener('change', onPick, true)
    document.addEventListener('drop', onDrop, true)
    return () => {
      card.removeEventListener('change', onPick, true)
      document.removeEventListener('drop', onDrop, true)
    }
  }, [busy, draft.mode, replace, addImages, readFileDrag])
  const visible = draft.materials.filter(item => attachments.some(attachment => attachment.id === item.id))
  const loose = attachments.filter(attachment => !draft.materials.some(item => item.id === attachment.id))
  return <>
    {draft.mode !== null && <div ref={materials} className={css.materials} data-composer-file-drop>
      <div className={css.materialGrid} data-remake-materials data-both={draft.mode === 'both' || undefined}
        role="group" aria-label={t('materials')}>
        <MaterialTile role="source" files={visible.filter(item => item.role === 'source')} {...{ replace, busy, t }} />
        <MaterialTile role="product" files={visible.filter(item => item.role === 'product')} {...{ replace, busy, t }} {...draft.mode === 'both' && { moveImage }} />
        {draft.mode === 'both' && <MaterialTile role="person" files={visible.filter(item => item.role === 'person')} {...{ replace, moveImage, busy, t }} />}
      </div>
      {pendingImages.map(item => <div key={item.id} className={css.dropChoice} role={item.status === 'failed' ? 'alert' : 'status'}>
        <span>{item.file.name}: {t(item.status === 'failed' ? 'classificationFailed' : 'classifying')}</span>
        {item.status === 'failed' && <>
          <button type="button" disabled={busy} onClick={() => { retryImage(item.id) }}>{t('retryClassification')}</button>
          {(['product', ...(draft.mode === 'both' ? ['person' as const] : [])] as const).map(role => <button key={role} type="button" disabled={busy}
            onClick={() => { assignImage(item.id, role) }}>{t(materialLabels[role])}</button>)}
        </>}
        <button type="button" disabled={busy} onClick={() => { removePendingImage(item.id) }}>{t('cancelDrop')}</button>
      </div>)}
      {draft.problem !== undefined && <p role="alert" className={css.feedback}>{t(draft.problem)}</p>}
    </div>}
    {loose.length > 0 && renderFactorySlot('conversation.attachments.rail', {
      attachments: loose, canAcceptDrop, canSubmit, onAddFiles, onRemoveAttachment, uploads, onRetryFile,
      uploadFailureText, ...(dropLimits === undefined ? {} : { dropLimits }),
    })}
  </>
}

const materialLabels = { source: 'source', product: 'productImage', person: 'personImage' } as const
const materialIcons = { source: IconVideoPromptOutlineRegular, product: IconImageOutlineRegular, person: IconUserOutlineRegular }
const imageAccept = '.jpg,.jpeg,.png,.webp,.avif'

function MaterialTile({ role, files, replace, moveImage, busy, t }: PropsLocale<'videoRemake'> & {
  role: RemakeRole
  files: readonly DraftMaterial[]
  replace: Draft['replace']
  moveImage?: Draft['moveImage']
  busy: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const pick = useRef<HTMLButtonElement>(null)
  const label = t(materialLabels[role])
  const Icon = materialIcons[role]
  const selected = files[0]?.file
  const description = selected === undefined ? t('add') : files.length > 1
    ? t('fileCount', { name: selected.name, n: files.length - 1 }) : selected.name
  const tooltip = files.map(item => item.file.name).join(', ')
  return <div className={css.tile} data-remake-role={role} data-selected={selected !== undefined || undefined}>
    <input ref={input} hidden type="file" aria-label={label} accept={role === 'source' ? '.mp4,.mov,.webm' : imageAccept}
      multiple={role !== 'source'} disabled={busy} onChange={(event) => {
        const picked = Array.from(event.currentTarget.files ?? [])
        if (picked.length > 0) replace(role, picked)
        event.currentTarget.value = ''
      }} />
    <button ref={pick} type="button" className={css.pick} disabled={busy} aria-label={label}
      title={selected === undefined ? undefined : tooltip} onClick={() => { input.current?.click() }}>
      <span className={css.preview} aria-hidden>
        {role === 'source' || selected === undefined ? <Icon size={15} /> : <MaterialThumb file={selected} />}
      </span>
      <span className={css.tileText}>
        <span>{label}</span><span className={css.fileName}>{description}</span>
      </span>
      {selected === undefined && <IconPlusOutlineRegular className={css.addIcon} size={13} aria-hidden />}
    </button>
    {selected !== undefined && role !== 'source' && moveImage !== undefined && <Tooltip label={t(role === 'person' ? 'moveToProduct' : 'moveToPerson')} portal side="top">
      <button type="button" className={css.remove} disabled={busy} aria-label={t(role === 'person' ? 'moveToProduct' : 'moveToPerson')}
        onClick={() => {
          const item = files[0]
          /* v8 ignore next -- the move button is mounted only when this tile has a file */
          if (item === undefined) return
          moveImage(item.id)
        }}>{role === 'person'
          ? <IconChevronLeftOutlineRegular size={14} aria-hidden /> : <IconChevronRightOutlineRegular size={14} aria-hidden />}</button>
    </Tooltip>}
    {selected !== undefined && <Tooltip label={t('remove', { label })} portal side="top">
      <button type="button" className={css.remove} disabled={busy} aria-label={t('remove', { label })} onClick={() => {
        replace(role, [])
        pick.current?.focus({ preventScroll: true })
      }}><IconCloseOutlineRegular size={12} /></button>
    </Tooltip>}
  </div>
}

function MaterialThumb({ file }: { readonly file: File }) {
  const url = useObjectUrl(file)
  return url === undefined ? <IconImageOutlineRegular size={15} /> : <img src={url} alt="" />
}
