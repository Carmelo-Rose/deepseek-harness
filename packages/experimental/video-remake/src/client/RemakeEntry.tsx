/** Video remake choices and material tiles inside the shared composer. */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconCloseOutlineRegular, IconImageOutlineRegular, IconPlusOutlineRegular, IconUserOutlineRegular,
  IconVideoGenerateOutlineRegular, IconVideoPromptOutlineRegular, Menu, ModeChip, Tooltip, useObjectUrl,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-generate-video/client'
import type { RemakeMode } from '../record.ts'
import type { createRemakeDraft, DraftMaterial, RemakeRole } from './draft.ts'
import css from './remake.module.css'

type Draft = ReturnType<typeof createRemakeDraft>

/** Mode state and operations shared by the two entry points and the material tiles. */
export interface RemakeEntryActions {
  activate: Draft['activate']
  select: Draft['select']
  exit: Draft['exit']
  setPlaceholder: Draft['setPlaceholder']
  hooks: { remake: Draft['state'] }
}

/** Role-specific originals, staged for the current Send attempt. */
export interface RemakeAttachmentActions {
  replace: Draft['replace']
  hooks: { remake: Draft['state'] }
}

type ModeMenuProps = PropsLocale<'videoRemake'> & {
  label: string
  expanded: boolean
  onToggle: () => void
  onClose: () => void
  select: Draft['select']
  mode?: RemakeMode | null
  disabled?: boolean
  compact?: true
}

function ModeMenu({ label, expanded, onToggle, onClose, select, mode, disabled, compact, t }: ModeMenuProps) {
  return <Menu open={expanded} onClose={onClose} portal side="top" listClassName={css.menu}
    selectedId={mode ?? undefined}
    items={[
      { type: 'label', id: 'remake', text: t('title') },
      { id: 'product', label: <span className={css.choice}>
        <span>{t('product')}</span><span className={css.choiceDetail} aria-hidden>{t('productDetails')}</span>
      </span>, icon: <span className={css.choiceIcon}><IconImageOutlineRegular size={16} /></span> },
      { id: 'both', label: <span className={css.choice}>
        <span>{t('both')}</span><span className={css.choiceDetail} aria-hidden>{t('bothDetails')}</span>
      </span>, icon: <span className={css.choiceIcon}><IconUserOutlineRegular size={16} /></span> },
    ]} onSelect={id => {
      if ((id === 'product' || id === 'both') && select(id)) onClose()
    }}
    anchor={<ModeChip.Segment kind="identity" label={label} expanded={expanded}
      icon={compact ? <IconVideoGenerateOutlineRegular size={14} /> : undefined} disabled={disabled ?? false} onClick={onToggle}>
      <span className={compact ? css.chipLabel : undefined}>{label}</span>
    </ModeChip.Segment>}
  />
}

/** Present the same remake choices from the active video-generation identity.
 * @param props - existing trigger state and scoped remake actions.
 * @returns The original identity with its remake menu.
 */
export function VideoRemakeMenu({ label, expanded, onToggle, onClose, select, t }:
  PropsRuntime<'conversation.video-generation.identity'> & PropsLocale<'videoRemake'> & InjectFace<Pick<RemakeEntryActions, 'select'>> & { matched: true }) {
  return <ModeMenu compact {...{ label, expanded, onToggle, onClose, select, t }} />
}

/** Render the shortcut and manage access to the active remake modes.
 * @param props - the scoped composer activation and remake state.
 * @returns A shortcut, or an active remake chip with its two choices.
 */
export function RemakeEntry({ registerActivation, useRemake, useInput, activate, select, exit, setPlaceholder, t }:
  PropsRuntime<'conversation.input.left'> & PropsLocale<'videoRemake'> & InjectFace<RemakeEntryActions>) {
  const [expanded, setExpanded] = useState(false)
  const mode = useRemake(draft => draft.mode)
  const active = useRemake(draft => draft.active)
  const busy = useInput(input => input.phase !== 'plain')
  const open = useCallback(() => { if (activate()) setExpanded(true) }, [activate])
  useEffect(() => registerActivation(open), [open, registerActivation])
  const placeholder = t('notes')
  useEffect(() => {
    if (active) setPlaceholder(placeholder)
    else setExpanded(false)
  }, [active, placeholder, setPlaceholder])
  if (!active) return <ModeChip><ModeChip.Segment kind="identity" label={t('title')}
    icon={<IconVideoGenerateOutlineRegular size={14} />} onClick={open}>{t('title')}</ModeChip.Segment></ModeChip>
  return <ModeChip focused>
    <ModeMenu label={t(mode ?? 'title')} expanded={expanded && !busy} onToggle={() => { setExpanded(value => !value) }}
      onClose={() => { setExpanded(false) }} disabled={busy} {...{ mode, select, t }} />
    {!busy && <ModeChip.Exit label={t('close')} onClick={exit} />}
  </ModeChip>
}

/** Render role-specific file pickers in the attachment row above the editor.
 * @param props - the mode-owned draft and ordinary file rail seats.
 * @returns The selected mode's material cards and any preexisting ordinary files.
 */
export function RemakeAttachments({
  useRemake, useInput, replace, attachments, canAcceptDrop, canSubmit, onAddFiles, onRemoveAttachment,
  uploads, onRetryFile, uploadFailureText, dropLimits, renderFactorySlot, t,
}: PropsRuntime<'conversation.input.attachments.presentation'> & PropsLocale<'videoRemake'> & PropsRenderFactories
  & InjectFace<RemakeAttachmentActions> & { matched: true }) {
  const draft = useRemake(value => value)
  const busy = useInput(input => input.phase !== 'plain')
  const visible = draft.materials.filter(item => attachments.some(attachment => attachment.id === item.id))
  const loose = attachments.filter(attachment => !draft.materials.some(item => item.id === attachment.id))
  return <>
    {draft.mode !== null && <div className={css.materials}>
      <div className={css.materialGrid} data-remake-materials data-both={draft.mode === 'both' || undefined}
        role="group" aria-label={t('materials')}>
        <MaterialTile role="source" files={visible.filter(item => item.role === 'source')} {...{ replace, busy, t }} />
        <MaterialTile role="product" files={visible.filter(item => item.role === 'product')} {...{ replace, busy, t }} />
        {draft.mode === 'both' && <MaterialTile role="person" files={visible.filter(item => item.role === 'person')} {...{ replace, busy, t }} />}
      </div>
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

function MaterialTile({ role, files, replace, busy, t }: PropsLocale<'videoRemake'> & {
  role: RemakeRole
  files: readonly DraftMaterial[]
  replace: Draft['replace']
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
  return <div className={css.tile} data-selected={selected !== undefined || undefined}>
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
