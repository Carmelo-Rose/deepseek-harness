/** Folded folder originals in the composer and durable inspection messages. */
import { useEffect, useMemo, useState } from 'react'
import {
  Button, fileSizeText, IconFolderOpenOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { DraftFileUploads } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ComplianceSubmittedFolder } from '@deepseek-ai/dsh-product-compliance/types'
import { readComplianceSubmissionFolders } from './folder-source.ts'
import { complianceFolderOrigins, complianceMaterials, isComplianceFolderMaterial, type ComplianceMaterial } from './grouping.ts'
import type { ComplianceIntakeState } from './intake-state.ts'
import css from './compliance.module.css'

/** Composer actions and Session-owned admission state. */
export interface FolderAttachmentsInjected {
  readonly requestReview: () => void
  readonly hooks: { readonly intake: ObservableSnapshot<ComplianceIntakeState> }
}

/** Folder summaries retain the ordinary rail for other material types. */
export type FolderAttachmentsProps = PropsRuntime<'conversation.input.attachments.presentation'>
  & PropsRenderFactories & PropsLocale<'productCompliance'> & InjectFace<FolderAttachmentsInjected>

/**
 * Show deferred folder originals without decoding their previews until expanded.
 * @param props - live attachments, transfer states, input actions, and localized labels.
 * @returns folder cards, optional loose attachments, and inspection controls.
 */
export function FolderAttachments({
  attachments, uploads, onRemoveAttachment, onAddFiles, canAcceptDrop, canSubmit, onRetryFile, uploadFailureText, dropLimits,
  inputActions, useInput, useIntake, requestReview, renderFactorySlot, t,
}: FolderAttachmentsProps) {
  const materials = useMemo(() => complianceMaterials(attachments), [attachments])
  const folders = useMemo(() => complianceFolderOrigins(materials), [materials])
  const loose = attachments.filter(attachment => !isComplianceFolderMaterial({ attachment, relativePath: '' }))
  const busy = useInput(state => state.phase !== 'plain')
  const uncertain = useIntake(state => state.uncertain)
  return <div className={css.folderIntake}>
    {folders.map(folder => <DraftFolder key={folder.name} name={folder.name}
      materials={materials.filter(material => folder.paths.includes(material.relativePath))}
      uploads={uploads} disabled={busy || uncertain} onRemove={onRemoveAttachment} t={t} />)}
    {loose.length > 0 && renderFactorySlot('conversation.attachments.rail', {
      attachments: loose, uploads, onRemoveAttachment, onAddFiles, canAcceptDrop, canSubmit, onRetryFile, uploadFailureText,
      ...(dropLimits === undefined ? {} : { dropLimits }),
    })}
    <div className={css.actions}>
      <Button size="sm" disabled={busy || uncertain || !canSubmit} onClick={() => { requestReview(); inputActions.submit() }}>{t('folder.adjust')}</Button>
      <Button size="sm" variant="primary" disabled={busy || uncertain || !canSubmit} onClick={() => { inputActions.submit() }}>
        {t(busy ? 'toolSubmitting' : 'folder.start')}
      </Button>
    </div>
    {uncertain && <p className={css.notice} role="alert">{t('submit.unknownOutcome')}</p>}
  </div>
}

function DraftFolder({ name, materials, uploads, disabled, onRemove, t }: {
  readonly name: string
  readonly materials: readonly ComplianceMaterial[]
  readonly uploads: DraftFileUploads
  readonly disabled: boolean
  readonly onRemove: FolderAttachmentsProps['onRemoveAttachment']
} & PropsLocale<'productCompliance'>) {
  const [expanded, setExpanded] = useState(false)
  const done = materials.filter(material => uploads[material.attachment.id]?.status === 'ready').length
  const uploading = materials.some(material => uploads[material.attachment.id]?.status === 'uploading')
  const failed = materials.some(material => uploads[material.attachment.id]?.status === 'error')
  return <section className={css.folderCard}>
    <FolderSummary name={name} count={materials.length}
      bytes={materials.reduce((total, material) => total + material.attachment.file.size, 0)}
      expanded={expanded} onToggle={() => { setExpanded(value => !value) }} disabled={disabled}
      onRemove={() => { for (const material of materials) onRemove(material.attachment.id) }} t={t} />
    {uploading && <p className={css.folderProgress} role="status">{t('folder.uploading', { done, total: materials.length })}</p>}
    {failed && <p className={css.notice} role="alert">{t('uploadFailed')}</p>}
    {expanded && <ul className={css.folderMaterials}>{materials.map(material => <li key={material.attachment.id}>
      <LocalFolderImage file={material.attachment.file} />
      <span className={css.materialName}>{material.relativePath}</span>
    </li>)}</ul>}
  </section>
}

function LocalFolderImage({ file }: { readonly file: File }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => { URL.revokeObjectURL(next) }
  }, [file])
  return url === undefined ? null : <img src={url} alt="" className={css.materialThumb} loading="lazy" />
}

/** Shared folder summary; expansion remains local to each occurrence. */
function FolderSummary({ name, count, bytes, expanded, onToggle, onRemove, disabled = false, t }: {
  readonly name: string
  readonly count: number
  readonly bytes: number
  readonly expanded: boolean
  readonly onToggle: () => void
  readonly onRemove?: () => void
  readonly disabled?: boolean
} & PropsLocale<'productCompliance'>) {
  return <div className={css.folderHeading}>
    <IconFolderOpenOutlineRegular size={20} />
    <div className={css.folderDescription}><span className={css.folderName}>{name}</span>
      <span className={css.folderMeta}>{t('folder.summary', { count, size: fileSizeText(bytes) })}</span></div>
    <div className={css.actions}>
      <Button size="sm" aria-expanded={expanded} onClick={onToggle}>{t(expanded ? 'folder.hide' : 'folder.view')}</Button>
      {onRemove !== undefined && <Button size="sm" disabled={disabled} onClick={onRemove}>{t('folder.remove')}</Button>}
    </div>
  </div>
}

/**
 * Fold source-identified folders while retaining every original message attachment.
 * @param props - durable source, ordered attachment occurrences, and authorized image loading.
 * @returns folder cards plus the ordinary presenter for ungrouped attachments.
 */
export function SubmittedFolderAttachments({ source, attachments, loadImage, renderFactorySlot, t }:
PropsRuntime<'conversation.chat.user.attachments'> & PropsRenderFactories & PropsLocale<'productCompliance'>) {
  const folders = readComplianceSubmissionFolders(source) ?? []
  const memberIndices = new Set(folders.flatMap(folder => folder.materials.map(material => material.contentIndex)))
  const loose = attachments.filter(attachment => attachment.contentIndex === undefined || !memberIndices.has(attachment.contentIndex))
  return <div className={css.submittedFolders}>
    {folders.map((folder, index) => <SubmittedFolder key={`${index}:${folder.name}`} folder={folder}
      source={source} attachments={attachments} loadImage={loadImage} renderFactorySlot={renderFactorySlot} t={t} />)}
    {loose.length > 0 && renderFactorySlot('conversation.chat.user.attachments.default', { source, attachments: loose, loadImage })}
  </div>
}

function SubmittedFolder({ folder, source, attachments, loadImage, renderFactorySlot, t }: {
  readonly folder: ComplianceSubmittedFolder
} & Pick<PropsRuntime<'conversation.chat.user.attachments'>, 'source' | 'attachments' | 'loadImage'>
& PropsRenderFactories & PropsLocale<'productCompliance'>) {
  const [expanded, setExpanded] = useState(false)
  const indices = new Set(folder.materials.map(material => material.contentIndex))
  const members = attachments.filter(attachment => attachment.contentIndex !== undefined && indices.has(attachment.contentIndex))
  return <section className={css.folderCard}>
    <FolderSummary name={folder.name} count={folder.materials.length} bytes={folder.bytes}
      expanded={expanded} onToggle={() => { setExpanded(value => !value) }} t={t} />
    {expanded && renderFactorySlot('conversation.chat.user.attachments.default', { source, attachments: members, loadImage })}
  </section>
}
