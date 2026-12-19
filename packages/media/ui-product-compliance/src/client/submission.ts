/** Direct composer submission without an ordinary chat-model turn. */

import type {
  ComposerAttachment, ComposerFileAttachment, ComposerSubmitRequest, DraftAttachmentId,
  SubmitAttachment, SubmitOutcome,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComplianceUpload } from '@deepseek-ai/dsh-product-compliance/types'
import type { ComplianceApi } from './api.ts'
import { ComplianceActionError } from './api.ts'
import { complianceFileProblem } from './files.ts'
import { complianceFolderOrigins, complianceMaterials, type ComplianceSelection } from './grouping.ts'
import { complianceSource, routeComplianceDraft } from './prompt.ts'

/** A transport failure during admission cannot establish whether the Host saved a report. */
export type ComplianceSubmissionOutcome = SubmitOutcome & { readonly uncertain?: boolean }

/** Organizer feedback keeps the admission uncertainty separate from translated copy. */
export interface ComplianceSubmissionProblem { readonly text: string; readonly uncertain: boolean }

/** Runtime-owned services needed by one direct submission. */
export interface ComplianceSubmissionActions {
  readonly api: ComplianceApi
  readonly resolveAttachments: (ids: readonly DraftAttachmentId[]) => readonly ComposerAttachment[]
  readonly serializeAttachments: (
    ids: readonly DraftAttachmentId[], signal?: AbortSignal,
  ) => Promise<{ readonly attachments: readonly SubmitAttachment[] }>
  readonly releaseAttachment: (id: DraftAttachmentId) => void
  readonly t: TranslateNS<'productCompliance'>
}

function isFileAttachment(attachment: ComposerAttachment): attachment is ComposerFileAttachment {
  return attachment.kind === 'file'
}

/**
 * Validate, authorize, and start one product inspection from a captured composer send.
 * @param request - immutable direct-submit attempt captured by the composer.
 * @param actions - Session-bound upload, Host, navigation, and attachment actions.
 * @param selection - operator-confirmed products over the captured upload paths.
 * @returns a settled composer outcome; failures retain the captured draft and attachments.
 */
export async function submitCompliance(
  request: ComposerSubmitRequest,
  actions: ComplianceSubmissionActions,
  selection?: ComplianceSelection,
): Promise<ComplianceSubmissionOutcome> {
  const route = routeComplianceDraft(request.text, request.attachmentIds.length > 0)
  if (route.kind === 'empty') return { kind: 'error', text: actions.t('submit.addContent') }

  const attachments = selection?.materials.map(material => material.attachment) ?? actions.resolveAttachments(request.attachmentIds)
  if (attachments.length !== request.attachmentIds.length) {
    return { kind: 'error', text: actions.t('uploadFailed') }
  }

  let starting = false
  try {
    const { limits } = await actions.api.capabilities(request.sessionId, request.signal)
    if (route.kind === 'links' && route.urls.length > limits.maxProducts) {
      return { kind: 'error', text: actions.t('submit.tooManyLinks', { count: limits.maxProducts }) }
    }
    if (request.text.length > limits.maxTextCharacters) {
      return { kind: 'error', text: actions.t('submit.textTooLong', { count: limits.maxTextCharacters }) }
    }

    if (selection !== undefined && selection.groups.length > limits.maxProducts) {
      return { kind: 'error', text: actions.t('organizer.tooMany', { count: limits.maxProducts }) }
    }
    const capturedMaterials = selection?.materials ?? complianceMaterials(attachments)
    const files = capturedMaterials
      .map(material => ({ file: material.attachment.file, relativePath: material.relativePath }))
    const problem = complianceFileProblem(files, limits)
    if (problem !== undefined) {
      let problemKey: 'fileDuplicate' | 'tooManyFiles' | 'tooLarge'
      if (problem === 'duplicate') problemKey = 'fileDuplicate'
      else if (problem === 'files') problemKey = 'tooManyFiles'
      else problemKey = 'tooLarge'
      return { kind: 'error', text: actions.t(problemKey) }
    }

    const ordinary = attachments.filter(isFileAttachment)
    let serialized: { readonly attachments: readonly SubmitAttachment[] }
    try {
      serialized = ordinary.length === 0
        ? { attachments: [] }
        : await actions.serializeAttachments(ordinary.map(attachment => attachment.id), request.signal)
    } catch (error: unknown) {
      void error
      return { kind: 'error', text: actions.t('uploadFailed') }
    }
    const uploads: ComplianceUpload[] = []
    let ordinaryIndex = 0
    for (let index = 0; index < attachments.length; index += 1) {
      const attachment = attachments[index]
      const file = files[index]
      if (attachment === undefined || file === undefined) continue
      if (attachment.kind === 'image') {
        uploads.push(await actions.api.upload(request.sessionId, attachment.file, file.relativePath, request.signal))
        continue
      }
      const serializedAttachment = serialized.attachments[ordinaryIndex]
      ordinaryIndex += 1
      if (serializedAttachment?.type !== 'file') return { kind: 'error', text: actions.t('uploadFailed') }
      uploads.push({
        receiptId: serializedAttachment.receiptId as ComplianceUpload['receiptId'],
        relativePath: file.relativePath,
      })
    }

    request.signal.throwIfAborted()
    starting = true
    const folderOrigins = complianceFolderOrigins(capturedMaterials)
    await actions.api.start(request.sessionId, {
      source: selection === undefined ? complianceSource(route, uploads)
        : { kind: 'materials', grouping: 'single', files: uploads, groups: selection.groups }, userText: request.text,
      ...(folderOrigins.length === 0 ? {} : { folderOrigins }),
    }, request.signal)
    for (const id of request.attachmentIds) actions.releaseAttachment(id)
    // The conversation card names the problems; the report opens only when the operator asks for it.
    return { kind: 'success' }
  } catch (error: unknown) {
    const uncertain = starting && !(error instanceof ComplianceActionError)
    let text: string
    if (error instanceof ComplianceActionError) text = error.message
    else if (uncertain) text = actions.t('submit.unknownOutcome')
    else text = actions.t('operationFailed')
    return { kind: 'error', ...(uncertain ? { uncertain: true } : {}), text }
  }
}
