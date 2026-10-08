/**
 * Shared continue-create handoff: re-attach committed images as composer
 * reference drafts and put Image2 on the composer focus. Job cards, split
 * cards, and the generate_image toolview all use the same path so a mixed
 * selection never half-opens continue.
 */

import type {
  ImageAttachmentRef,
} from '@deepseek-ai/dsh-attachment'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  ComposerAttachment, ComposerImageAttachment,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IMAGE2_TOOL_ID } from './constants.ts'

/** Narrow generic composer drafts to the images Image2 can submit. */
function isImageDraft(attachment: ComposerAttachment): attachment is ComposerImageAttachment {
  return attachment.kind === 'image'
}

/**
 * Put committed images back into the composer as reference drafts.
 * @param ctx - client context with conversation and sessions.
 * @param sessionId - session whose composer receives the drafts.
 * @param refs - durable images to re-attach.
 */
export async function attachImagesAsReferences(
  ctx: Context,
  sessionId: SessionId,
  refs: readonly ImageAttachmentRef[],
): Promise<void> {
  const files: File[] = []
  for (const ref of refs) {
    // A reference image feeds a new generation, so it must carry the
    // full-resolution bytes rather than the version tiles display.
    const url = await ctx.conversation.resolveImage(sessionId, ref, 'original')
    const blob = await (await fetch(url)).blob()
    // Name extension must follow `ref.mediaType`: a default `.png` on JPEG
    // bytes can make later intake treat the draft as the wrong raster type.
    const ext = ref.mediaType === 'image/jpeg' ? 'jpg' : ref.mediaType.slice('image/'.length)
    files.push(new File([blob], ref.name ?? `image.${ext}`, { type: ref.mediaType }))
  }
  const actx = ctx.sessions.scope(sessionId)
  if (actx === undefined) return
  if (files.length === 0) return
  const drafts = ctx.conversation.createDrafts(sessionId, files).filter(isImageDraft)
  if (!ctx.conversation.input.for(actx).addAttachments(drafts.map(draft => draft.id))) {
    ctx.conversation.releaseDraftAttachments(drafts)
  }
}

/**
 * Focus the Image2 composer tool so continue-create lands as one gesture.
 * @param ctx - client context with conversation.toolFocus.
 * @param sessionId - session whose composer focus to set.
 */
export function focusImage2Composer(ctx: Context, sessionId: SessionId): void {
  // Image2 generates through its own Remote, not an LLM turn: taking focus
  // also asks the composer to hide the model + reasoning seats, which that
  // turn never reaches. Releasing focus (id null) restores them.
  ctx.conversation.toolFocus.set(sessionId, IMAGE2_TOOL_ID, { hidesModelSeat: true })
}

/**
 * Attach references and focus Image2 — the full continue-create handoff.
 * @param ctx - client context with conversation and sessions.
 * @param sessionId - session that receives the drafts and focus.
 * @param images - durable images to continue from.
 */
export async function useImagesAsReferences(
  ctx: Context,
  sessionId: SessionId,
  images: readonly ImageAttachmentRef[],
): Promise<void> {
  await attachImagesAsReferences(ctx, sessionId, images)
  // Continue-from-this-image only reads as one gesture if the composer
  // comes back in Image2 mode with the reference already staged.
  focusImage2Composer(ctx, sessionId)
}
