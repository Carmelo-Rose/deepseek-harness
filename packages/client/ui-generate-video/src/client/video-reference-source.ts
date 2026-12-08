/**
 * The `@` source for an MP4 already attached to the video composer.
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
  /** Refusal when the cited file is gone or is not an MP4. */
  missing(): string
}

/**
 * Lists attached MP4 files in the `@` menu while video generation is focused.
 * @param deps - focus, draft attachments, and copy.
 * @returns the input-trigger source.
 */
export function createVideoReferenceSource(deps: VideoReferenceSourceDeps): InputTriggerSource {
  return {
    trigger: '@',
    name: deps.group(),
    order: -5,
    candidates(session, request) {
      if (!deps.focused(session.sessionId)) return Promise.resolve([])
      const query = request.query.trim().toLowerCase()
      const videos = mp4Files(deps.attachments(session.sessionId))
      const rows = videos.filter(file => query === '' || file.file.name.toLowerCase().includes(query))
      return Promise.resolve(rows.map(file => ({
        name: file.file.name,
        description: deps.hint(),
        icon: 'file' as const,
        value: String(file.id),
      })))
    },
    onPick({ candidate, session }): PickOutcome {
      if (!deps.focused(session.sessionId) || candidate.value === undefined) return undefined
      const file = mp4Files(deps.attachments(session.sessionId))
        .find(item => String(item.id) === candidate.value)
      if (file === undefined) return undefined
      return {
        insert: {
          source: GENERATE_VIDEO_REFERENCE_SOURCE,
          ref: String(file.id),
          label: file.file.name,
          appearance: 'file',
          clipboardText: `@${file.file.name}`,
        },
      }
    },
    codec: {
      clipboardText: (ref) => {
        const file = mp4Of(deps.attachment(ref))
        return file === undefined ? '@' : `@${file.file.name}`
      },
      serialize: (ref) => {
        const file = mp4Of(deps.attachment(ref))
        if (file === undefined) return Promise.reject(new Error(deps.missing()))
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

/** The attachment when it is still an MP4 file. */
function mp4Of(attachment: ComposerAttachment | undefined): Extract<ComposerAttachment, { kind: 'file' }> | undefined {
  return attachment?.kind === 'file' && isMp4(attachment.file.name) ? attachment : undefined
}

/** Whether a draft name is the MP4 extension video generation accepts. */
function isMp4(name: string): boolean {
  return /\.mp4$/iu.test(name)
}
