import type {
  ComposerAttachment, ComposerFileAttachment, ComposerImageAttachment,
} from '@deepseek-ai/dsh-client-ui-conversation/client'

/** The two attachments required by the hat reference-remake template. */
export interface HatRemakeAttachments {
  readonly productImage: ComposerImageAttachment
  readonly sourceVideo: ComposerFileAttachment
}

/** A user-correctable attachment issue for the hat template. */
export type HatRemakeAttachmentError = 'roles' | 'videoType'

/** The accepted attachment pair or the reason the current pair is invalid. */
export type HatRemakeAttachmentSelection =
  | { readonly ok: true; readonly value: HatRemakeAttachments }
  | { readonly ok: false; readonly error: HatRemakeAttachmentError }

const VIDEO_FILE_EXTENSION = /\.(?:3gp|avi|m4v|mkv|mov|mp4|mpeg|mpg|ogv|webm)$/iu

/**
 * Assign the composer attachments to the product image and source-video roles.
 * @param attachments - ordered attachments on the current composer request.
 * @returns the one image and one video, or an attachment error.
 */
export function hatRemakeAttachments(
  attachments: readonly ComposerAttachment[],
): HatRemakeAttachmentSelection {
  const images = attachments.filter((item): item is ComposerImageAttachment => item.kind === 'image')
  const files = attachments.filter((item): item is ComposerFileAttachment => item.kind === 'file')
  if (attachments.length !== 2 || images.length !== 1 || files.length !== 1) {
    return { ok: false, error: 'roles' }
  }
  const sourceVideo = files[0]
  if (sourceVideo === undefined || !isVideoFile(sourceVideo.file.type, sourceVideo.file.name)) {
    return { ok: false, error: 'videoType' }
  }
  const productImage = images[0]
  if (productImage === undefined) return { ok: false, error: 'roles' }
  return { ok: true, value: { productImage, sourceVideo } }
}

/**
 * Check browser file metadata when a declared video MIME type is unavailable.
 * @param mediaType - browser-declared MIME type.
 * @param name - uploaded file name.
 * @returns whether either metadata field identifies a supported video file.
 */
function isVideoFile(mediaType: string, name: string): boolean {
  return mediaType.toLowerCase().startsWith('video/') || VIDEO_FILE_EXTENSION.test(name)
}
