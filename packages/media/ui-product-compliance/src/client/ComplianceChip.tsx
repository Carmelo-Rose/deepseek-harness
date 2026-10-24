/** Direct product-compliance mode over the shared composer and attachment rail. */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconFolderOpenOutlineRegular, IconPaperclipOutlineRegular, IconWarningOutlineRegular, ModeChip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {
  ComposerSubmitInterceptor, DraftAttachmentId, SubmitOutcome,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { complianceDraft, COMPLIANCE_USER_PROMPT_PREFIX } from './prompt.ts'
import css from './compliance.module.css'

const TOOL_ID = 'product-compliance'

/** Plain, Session-bound actions injected into the composer entry. */
export interface ComplianceChipInjected {
  readonly setFocus: (id: string | null) => void
  readonly focusInput: () => void
  readonly registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  readonly submit: (request: Parameters<ComposerSubmitInterceptor>[0]) => Promise<SubmitOutcome>
  readonly createDrafts: (files: readonly File[]) => readonly DraftAttachmentId[]
  readonly releaseDrafts: (ids: readonly DraftAttachmentId[]) => void
  readonly hooks: { readonly toolFocus: ObservableSnapshot<string | null> }
}

/** Framework-owned composer seats plus the compliance actions. */
export type ComplianceChipProps = PropsRuntime<'conversation.input.left'>
  & PropsLocale<'productCompliance'> & InjectFace<ComplianceChipInjected>

/**
 * Route text, links, screenshots, ordinary files, ZIP files, and one folder through direct inspection.
 * @param props - composer scope, focus source, and Session-bound inspection callbacks.
 * @returns the standard mode chip and its hidden folder picker.
 */
export function ComplianceChip({
  inputActions, useInput, pickAttachments, setFocus, focusInput, registerSubmitInterceptor,
  submit, createDrafts, releaseDrafts, useToolFocus, registerActivation, t,
}: ComplianceChipProps) {
  const focusedId = useToolFocus(value => value)
  const active = focusedId === TOOL_ID
  const draft = useInput(value => value.draft)
  const attachmentIds = useInput(value => value.attachmentIds)
  const current = useRef({ active, draft })
  current.current = { active, draft }
  const folderInput = useRef<HTMLInputElement | null>(null)
  const [folderIds, setFolderIds] = useState<readonly DraftAttachmentId[]>([])
  const [folderProblem, setFolderProblem] = useState<string | null>(null)
  const [submitProblem, setSubmitProblem] = useState<string | null>(null)
  const folderCount = attachmentIds.filter(id => folderIds.includes(id)).length
  const activate = useCallback(() => {
    setSubmitProblem(null)
    setFocus(TOOL_ID)
    inputActions.setDraft(complianceDraft(draft))
    focusInput()
  }, [draft, focusInput, inputActions, setFocus])

  useEffect(() => registerActivation(activate), [activate, registerActivation])

  useEffect(() => registerSubmitInterceptor(async (request) => {
    if (request.composerFocus !== undefined && request.composerFocus.id !== TOOL_ID) return null
    if (!current.current.active) {
      return request.composerFocus?.id === TOOL_ID
        ? { kind: 'error', text: t('submit.modeChanged') } : null
    }
    setSubmitProblem(null)
    const outcome = await submit(request)
    if (outcome.kind === 'error') {
      setSubmitProblem(outcome.text ?? t('operationFailed'))
      return { kind: 'error' }
    }
    const sent = new Set(request.attachmentIds)
    setFolderIds(ids => ids.filter(id => !sent.has(id)))
    setFolderProblem(null)
    if (current.current.draft === '') inputActions.setDraft(COMPLIANCE_USER_PROMPT_PREFIX)
    return outcome
  }), [inputActions, registerSubmitInterceptor, submit, t])

  if (focusedId !== null && !active) return null

  const chooseFolder = (files: FileList | null): void => {
    if (files === null || files.length === 0) return
    setFolderProblem(null)
    try {
      const ids = createDrafts(Array.from(files))
      if (!inputActions.addAttachments(ids)) {
        releaseDrafts(ids)
        setFolderProblem(t('submit.attachmentsBusy'))
        return
      }
      setFolderIds(previous => [...previous, ...ids])
    } catch (error: unknown) {
      void error
      setFolderProblem(t('fileReadFailed'))
    }
  }

  return <>
    <ModeChip focused={active}>
      <ModeChip.Segment kind="identity" label={active ? t('title') : t('composer.open')}
        icon={<IconWarningOutlineRegular size={16} />}
        {...active ? {} : { tag: t('chip.beta'), onClick: activate }}>{t('title')}</ModeChip.Segment>
      {active && <>
        <ModeChip.Segment kind="param" label={t('selectFiles')} icon={<IconPaperclipOutlineRegular size={14} />}
          onClick={() => { pickAttachments() }}>{t('composer.files')}</ModeChip.Segment>
        <ModeChip.Segment kind="param" label={t('selectFolder')} icon={<IconFolderOpenOutlineRegular size={14} />}
          onClick={() => { folderInput.current?.click() }}>
          {folderCount === 0 ? t('composer.folder') : t('composer.folderCount', { count: folderCount })}
        </ModeChip.Segment>
        <ModeChip.Exit label={t('close')} onClick={() => { setFocus(null) }} />
      </>}
    </ModeChip>
    {active && <input ref={folderInput} type="file" multiple hidden {...{ webkitdirectory: '' }}
      aria-label={t('selectFolder')} onChange={(event) => {
        chooseFolder(event.currentTarget.files)
        event.currentTarget.value = ''
      }} />}
    {(submitProblem ?? folderProblem) !== null
      && <span className={css.notice} role="status">{submitProblem ?? folderProblem}</span>}
  </>
}
