/** Attachment double for provider-boundary video tests. */
import { AttachmentId, AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type {
  FileAttachmentRef, ImageAttachmentRef, SaveFileStreamAttachment, SaveImageAttachment, StoredImageAttachment,
} from '@deepseek-ai/dsh-attachment'

/** In-memory MP4 collector; vendor networking is supplied by each test. */
export class TestAttachments extends AttachmentStore {
  readonly imageLimits = {
    maxImageBytes: 1_000_000,
    maxImagesPerMessage: 9,
    maxMessageImageBytes: 9_000_000,
    maxImagePixels: 1_000_000,
    maxImageDimension: 1_000,
    mediaTypes: ['image/png'] as const,
  }

  saved?: Uint8Array

  validateImage(_input: SaveImageAttachment): Promise<void> { return Promise.resolve() }
  saveImage(_input: SaveImageAttachment): Promise<ImageAttachmentRef> { return Promise.reject(new Error('unused')) }
  readImage(_ref: ImageAttachmentRef): Promise<StoredImageAttachment> { return Promise.reject(new Error('unused')) }

  override async saveFileStream(input: SaveFileStreamAttachment): Promise<FileAttachmentRef> {
    const chunks: Uint8Array[] = []
    for await (const chunk of input.data) chunks.push(chunk)
    const bytes = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
    const data = new Uint8Array(bytes)
    let offset = 0
    for (const chunk of chunks) {
      data.set(chunk, offset)
      offset += chunk.byteLength
    }
    this.saved = data
    return { attachmentId: AttachmentId('video-id'), name: input.name ?? 'video.mp4', bytes }
  }
}
