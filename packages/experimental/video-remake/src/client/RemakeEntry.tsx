/** Video remake choices and material tiles inside the shared composer. */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconCloseOutlineRegular,
  IconImageOutlineRegular, IconPlusOutlineRegular, IconRefreshOutlineRegular,
  IconUserOutlineRegular, IconVideoGenerateOutlineRegular, IconVideoPromptOutlineRegular, Menu, ModeChip,
  Tooltip, useObjectUrl,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-generate-video/client'
import type { createRemakeDraft, DraftMaterial, RemakeRole } from './draft.ts'
import css from './remake.module.css'

type Draft = ReturnType<typeof createRemakeDraft>

/** Mode state and actions shared by the active remake chip. */
export interface RemakeEntryActions {
  select: Draft['select']
  backToGeneration: Draft['backToGeneration']
  reopenStudio: () => void
  exit: Draft['exit']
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

function topModes(t: PropsLocale<'videoRemake'>['t'], generationLabel: string): readonly MenuEntry[] {
  return [
    { id: 'generation', label: generationLabel, icon: <IconVideoGenerateOutlineRegular size={14} /> },
    { id: 'remake', label: t('title'), icon: <IconRefreshOutlineRegular size={14} /> },
  ]
}

function remakeModes(t: PropsLocale<'videoRemake'>['t']): readonly MenuEntry[] {
  return [
    { id: 'product', label: t('product'), icon: <IconImageOutlineRegular size={14} /> },
    { id: 'person', label: t('person'), icon: <IconUserOutlineRegular size={14} /> },
    { id: 'both', label: t('both'), icon: <IconUserOutlineRegular size={14} /> },
  ]
}

/** Switch directly between video generation and video remake from the generation identity chip.
 * @param props - the generation trigger, its return action, and scoped remake activation.
 * @returns A single-level mode switcher menu.
 */
export function VideoRemakeMenu({ label, expanded, onToggle, onClose, onReturn, openRemake, t }:
  PropsRuntime<'conversation.video-generation.identity'> & PropsLocale<'videoRemake'>
  & InjectFace<{ openRemake: Draft['openRemake'] }> & { matched: true }) {
  const selectMode = useCallback((id: string) => {
    if (id === 'generation' || (id === 'remake' && openRemake(onReturn))) onClose()
  }, [onClose, onReturn, openRemake])
  return <Menu open={expanded} onClose={onClose} portal side="top" compact listClassName={css.menu}
    selectedId="generation" items={topModes(t, label)} autoFocus
    onSelect={selectMode}
    anchor={<ModeChip.Segment kind="identity" label={label} expanded={expanded}
      icon={<IconVideoGenerateOutlineRegular size={14} />} onClick={onToggle}>
      <span className={css.chipLabel}>{label}</span>
    </ModeChip.Segment>} />
}

/** Show the symmetric mode switcher, remake variant picker, and direct exit control.
 * @param props - scoped mode actions and the shared composer state.
 * @returns The focused chip for the remake draft.
 */
export function RemakeEntry({ useRemake, useInput, select, backToGeneration, exit, reopenStudio, setPlaceholder, t }:
  PropsRuntime<'conversation.input.left'> & PropsLocale<'videoRemake'> & InjectFace<RemakeEntryActions>) {
  const [open, setOpen] = useState<'mode' | 'submode' | null>(null)
  const draft = useRemake(value => value)
  const busy = useInput(input => input.phase !== 'plain')
  const placeholder = t('notes')
  useEffect(() => { if (draft.active) setPlaceholder(placeholder) }, [draft.active, placeholder, setPlaceholder])
  const closeMenu = useCallback(() => { setOpen(null) }, [])
  const chooseMode = useCallback((id: string) => {
    setOpen(null)
    if (id === 'generation') backToGeneration()
    else if (id === 'remake') reopenStudio()
  }, [backToGeneration, reopenStudio])
  const toggleMode = useCallback(() => {
    setOpen(current => current === 'mode' ? null : 'mode')
  }, [])
  const chooseSubmode = useCallback((id: string) => {
    if ((id === 'product' || id === 'person' || id === 'both') && select(id)) setOpen(null)
  }, [select])
  const toggleSubmode = useCallback(() => {
    setOpen(current => current === 'submode' ? null : 'submode')
  }, [])
  const closeChip = useCallback(() => { setOpen(null); exit() }, [exit])
  if (!draft.active || draft.mode === null) return null
  const mode = draft.mode
  return <ModeChip focused>
    <Menu open={open === 'mode' && !busy} onClose={closeMenu} portal side="top" compact listClassName={css.menu}
      selectedId="remake" items={topModes(t, t('generation'))} autoFocus
      onSelect={chooseMode}
      anchor={<ModeChip.Segment kind="identity" label={t('title')} expanded={open === 'mode' && !busy}
        icon={<IconRefreshOutlineRegular size={14} />} disabled={busy}
        onClick={toggleMode}>
        <span className={css.chipLabel}>{t('title')}</span>
      </ModeChip.Segment>} />
    <Menu open={open === 'submode' && !busy} onClose={closeMenu} portal side="top" compact listClassName={css.menu}
      selectedId={mode} items={remakeModes(t)} autoFocus
      onSelect={chooseSubmode}
      anchor={<ModeChip.Segment kind="param" label={t(mode)} expanded={open === 'submode' && !busy} disabled={busy}
        onClick={toggleSubmode}>
        <span className={css.submodeLabel}>{t(mode === 'both' ? 'bothShort' : mode)}</span>
      </ModeChip.Segment>} />
    <ModeChip.Exit label={t('close')} onClick={closeChip} />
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
    const isVideoFile = (file: File): boolean => /\.(mp4|mov|webm)$/iu.test(file.name)
      || ['video/mp4', 'video/quicktime', 'video/webm'].includes(file.type.toLowerCase())
    const addFiles = (files: readonly File[]): void => {
      const videos = files.filter(isVideoFile)
      const images = files.filter(file => !isVideoFile(file))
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
        <MaterialTile role="source" files={visible.filter(item => item.role === 'source')}
          {...{ replace, busy, t }} />
        {draft.mode !== 'person' && <MaterialTile role="product" files={visible.filter(item => item.role === 'product')}
          {...{ replace, busy, t }} {...draft.mode === 'both' && { moveImage }} />}
        {draft.mode !== 'product' && <MaterialTile role="person" files={visible.filter(item => item.role === 'person')}
          {...{ replace, busy, t }} {...draft.mode === 'both' && { moveImage }} />}
      </div>
      {pendingImages.length > 0 && (
        <div className={css.pendingList}>
          {pendingImages.map((item) => {
            let roles: readonly ('product' | 'person')[]
            if (draft.mode === 'both') roles = ['product', 'person']
            else roles = [draft.mode === 'person' ? 'person' : 'product']
            return (
              <div
                key={item.id}
                className={css.pendingPill}
                data-status={item.status}
                role={item.status === 'failed' ? 'alert' : 'status'}
              >
                <span className={css.pendingThumb} aria-hidden>
                  <MaterialThumb file={item.file} />
                </span>
                {item.status === 'classifying' && <span className={css.pendingDot} aria-hidden />}
                <span className={css.pendingText} title={item.file.name}>
                  {t(item.status === 'failed' ? 'classificationFailed' : 'classifying')}
                </span>
                {item.status === 'failed' && (
                  <span className={css.pendingActions}>
                    {roles.map(role => (
                      <button
                        key={role}
                        type="button"
                        className={css.pendingRoleBtn}
                        disabled={busy}
                        onClick={() => { assignImage(item.id, role) }}
                      >
                        {t(materialLabels[role])}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={css.pendingRetryBtn}
                      disabled={busy}
                      aria-label={t('retryClassification')}
                      onClick={() => { retryImage(item.id) }}
                    >
                      {t('retryShort')}
                    </button>
                  </span>
                )}
                <button
                  type="button"
                  className={css.pendingCancel}
                  disabled={busy}
                  aria-label={t('cancelDrop')}
                  onClick={() => { removePendingImage(item.id) }}
                >
                  <IconCloseOutlineRegular size={12} />
                </button>
              </div>
            )
          })}
        </div>
      )}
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
  const tooltip = files.map(item => item.file.name).join(', ')
  let preview: React.ReactNode
  if (selected === undefined) preview = <Icon size={16} />
  else if (role === 'source') preview = <MaterialVideoThumb file={selected} />
  else preview = <MaterialThumb file={selected} />

  return <div
    className={css.tile}
    data-remake-role={role}
    data-selected={selected !== undefined || undefined}
  >
    <input ref={input} hidden type="file" aria-label={label} accept={role === 'source' ? '.mp4,.mov,.webm' : imageAccept}
      multiple={role !== 'source'} disabled={busy} onChange={(event) => {
        const picked = Array.from(event.currentTarget.files ?? [])
        if (picked.length > 0) replace(role, picked)
        event.currentTarget.value = ''
      }} />
    <button ref={pick} type="button" className={css.pick} disabled={busy} aria-label={label}
      title={selected === undefined ? undefined : tooltip} onClick={() => {
        input.current?.click()
      }}>
      <span className={css.preview} aria-hidden>
        {preview}
      </span>
      <span className={css.slotLabel}>{label}</span>
      {files.length > 1 && selected !== undefined && (
        <span className={css.slotCount} aria-label={t('fileCount', { name: selected.name, n: files.length - 1 })}>
          {files.length}
        </span>
      )}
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
  return url === undefined ? <IconImageOutlineRegular size={16} /> : <img src={url} alt="" />
}

function MaterialVideoThumb({ file }: { readonly file: File }) {
  const url = useObjectUrl(file)
  return url === undefined
    ? <IconVideoPromptOutlineRegular size={16} />
    : <video src={url} muted playsInline preload="metadata" />
}
