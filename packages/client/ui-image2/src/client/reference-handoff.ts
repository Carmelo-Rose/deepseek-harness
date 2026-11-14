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
 * Read one durable image at full resolution, the bytes a new generation needs.
 * @param ctx - client context with conversation.resolveImage.
 * @param sessionId - session whose read scope owns the attachment.
 * @param ref - durable image to read.
 * @returns a File named from the attachment, or from its media type when unnamed.
 */
async function referenceFile(
  ctx: Context,
  sessionId: SessionId,
  ref: ImageAttachmentRef,
): Promise<File> {
  const url = await ctx.conversation.resolveImage(sessionId, ref, 'original')
  const blob = await (await fetch(url)).blob()
  // Name extension must follow `ref.mediaType`: a default `.png` on JPEG
  // bytes can make later intake treat the draft as the wrong raster type.
  const ext = ref.mediaType === 'image/jpeg' ? 'jpg' : ref.mediaType.slice('image/'.length)
  return new File([blob], ref.name ?? `image.${ext}`, { type: ref.mediaType })
}

/**
 * Append already-read reference files to the composer rail.
 * @param ctx - client context with conversation drafts and the input facade.
 * @param sessionId - session whose composer receives the drafts.
 * @param files - files in rail order.
 * @returns whether the rail accepted the drafts. A missing session scope, an empty list, or a rejected rail leaves focus unchanged.
 */
function addReferenceFiles(
  ctx: Context,
  sessionId: SessionId,
  files: readonly File[],
): boolean {
  const actx = ctx.sessions.scope(sessionId)
  if (actx === undefined || files.length === 0) return false
  const drafts = ctx.conversation.createDrafts(sessionId, [...files]).filter(isImageDraft)
  if (drafts.length === 0) return false
  if (!ctx.conversation.input.for(actx).addAttachments(drafts.map(draft => draft.id))) {
    ctx.conversation.releaseDraftAttachments(drafts)
    return false
  }
  return true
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
  for (const ref of refs) files.push(await referenceFile(ctx, sessionId, ref))
  addReferenceFiles(ctx, sessionId, files)
}

/**
 * Put one committed image back on the composer rail.
 * Rejects when the attachment cannot be read or the rail will not take the draft,
 * so a caller can skip that image and continue with the rest.
 * @param ctx - client context with conversation and sessions.
 * @param sessionId - session whose composer receives the draft.
 * @param ref - durable image to re-attach.
 */
export async function attachImageAsReference(
  ctx: Context,
  sessionId: SessionId,
  ref: ImageAttachmentRef,
): Promise<void> {
  const file = await referenceFile(ctx, sessionId, ref)
  const actx = ctx.sessions.scope(sessionId)
  if (actx === undefined) throw new Error('session scope is gone')
  const drafts = ctx.conversation.createDrafts(sessionId, [file]).filter(isImageDraft)
  if (drafts.length === 0) throw new Error('reference image was not admitted')
  if (!ctx.conversation.input.for(actx).addAttachments(drafts.map(draft => draft.id))) {
    ctx.conversation.releaseDraftAttachments(drafts)
    throw new Error('reference image was not admitted')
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

/**
 * Stage local image files on the composer and focus Image2.
 * Does not start a generation. Returns false when the rail does not take the files,
 * and then leaves the composer focus unchanged.
 * @param ctx - client context with conversation and sessions.
 * @param sessionId - session whose composer receives the drafts.
 * @param files - image files in rail order.
 * @returns whether the files were added and Image2 was focused.
 */
export function useFilesAsReferences(
  ctx: Context,
  sessionId: SessionId,
  files: readonly File[],
): boolean {
  if (!addReferenceFiles(ctx, sessionId, files)) return false
  focusImage2Composer(ctx, sessionId)
  return true
}
