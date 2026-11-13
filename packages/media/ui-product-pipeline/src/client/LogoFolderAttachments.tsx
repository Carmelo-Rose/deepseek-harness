/** Collapsed folder originals for logo removal. There is no grouping preview. */
import { useEffect, useMemo, useState } from 'react'
import { Button, fileSizeText, IconFolderOpenOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { isLogoRemovalDraft } from './logo-api.ts'
import { isLogoImage, logoFolders, logoRelativePath, type LogoMaterial } from './logo-files.ts'
import css from './logo.module.css'

/** Composer attachment rail for logo-removal folder drafts. */
export type LogoFolderAttachmentsProps = PropsRuntime<'conversation.input.attachments.presentation'>
  & PropsRenderFactories & PropsLocale<'productPipeline'> & { readonly matched: true }

/**
 * Show each picked folder as one collapsed card. Other drafts stay on the ordinary rail.
 * @param props - live attachments and the ordinary rail for anything this chip does not own.
 * @returns folder cards, and the ordinary rail when other drafts are present.
 */
export function LogoFolderAttachments({
  attachments, uploads, onRemoveAttachment, onAddFiles, canAcceptDrop, canSubmit, onRetryFile,
  uploadFailureText, dropLimits, renderFactorySlot, useInput, t,
}: LogoFolderAttachmentsProps) {
  const materials = useMemo(() => attachments.flatMap((attachment): LogoMaterial[] => {
    if (attachment.kind !== 'file' || !isLogoRemovalDraft(attachment.file) || !isLogoImage(attachment.file)) return []
    return [{ id: attachment.id, file: attachment.file, relativePath: logoRelativePath(attachment.file) }]
  }), [attachments])
  const folders = useMemo(() => logoFolders(materials), [materials])
  const loose = attachments.filter(attachment => attachment.kind !== 'file' || !isLogoRemovalDraft(attachment.file))
  const busy = useInput(state => state.phase !== 'plain')
  return <div className={css.folders}>
    {folders.map(folder => <FolderCard key={folder.name} name={folder.name} materials={folder.materials}
      disabled={busy} onRemove={onRemoveAttachment} t={t} />)}
    {loose.length > 0 && renderFactorySlot('conversation.attachments.rail', {
      attachments: loose, uploads, onRemoveAttachment, onAddFiles, canAcceptDrop, canSubmit, onRetryFile,
      uploadFailureText, ...(dropLimits === undefined ? {} : { dropLimits }),
    })}
  </div>
}

function FolderCard({ name, materials, disabled, onRemove, t }: {
  readonly name: string
  readonly materials: readonly LogoMaterial[]
  readonly disabled: boolean
  readonly onRemove: LogoFolderAttachmentsProps['onRemoveAttachment']
} & PropsLocale<'productPipeline'>) {
  const [expanded, setExpanded] = useState(false)
  const bytes = materials.reduce((total, material) => total + material.file.size, 0)
  return <section className={css.folderCard}>
    <div className={css.folderHeading}>
      <IconFolderOpenOutlineRegular size={20} />
      <div>
        <div className={css.folderName}>{name}</div>
        <div className={css.folderMeta}>{t('logo.folder.summary', { count: materials.length, size: fileSizeText(bytes) })}</div>
      </div>
      <div className={css.actions}>
        <Button size="sm" aria-expanded={expanded} onClick={() => { setExpanded(value => !value) }}>
          {t(expanded ? 'logo.folder.hide' : 'logo.folder.view')}
        </Button>
        <Button size="sm" disabled={disabled} onClick={() => { for (const material of materials) onRemove(material.id) }}>
          {t('logo.folder.remove')}
        </Button>
      </div>
    </div>
    {expanded && <ul className={css.folderFiles}>{materials.map(material => <li key={material.id} className={css.folderFile}>
      <FolderThumb file={material.file} />
      <span className={css.fileName}>{material.relativePath}</span>
    </li>)}</ul>}
  </section>
}

function FolderThumb({ file }: { readonly file: File }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => { URL.revokeObjectURL(next) }
  }, [file])
  return url === undefined ? null : <img src={url} alt="" className={css.thumb} />
}
