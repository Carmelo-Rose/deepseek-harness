/**
 * Shared continue-create handoff used by the generate_image toolview and the
 * Image2 job/split cards: attach full-resolution drafts, then focus Image2.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { IMAGE2_TOOL_ID } from '../src/client/constants.ts'
import {
  attachImageAsReference, attachImagesAsReferences, focusImage2Composer, useImageForVideo, useImagesAsReferences,
} from '../src/client/reference-handoff.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const SID = 's1' as SessionId

const ref = (id: string, mediaType: ImageAttachmentRef['mediaType'] = 'image/png'): ImageAttachmentRef => ({
  attachmentId: id as ImageAttachmentRef['attachmentId'],
  mediaType,
  bytes: 3,
  width: 64,
  height: 64,
  name: `${id}.png`,
})

function makeCtx(over: {
  resolveImage?: ReturnType<typeof vi.fn>
  createDrafts?: ReturnType<typeof vi.fn>
  addAttachments?: ReturnType<typeof vi.fn>
  releaseDraftAttachments?: ReturnType<typeof vi.fn>
  setFocus?: ReturnType<typeof vi.fn>
  scope?: ReturnType<typeof vi.fn>
} = {}) {
  const resolveImage = over.resolveImage ?? vi.fn(async () => 'blob:original')
  const createDrafts = over.createDrafts ?? vi.fn(() => [{ kind: 'image', id: 'd1' }])
  const addAttachments = over.addAttachments ?? vi.fn(() => true)
  const releaseDraftAttachments = over.releaseDraftAttachments ?? vi.fn()
  const setFocus = over.setFocus ?? vi.fn()
  const scope = over.scope ?? vi.fn(() => ({}))
  return {
    ctx: {
      conversation: {
        resolveImage,
        createDrafts,
        releaseDraftAttachments,
        input: { for: () => ({ addAttachments }) },
        toolFocus: { set: setFocus },
        composerToolRoster: () => ({
          getSnapshot: () => [{ id: 'generate-video', label: '视频生成' }],
          subscribe: () => () => undefined,
        }),
      },
      sessions: { scope },
    } as never,
    resolveImage,
    createDrafts,
    addAttachments,
    releaseDraftAttachments,
    setFocus,
    scope,
  }
}

describe('reference-handoff', () => {
  it('attaches full-resolution drafts named from the media type', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
    })))
    const { ctx, resolveImage, createDrafts, addAttachments } = makeCtx({
      createDrafts: vi.fn(() => [{ kind: 'image', id: 'jpeg-draft' }]),
    })
    await attachImagesAsReferences(ctx, SID, [ref('sha256:j', 'image/jpeg')])
    expect(resolveImage).toHaveBeenCalledWith(SID, expect.objectContaining({ attachmentId: 'sha256:j' }), 'original')
    expect(createDrafts).toHaveBeenCalledOnce()
    const files = createDrafts.mock.calls[0]?.[1] as File[]
    expect(files[0]?.name).toBe('sha256:j.png')
    expect(files[0]?.type).toBe('image/jpeg')
    expect(addAttachments).toHaveBeenCalledWith(['jpeg-draft'])
  })

  it('releases drafts when the rail rejects them and no-ops without a session scope', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      blob: async () => new Blob([new Uint8Array([9])], { type: 'image/png' }),
    })))
    const rejected = makeCtx({
      addAttachments: vi.fn(() => false),
      createDrafts: vi.fn(() => [{ kind: 'image', id: 'd-reject' }]),
    })
    await attachImagesAsReferences(rejected.ctx, SID, [ref('sha256:r')])
    expect(rejected.releaseDraftAttachments).toHaveBeenCalledWith([{ kind: 'image', id: 'd-reject' }])

    const missing = makeCtx({ scope: vi.fn(() => undefined) })
    await attachImagesAsReferences(missing.ctx, SID, [ref('sha256:gone')])
    expect(missing.createDrafts).not.toHaveBeenCalled()
  })

  it('focuses Image2 and combines attach + focus for continue-create', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      blob: async () => new Blob([new Uint8Array([4])], { type: 'image/png' }),
    })))
    const { ctx, setFocus, addAttachments } = makeCtx()
    focusImage2Composer(ctx, SID)
    expect(setFocus).toHaveBeenCalledWith(SID, IMAGE2_TOOL_ID, { hidesModelSeat: true, studioLayout: true })
    await useImagesAsReferences(ctx, SID, [ref('sha256:c')])
    expect(addAttachments).toHaveBeenCalled()
    expect(setFocus).toHaveBeenCalledTimes(2)

    await useImageForVideo(ctx, SID, ref('sha256:v'))
    expect(setFocus).toHaveBeenLastCalledWith(SID, 'generate-video', { hidesModelSeat: true, studioLayout: true })

    const withoutVideo = {
      conversation: {
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      },
    } as never
    await useImageForVideo(withoutVideo, SID, ref('sha256:v2'))
  })

  it('rejects one reference the rail cannot take, and a missing session', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      blob: async () => new Blob([new Uint8Array([7])], { type: 'image/png' }),
    })))
    const rejected = makeCtx({
      addAttachments: vi.fn(() => false),
      createDrafts: vi.fn(() => [{ kind: 'image', id: 'd-one' }]),
    })
    await expect(attachImageAsReference(rejected.ctx, SID, ref('sha256:one'))).rejects.toThrow(/not admitted/u)
    expect(rejected.releaseDraftAttachments).toHaveBeenCalledWith([{ kind: 'image', id: 'd-one' }])

    const unnamed = makeCtx({
      createDrafts: vi.fn(() => [{ kind: 'text', id: 'not-image' }]),
    })
    await expect(attachImageAsReference(unnamed.ctx, SID, ref('sha256:text'))).rejects.toThrow(/not admitted/u)

    const missing = makeCtx({ scope: vi.fn(() => undefined) })
    await expect(attachImageAsReference(missing.ctx, SID, ref('sha256:gone'))).rejects.toThrow(/session scope is gone/u)

    const broken = makeCtx({ resolveImage: vi.fn(async () => { throw new Error('deleted') }) })
    await expect(attachImageAsReference(broken.ctx, SID, ref('sha256:deleted'))).rejects.toThrow('deleted')
  })
})
