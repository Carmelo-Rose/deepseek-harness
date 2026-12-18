/** Default ordered attachment list used by user messages and source-specific presenters. */
import { Fragment } from 'react'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { fileExtension, FileTypeIcon, fileSizeText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './MessageItem.module.css'

/**
 * Render the supplied user attachments without interpreting their message source.
 * @param props - ordered attachments and the authorized image loader.
 * @returns the shared image and file list, or nothing for an empty subset.
 */
export function UserAttachments({ attachments, loadImage, renderSlot }:
FactoryComponentPropsOf<'conversation.chat.user.attachments.default'>) {
  if (attachments.length === 0) return null
  return <div className={css.attachmentRow} data-message-attachments>
    {attachments.map((attachment, index) => attachment.type === 'image'
      ? <Fragment key={`image:${index}`}>
        {renderSlot('conversation.chat.user.images', {
          images: [attachment.image], loadImage, align: 'end', compact: attachments.length > 1,
        })}
      </Fragment>
      : <span key={`file:${index}`} className={css.fileCard} title={attachment.file.name}>
        <FileTypeIcon path={attachment.file.name} className={css.fileIcon} />
        <span className={css.fileContent}>
          <span className={css.fileName}>{attachment.file.name}</span>
          <span className={css.fileMeta}>
            {[fileExtension(attachment.file.name).toUpperCase().slice(0, 8), fileSizeText(attachment.file.bytes)]
              .filter(Boolean).join(' ')}
          </span>
        </span>
      </span>)}
  </div>
}
