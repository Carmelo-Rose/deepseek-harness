/**
 * The `@` source for an image or MP4 already attached to the video composer.
 * It stays empty unless video generation is the focused tool, so ordinary
 * chat and Image2 mentions are unchanged.
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerAttachment, DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource, PickOutcome } from '@deepseek-ai/dsh-client-ui-input-trigger/client'

/** Trigger source name for an attached MP4 cited from the video composer. */
export const GENERATE_VIDEO_REFERENCE_SOURCE = 'generate-video-file'

/** Why a video-reference draft cannot be sent. */
export type CitedVideoRefusal = 'missing' | 'extra' | 'required'

/** The one MP4 a video-reference send may upload, or why the draft cannot. */
export type CitedVideo =
  | { readonly ok: true; readonly id: DraftAttachmentId }
  | { readonly ok: false; readonly reason: CitedVideoRefusal }

/** Focus, draft files, and copy the source reads at menu and send time. */
export interface VideoReferenceSourceDeps {
  /** Whether video generation is the focused composer tool for this session. */
  focused(sessionId: SessionId): boolean
  /** Draft attachments currently on this session's composer. */
  attachments(sessionId: SessionId): readonly ComposerAttachment[]
  /** One live draft, including a chip whose file is still attached. */
  attachment(id: string): ComposerAttachment | undefined
  /** Menu group title. */
  group(): string
  /** Row explanation under each file name. */
  hint(): string
  /** Refusal when the cited file is gone or has the wrong media type. */
  missing(): string
}

/**
 * Lists attached media in the `@` menu while video generation is focused.
 * @param deps - focus, draft attachments, and copy.
 * @param kind - media category.
 * @returns the input-trigger source.
 */
export function createVideoReferenceSource(deps: VideoReferenceSourceDeps, kind: 'video' | 'image' = 'video'): InputTriggerSource {
  const name = kind === 'image' ? 'generate-video-image' : GENERATE_VIDEO_REFERENCE_SOURCE
  function matches(item: ComposerAttachment | undefined): item is ComposerAttachment {
    return kind === 'image' ? item?.kind === 'image' : item?.kind === 'file' && isMp4(item.file.name)
  }
  return {
    trigger: '@',
    name,
    order: -5,
    candidates(session, request) {
      if (!deps.focused(session.sessionId)) return Promise.resolve([])
      const query = request.query.trim().toLowerCase()
      const media = deps.attachments(session.sessionId).filter(matches)
      const rows = media.filter(file => query === '' || file.file.name.toLowerCase().includes(query))
      return Promise.resolve(rows.map(file => ({
        name: file.file.name,
        description: deps.hint(),
        section: deps.group(),
        ...(file.kind === 'image' ? { thumbnailUrl: file.previewUrl } : { icon: 'file' as const }),
        value: String(file.id),
      })))
    },
    onPick({ candidate, session }): PickOutcome {
      if (!deps.focused(session.sessionId) || candidate.value === undefined) return undefined
      const file = deps.attachments(session.sessionId).filter(matches)
        .find(item => String(item.id) === candidate.value)
      if (file === undefined) return undefined
      return {
        insert: {
          source: name,
          ref: String(file.id),
          label: file.file.name,
          appearance: 'file',
          clipboardText: `@${file.file.name}`,
        },
      }
    },
    codec: {
      clipboardText: (ref) => {
        const file = deps.attachment(ref)
        return !matches(file) ? '@' : `@${file.file.name}`
      },
      serialize: (ref) => {
        const file = deps.attachment(ref)
        if (!matches(file)) {
          return Promise.reject(
            /* plain-error: local failure; no coded HarnessError contract. */ new Error(deps.missing()),
          )
        }
        return Promise.resolve(`@${file.file.name}`)
      },
    },
  }
}

/**
 * Choose the single MP4 a video-reference send may use.
 * An empty mention list means the only attached file, when that file is an MP4.
 * @param attachments - current draft attachments.
 * @param mentions - `@` citations of this source.
 * @returns the chosen draft id, or why the draft cannot be sent.
 */
export function citedReferenceVideo(
  attachments: readonly ComposerAttachment[],
  mentions: readonly { readonly ref: string }[],
): CitedVideo {
  const files = attachments.filter(item => item.kind === 'file')
  const videos = mp4Files(attachments)
  if (mentions.length > 1) return { ok: false, reason: 'extra' }
  if (mentions.length === 1) {
    const chosen = videos.find(item => String(item.id) === mentions[0]?.ref)
    if (chosen === undefined) return { ok: false, reason: 'missing' }
    if (files.some(item => item.id !== chosen.id)) return { ok: false, reason: 'extra' }
    return { ok: true, id: chosen.id }
  }
  if (files.length === 1 && videos.length === 1 && videos[0] !== undefined) return { ok: true, id: videos[0].id }
  return { ok: false, reason: 'required' }
}

/** Attached files whose names are MP4s. */
function mp4Files(attachments: readonly ComposerAttachment[]): readonly Extract<ComposerAttachment, { kind: 'file' }>[] {
  return attachments.filter((item): item is Extract<ComposerAttachment, { kind: 'file' }> =>
    item.kind === 'file' && isMp4(item.file.name))
}

/** Whether a draft name is the MP4 extension video generation accepts. */
function isMp4(name: string): boolean {
  return /\.mp4$/iu.test(name)
}
