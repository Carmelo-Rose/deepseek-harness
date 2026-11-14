/** Composer mode that sends folder originals to host logo removal. It does not open a model turn. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconFolderOpenOutlineRegular, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ComposerSubmitInterceptor, DraftAttachmentId, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { LOGO_REMOVAL_TOOL_ID } from './constants.ts'
import { readDroppedFolders } from '@deepseek-ai/dsh-util-file-drag'
import { isLogoImage, logoFolders, type LogoMaterial } from './logo-files.ts'
import type { LogoSubmitProgress } from './logo-submit.ts'
import css from './logo.module.css'

/** Session-bound actions for the logo-removal chip. */
export interface LogoRemovalChipInjected {
  readonly maxImages: number
  readonly setFocus: (id: string | null) => void
  readonly registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  readonly materials: (ids: readonly DraftAttachmentId[]) => readonly LogoMaterial[]
  readonly createDrafts: (files: readonly File[]) => readonly DraftAttachmentId[]
  readonly releaseDrafts: (ids: readonly DraftAttachmentId[]) => void
  readonly run: (
    files: readonly LogoMaterial[], signal: AbortSignal, onProgress?: (progress: LogoSubmitProgress) => void,
  ) => Promise<SubmitOutcome>
  readonly hooks: { readonly toolFocus: ObservableSnapshot<string | null> }
}

/** Framework composer seats plus the logo-removal actions. */
export type LogoRemovalChipProps = PropsRuntime<'conversation.input.left'>
  & PropsLocale<'productPipeline'> & InjectFace<LogoRemovalChipInjected>

/**
 * Pick or drop folders, block an oversized batch, and send those images to the host.
 * @param props - composer scope, focus, and the host submit callback.
 * @returns the mode chip and its folder picker. Hidden while another tool is focused.
 */
export function LogoRemovalChip({
  inputActions, useInput, setFocus, registerSubmitInterceptor, materials, createDrafts, releaseDrafts, run,
  maxImages, useToolFocus, registerActivation, t,
}: LogoRemovalChipProps) {
  const focusedId = useToolFocus(value => value)
  const active = focusedId === LOGO_REMOVAL_TOOL_ID
  const attachmentIds = useInput(value => value.attachmentIds)
  const current = useRef({ active })
  current.current = { active }
  const chipActive = (): boolean => current.current.active
  const wasActive = useRef(false)
  const busy = useRef(false)
  const folderInput = useRef<HTMLInputElement | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [progress, setProgress] = useState<LogoSubmitProgress | null>(null)
  const selected = materials(attachmentIds).filter(material => isLogoImage(material.file))
  const folderCount = logoFolders(selected).length

  const chooseFolder = useCallback((files: readonly File[]): void => {
    if (!current.current.active || files.length === 0) return
    const images = files.filter(isLogoImage)
    if (images.length === 0) {
      setProblem(t('logo.folder.empty'))
      return
    }
    if (selected.length + images.length > maxImages) {
      setProblem(t('logo.tooMany', { max: maxImages }))
      return
    }
    setProblem(null)
    try {
      const ids = createDrafts(images)
      if (!inputActions.addAttachments(ids)) {
        releaseDrafts(ids)
        setProblem(t('logo.busy'))
      }
    } catch (error: unknown) {
      void error
      setProblem(t('logo.readFailed'))
    }
  }, [createDrafts, inputActions, maxImages, releaseDrafts, selected.length, t])
  const dropFolder = useRef(chooseFolder)
  dropFolder.current = chooseFolder

  const activate = useCallback(() => {
    setProblem(null)
    setFocus(LOGO_REMOVAL_TOOL_ID)
  }, [setFocus])

  useEffect(() => registerActivation(activate), [activate, registerActivation])
  useEffect(() => {
    if (active) {
      wasActive.current = true
      return
    }
    if (!wasActive.current) return
    wasActive.current = false
    const ids = materials(attachmentIds).map(material => material.id)
    for (const id of ids) inputActions.removeAttachment(id)
    releaseDrafts(ids)
  }, [active, attachmentIds, inputActions, materials, releaseDrafts])
  useEffect(() => {
    if (!active) return undefined
    const onDrop = (event: DragEvent): void => {
      const transfer = event.dataTransfer
      if (transfer == null || !Array.from(transfer.types).includes('Files')) return
      const dropped = readDroppedFolders(transfer.items)
      if (dropped === null) return
      event.preventDefault()
      event.stopImmediatePropagation()
      window.dispatchEvent(new Event('dragend'))
      dropped.then((files) => { dropFolder.current(files) }, () => { setProblem(t('logo.readFailed')) })
    }
    window.addEventListener('drop', onDrop, true)
    return () => { window.removeEventListener('drop', onDrop, true) }
  }, [active, t])
  useEffect(() => registerSubmitInterceptor(async (request) => {
    if (request.composerFocus !== undefined && request.composerFocus.id !== LOGO_REMOVAL_TOOL_ID) return null
    if (!chipActive()) {
      return request.composerFocus?.id === LOGO_REMOVAL_TOOL_ID ? { kind: 'error', text: t('logo.busy') } : null
    }
    if (busy.current) return { kind: 'error', text: t('logo.busy') }
    const images = materials(request.attachmentIds).filter(material => isLogoImage(material.file))
    if (images.length === 0) {
      setProblem(t('logo.folder.empty'))
      return { kind: 'error', text: t('logo.folder.empty') }
    }
    if (images.length > maxImages) {
      const text = t('logo.tooMany', { max: maxImages })
      setProblem(text)
      return { kind: 'error', text }
    }
    busy.current = true
    try {
      const outcome = await run(images, request.signal, setProgress)
      if (outcome.kind === 'error') {
        const text = outcome.text ?? t('logo.failed', { reason: '' })
        setProblem(text)
        return { kind: 'error', text }
      }
      const ids = images.map(image => image.id)
      for (const id of ids) inputActions.removeAttachment(id)
      releaseDrafts(ids)
      setProblem(null)
      if (chipActive()) setFocus(null)
      return { kind: 'success' }
    } finally {
      busy.current = false
      setProgress(null)
    }
  }), [materials, maxImages, registerSubmitInterceptor, releaseDrafts, run, setFocus, t, inputActions])

  if (focusedId !== null && !active) return null
  return <>
    <ModeChip focused={active}>
      <ModeChip.Segment kind="identity" label={t('logo.chip')} icon={<IconFolderOpenOutlineRegular size={16} />}
        {...active ? {} : { onClick: activate }}>{t('logo.chip')}</ModeChip.Segment>
      {active && <>
        <ModeChip.Segment kind="param" label={t('logo.folder')} icon={<IconFolderOpenOutlineRegular size={14} />}
          onClick={() => { folderInput.current?.click() }}>
          {folderCount === 0 ? t('logo.folder') : t('logo.folderCount', { count: folderCount })}
        </ModeChip.Segment>
        <ModeChip.Exit label={t('logo.exit')} onClick={() => { setFocus(null) }} />
      </>}
    </ModeChip>
    {active && <input ref={folderInput} type="file" hidden {...{ webkitdirectory: '' }}
      aria-label={t('logo.folder')} onChange={(event) => {
        chooseFolder(Array.from(event.currentTarget.files ?? []))
        event.currentTarget.value = ''
      }} />}
    {progress !== null && <div className={css.uploadProgress}>
      <progress className={css.progress} aria-label={t('logo.chip')} max={progress.total}
        value={progress.stage === 'uploading' ? progress.completed : undefined} />
      <span role="status">{t(progress.stage === 'uploading' ? 'logo.uploading' : 'logo.preparing', { completed: progress.completed, total: progress.total })}</span>
    </div>}
    {problem !== null && <span className={css.notice} role="status">{problem}</span>}
  </>
}
