import { describe, expect, it } from 'vitest'
import type { ComposerAttachment, DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ClientSessionContext, InputTriggerPick } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  GENERATE_VIDEO_REFERENCE_SOURCE, citedReferenceVideo, createVideoReferenceSource,
} from '../src/client/video-reference-source.ts'

const session: ClientSessionContext = { sessionId: SessionId('video-mention') }

function file(id: string, name: string): ComposerAttachment {
  return { kind: 'file', id: id as DraftAttachmentId, file: new File(['v'], name, { type: 'video/mp4' }) }
}

function image(id: string): ComposerAttachment {
  return { kind: 'image', id: id as DraftAttachmentId, file: new File(['i'], 'still.png', { type: 'image/png' }), previewUrl: 'blob:still' }
}

function source(attachments: readonly ComposerAttachment[], focused = true, kind: 'video' | 'image' = 'video') {
  return createVideoReferenceSource({
    focused: () => focused,
    attachments: () => attachments,
    attachment: id => attachments.find(item => String(item.id) === id),
    group: () => '视频参考',
    hint: () => '作为 Wan 的参考视频',
    missing: () => '引用的参考视频已不在附件中',
  }, kind)
}

const request = { query: '', quoted: false, position: 'inline' as const, drilled: false, signal: new AbortController().signal }

describe('video reference mentions', () => {
  it('lists only attached MP4 files while video generation is focused', async () => {
    const clip = file('clip', '围巾测试1.mp4')
    const rows = await source([clip, image('still'), file('notes', 'notes.txt')]).candidates(session, request)
    expect(rows).toEqual([{
      name: '围巾测试1.mp4', section: '视频参考', description: '作为 Wan 的参考视频', icon: 'file', value: 'clip',
    }])
    expect(await source([clip], false).candidates(session, request)).toEqual([])
    expect(await source([clip]).candidates(session, { ...request, query: '帽子' })).toEqual([])
  })

  it('picks an image independently of the attached MP4', async () => {
    const attachments = [file('clip', 'clip.mp4'), image('still')]
    const images = source(attachments, true, 'image')
    expect(await images.candidates(session, { ...request, query: 'STILL' })).toMatchObject([
      { name: 'still.png', thumbnailUrl: 'blob:still', value: 'still' },
    ])
    expect(await source(attachments, false, 'image').candidates(session, request)).toEqual([])
    expect(images.name).not.toBe(GENERATE_VIDEO_REFERENCE_SOURCE)
    expect(images.onPick({
      candidate: { name: 'still.png', value: 'still' },
      session, position: 'inline', via: 'menu', action: 'pick', span: { start: 0, end: 1, draftRev: 0 },
    })).toMatchObject({ insert: { source: images.name, ref: 'still', clipboardText: '@still.png' } })
    await expect(images.codec?.serialize('still', request.signal)).resolves.toBe('@still.png')
    await expect(images.codec?.serialize('clip', request.signal)).rejects.toThrow()
  })

  it('inserts the picked file as a video-reference chip', () => {
    const clip = file('clip', '围巾测试1.mp4')
    const registered = source([clip])
    const pick = registered.onPick({
      candidate: { name: '围巾测试1.mp4', value: 'clip' },
      session, position: 'inline', via: 'menu', action: 'pick', span: { start: 0, end: 1, draftRev: 0 },
    } satisfies InputTriggerPick)
    expect(pick).toEqual({
      insert: {
        source: GENERATE_VIDEO_REFERENCE_SOURCE, ref: 'clip', label: '围巾测试1.mp4',
        appearance: 'file', clipboardText: '@围巾测试1.mp4',
      },
    })
    expect(registered.onPick({
      candidate: { name: 'missing', value: 'gone' },
      session, position: 'inline', via: 'menu', action: 'pick', span: { start: 0, end: 1, draftRev: 0 },
    })).toBeUndefined()
  })

  it('serializes a live MP4 and refuses a missing citation', async () => {
    const clip = file('clip', '围巾测试1.mp4')
    const registered = source([clip])
    await expect(registered.codec?.serialize('clip', request.signal)).resolves.toBe('@围巾测试1.mp4')
    await expect(registered.codec?.serialize('gone', request.signal)).rejects.toThrow('引用的参考视频已不在附件中')
    expect(registered.codec?.clipboardText('clip')).toBe('@围巾测试1.mp4')
  })

  it('accepts the cited MP4, the only attached MP4, and refuses extras', () => {
    const clip = file('clip', 'a.mp4')
    const other = file('other', 'b.mp4')
    const still = image('still')
    expect(citedReferenceVideo([still, clip], [{ ref: 'clip' }])).toEqual({ ok: true, id: clip.id })
    expect(citedReferenceVideo([still, clip], [])).toEqual({ ok: true, id: clip.id })
    expect(citedReferenceVideo([clip, other], [{ ref: 'clip' }])).toEqual({ ok: false, reason: 'extra' })
    expect(citedReferenceVideo([still], [{ ref: 'clip' }])).toEqual({ ok: false, reason: 'missing' })
    expect(citedReferenceVideo([clip, other], [])).toEqual({ ok: false, reason: 'required' })
    expect(citedReferenceVideo([clip], [{ ref: 'clip' }, { ref: 'clip' }])).toEqual({ ok: false, reason: 'extra' })
  })
})
