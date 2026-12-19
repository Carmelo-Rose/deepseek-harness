/** Direct product-compliance mode over the shared composer and attachment rail. */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Button, IconFolderOpenOutlineRegular, IconPaperclipOutlineRegular, IconWarningOutlineRegular, Modal, ModeChip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {
  ComposerSubmitInterceptor, DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { complianceDraft, routeComplianceDraft } from './prompt.ts'
import { isComplianceFolderMaterial, suggestedComplianceGroups, type ComplianceMaterial, type ComplianceSelection } from './grouping.ts'
import { MaterialOrganizer } from './MaterialOrganizer.tsx'
import { readDroppedFolders } from '@deepseek-ai/dsh-util-file-drag'
import type { ComplianceSubmissionOutcome, ComplianceSubmissionProblem } from './submission.ts'
import type { ComplianceIntakeState } from './intake-state.ts'
import type { ComplianceReportId, ComplianceSharedListing } from '@deepseek-ai/dsh-product-compliance/types'
import css from './compliance.module.css'

const TOOL_ID = 'product-compliance'

/** Plain, Session-bound actions injected into the composer entry. */
export interface ComplianceChipInjected {
  readonly setFocus: (id: string | null) => void
  readonly focusInput: () => void
  readonly registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  readonly submit: (
    request: Parameters<ComposerSubmitInterceptor>[0], selection?: ComplianceSelection,
  ) => Promise<ComplianceSubmissionOutcome>
  readonly materials: (ids: readonly DraftAttachmentId[]) => readonly ComplianceMaterial[]
  readonly createDrafts: (files: readonly File[]) => readonly DraftAttachmentId[]
  readonly releaseDrafts: (ids: readonly DraftAttachmentId[]) => void
  readonly takeReview: () => boolean
  readonly setUncertain: (uncertain: boolean) => void
  readonly listShared?: () => Promise<readonly ComplianceSharedListing[]>
  readonly openShared?: (reportId: ComplianceReportId) => void
  readonly hooks: { readonly toolFocus: ObservableSnapshot<string | null>; readonly intake: ObservableSnapshot<ComplianceIntakeState> }
}

/** Framework-owned composer seats plus the compliance actions. */
export type ComplianceChipProps = PropsRuntime<'conversation.input.left'>
  & PropsLocale<'productCompliance'> & InjectFace<ComplianceChipInjected>

/** One received shared report row with a handler bound to its report id. */
function ReceivedRow({ item, openShared, onClose, t }: {
  readonly item: ComplianceSharedListing
  readonly openShared: (reportId: ComplianceReportId) => void
  readonly onClose: () => void
  readonly t: ComplianceChipProps['t']
}) {
  const open = useCallback(() => {
    openShared(item.reportId)
    onClose()
  }, [item.reportId, onClose, openShared])
  return <li>
    <span>{t('overview.fix')} {item.fix} · {t('overview.confirm')} {item.confirm} · {t('overview.unchecked')} {item.unchecked}</span>
    <Button size="sm" onClick={open}>{t('forward.openShared')}</Button>
  </li>
}

/**
 * Route text, links, screenshots, ordinary files, ZIP files, and local folders through direct inspection.
 * @param props - composer scope, focus source, and Session-bound inspection callbacks.
 * @returns the standard mode chip and its hidden folder picker.
 */
export function ComplianceChip({
  inputActions, useInput, pickAttachments, setFocus, focusInput, registerSubmitInterceptor,
  submit, materials, createDrafts, releaseDrafts, useToolFocus, useIntake, takeReview, setUncertain, registerActivation, sessionId, t,
  listShared, openShared,
}: ComplianceChipProps) {
  const focusedId = useToolFocus(value => value)
  const active = focusedId === TOOL_ID
  const draft = useInput(value => value.draft)
  const attachmentIds = useInput(value => value.attachmentIds)
  const current = useRef({ active })
  current.current = { active }
  const folderInput = useRef<HTMLInputElement | null>(null)
  const [folderProblem, setFolderProblem] = useState<string | null>(null)
  const [submitProblem, setSubmitProblem] = useState<string | null>(null)
  const [received, setReceived] = useState<readonly ComplianceSharedListing[] | null>(null)
  const inbox = listShared === undefined || openShared === undefined ? undefined : { listShared, openShared }
  const [organizer, setOrganizer] = useState<{
    readonly materials: readonly ComplianceMaterial[]
    readonly text: string | undefined
    readonly start: (selection: ComplianceSelection) => Promise<ComplianceSubmissionProblem | undefined>
    readonly cancel: () => void
  } | null>(null)
  const attempt = useRef<{ abort: () => void } | null>(null)
  const folderCount = materials(attachmentIds).filter(isComplianceFolderMaterial).length
  const uncertain = useIntake(state => state.uncertain)
  const draftRoute = routeComplianceDraft(draft, attachmentIds.length > 0)
  const activate = useCallback(() => {
    setSubmitProblem(null)
    setFocus(TOOL_ID)
    inputActions.setDraft(complianceDraft(draft))
    focusInput()
  }, [draft, focusInput, inputActions, setFocus])

  const chooseFolder = useCallback((files: readonly File[], picked = false): void => {
    if (!current.current.active || files.length === 0) return
    setFolderProblem(null)
    const selected = files.filter(file => (!picked && !file.webkitRelativePath) || /\.(?:jpe?g|png|webp)$/i.test(file.name))
    if (selected.length === 0) {
      setFolderProblem(t('noFolderImages'))
      return
    }
    try {
      const ids = createDrafts(selected)
      if (!inputActions.addAttachments(ids)) {
        releaseDrafts(ids)
        setFolderProblem(t('submit.attachmentsBusy'))
        return
      }
    } catch (error: unknown) {
      void error
      setFolderProblem(t('fileReadFailed'))
    }
  }, [createDrafts, inputActions, releaseDrafts, t])
  const dropFolder = useRef(chooseFolder)
  dropFolder.current = chooseFolder
  const pickFiles = useCallback(() => { pickAttachments() }, [pickAttachments])
  const openFolderPicker = useCallback(() => { folderInput.current?.click() }, [])
  const closeChip = useCallback(() => { setFocus(null) }, [setFocus])
  const closeReceived = useCallback(() => { setReceived(null) }, [])
  const loadShared = useCallback(() => {
    if (listShared === undefined) return
    void listShared().then(setReceived, () => { setReceived([]) })
  }, [listShared])

  // Dropping a folder never raises Chrome's "upload all files?" prompt (only the picker does). The shared
  // composer drop would refuse a browser directory, so while this mode is active a drop that carries one
  // is taken over here, before that handler, and expanded into files with their folder paths.
  useEffect(() => {
    if (!active) return undefined
    const onDrop = (event: DragEvent): void => {
      if (event.dataTransfer === null || !event.dataTransfer.types.includes('Files')) return
      const dropped = readDroppedFolders(event.dataTransfer.items)
      if (dropped === null) return
      event.preventDefault()
      event.stopImmediatePropagation()
      // The shared drop handler resets its drag overlay itself; with it skipped, `dragend` is its other reset.
      window.dispatchEvent(new Event('dragend'))
      dropped.then((files) => { dropFolder.current(files) }, () => { setFolderProblem(t('fileReadFailed')) })
    }
    window.addEventListener('drop', onDrop, true)
    return () => { window.removeEventListener('drop', onDrop, true) }
  }, [active, t])

  useEffect(() => registerActivation(activate), [activate, registerActivation])
  useEffect(() => {
    if (!active) attempt.current?.abort()
  }, [active])
  useEffect(() => () => { attempt.current?.abort() }, [sessionId])

  useEffect(() => registerSubmitInterceptor(async (request) => {
    if (request.composerFocus !== undefined && request.composerFocus.id !== TOOL_ID) return null
    if (!current.current.active) {
      return request.composerFocus?.id === TOOL_ID
        ? { kind: 'error', text: t('submit.modeChanged') } : null
    }
    if (attempt.current !== null) return { kind: 'error', text: t('submit.attachmentsBusy') }
    if (uncertain) {
      setSubmitProblem(t('submit.unknownOutcome'))
      return { kind: 'error' }
    }
    const review = takeReview()
    setSubmitProblem(null)
    const controller = new AbortController()
    const captured = { ...request, signal: AbortSignal.any([request.signal, controller.signal]) }
    const route = routeComplianceDraft(request.text, request.attachmentIds.length > 0)
    let settle: ((outcome: ComplianceSubmissionOutcome) => void) | undefined
    let submitting = false
    const cancel = (): void => {
      controller.abort()
      setOrganizer(null)
      if (!submitting) settle?.({ kind: 'error' })
    }
    attempt.current = { abort: cancel }
    const onAbort = (): void => { cancel() }
    request.signal.addEventListener('abort', onAbort, { once: true })
    let outcome: ComplianceSubmissionOutcome
    try {
      if (route.kind === 'materials' && request.attachmentIds.length > 0) {
        const capturedMaterials = materials(request.attachmentIds)
        if (capturedMaterials.length !== request.attachmentIds.length) outcome = { kind: 'error', text: t('uploadFailed') }
        else if (!review && capturedMaterials.every(isComplianceFolderMaterial)) {
          outcome = await submit(captured, {
            materials: capturedMaterials, groups: suggestedComplianceGroups(capturedMaterials, route.text, t('organizer.textProduct')),
          })
        } else outcome = await new Promise<ComplianceSubmissionOutcome>((resolve) => {
          settle = resolve
          setOrganizer({ materials: capturedMaterials, text: route.text, cancel,
            start: async (selection) => {
              submitting = true
              let result: ComplianceSubmissionOutcome
              try { result = await submit(captured, selection) }
              catch (error: unknown) { void error; result = { kind: 'error', text: t('operationFailed') } }
              finally { submitting = false }
              if (result.kind === 'error' && result.uncertain === true) setUncertain(true)
              if (controller.signal.aborted) { resolve(result); return undefined }
              if (result.kind === 'error') {
                return { text: result.text ?? t('operationFailed'), uncertain: result.uncertain === true }
              }
              setOrganizer(null)
              resolve(result)
              return undefined
            },
          })
        })
      } else outcome = await submit(captured)
    } catch (error: unknown) {
      void error
      outcome = { kind: 'error', text: t('operationFailed') }
    } finally {
      request.signal.removeEventListener('abort', onAbort)
      attempt.current = null
    }
    if (outcome.kind === 'error' && outcome.uncertain === true) setUncertain(true)
    if (controller.signal.aborted) return outcome.kind === 'success' || outcome.uncertain === true ? outcome : { kind: 'error' }
    if (outcome.kind === 'error') {
      setSubmitProblem(outcome.text ?? t('operationFailed'))
      return { kind: 'error' }
    }
    setFolderProblem(null)
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the ref can change while submit awaits
    if (current.current.active) setFocus(null)
    return outcome
  }), [materials, registerSubmitInterceptor, setFocus, setUncertain, submit, t, takeReview, uncertain])

  if (focusedId !== null && !active) return null

  return <>
    {organizer !== null && <MaterialOrganizer materials={organizer.materials}
      initialGroups={suggestedComplianceGroups(organizer.materials, organizer.text, t('organizer.textProduct'))}
      onStart={organizer.start} onCancel={organizer.cancel} t={t} />}
    <ModeChip focused={active}>
      <ModeChip.Segment kind="identity" label={active ? t('title') : t('composer.open')}
        icon={<IconWarningOutlineRegular size={14} />}
        {...active ? {} : { onClick: activate }}>{t('title')}</ModeChip.Segment>
      {active && <>
        <ModeChip.Segment kind="param" label={t('selectFiles')} icon={<IconPaperclipOutlineRegular size={14} />}
          onClick={pickFiles}>{t('composer.files')}</ModeChip.Segment>
        <ModeChip.Segment kind="param" label={t('selectFolder')} icon={<IconFolderOpenOutlineRegular size={14} />}
          onClick={openFolderPicker}>
          {folderCount === 0 ? t('composer.folder') : t('composer.folderCount', { count: folderCount })}
        </ModeChip.Segment>
        <ModeChip.Exit label={t('close')} onClick={closeChip} />
      </>}
    </ModeChip>
    {active && draftRoute.kind === 'links' && <span className={css.hint}>{t('composer.linkCount', { count: draftRoute.urls.length })}</span>}
    {active && <input ref={folderInput} type="file" hidden {...{ webkitdirectory: '' }}
      aria-label={t('selectFolder')} onChange={(event) => {
        chooseFolder(Array.from(event.currentTarget.files ?? []), true)
        event.currentTarget.value = ''
      }} />}
    {inbox !== undefined && <Button size="sm" onClick={loadShared}>{t('forward.received')}</Button>}
    {inbox !== undefined && received !== null && <Modal open title={t('forward.received')}
      description={t('forward.shareHint')} closeLabel={t('forward.close')} onClose={closeReceived}>
      {received.length === 0 ? <p className={css.hint}>{t('forward.receivedEmpty')}</p> : <ul className={css.forwardList}>
        {received.map(item => <ReceivedRow key={item.reportId} item={item} openShared={inbox.openShared}
          onClose={closeReceived} t={t} />)}
      </ul>}
    </Modal>}
    {(submitProblem ?? folderProblem) !== null
      && <span className={css.notice} role="status">{submitProblem ?? folderProblem}</span>}
  </>
}
