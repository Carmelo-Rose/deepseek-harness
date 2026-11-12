import { describe, expect, it } from 'vitest'
import type { ComposerAttachment, ComposerFileAttachment, ComposerImageAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { hatRemakeAttachments } from '../src/client/hat-remake.ts'

const image: ComposerImageAttachment = {
  kind: 'image', id: 'product' as ComposerImageAttachment['id'],
  file: {} as File, previewUrl: 'blob:product',
}
const video: ComposerFileAttachment = {
  kind: 'file', id: 'source' as ComposerFileAttachment['id'],
  file: { name: 'reference.mp4', type: 'application/octet-stream' } as File,
}

describe('hat remake attachments', () => {
  it('assigns exactly one product image and one video by MIME type or extension', () => {
    expect(hatRemakeAttachments([image, video])).toEqual({ ok: true, value: { productImage: image, sourceVideo: video } })
    expect(hatRemakeAttachments([image, { ...video, file: { name: 'reference', type: 'video/webm' } as File }]))
      .toMatchObject({ ok: true })
  })

  it('rejects missing, extra, or non-video attachments with user-correctable errors', () => {
    const textFile: ComposerFileAttachment = {
      ...video, file: { name: 'notes.txt', type: 'text/plain' } as File,
    }
    expect(hatRemakeAttachments([image])).toEqual({ ok: false, error: 'roles' })
    expect(hatRemakeAttachments([image, video, image])).toEqual({ ok: false, error: 'roles' })
    expect(hatRemakeAttachments([image, textFile] as readonly ComposerAttachment[])).toEqual({ ok: false, error: 'videoType' })
  })
})
