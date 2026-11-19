import type { UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'

/**
 * Injected share of the `generate_image` toolview entry: the session-scoped
 * image resolver and continue-create handoff from the conversation service,
 * closed over the apply ctx.
 */

export interface GenerateImageFace {
  /**
   * Resolve one committed image to a session-authorized browser URL
   * (cached by the conversation service across the rendered session).
   * @param attachment - durable image reference from the result meta.
   * @param variant - `display` for tiles, `original` for opening, downloading, and reuse.
   */
  loadImage: (
    attachment: import('@deepseek-ai/dsh-attachment').ImageAttachmentRef,
    variant: import('@deepseek-ai/dsh-attachment').ImageDisplayVariant,
  ) => Promise<string>
  /**
   * Attach one or more committed images to the composer as references and
   * focus Image2 — same handoff the job and split cards use.
   * @param images - durable image references from the tool-result gallery.
   */
  useAsReference: (
    images: readonly import('@deepseek-ai/dsh-attachment').ImageAttachmentRef[],
  ) => Promise<void>
  /**
   * Stage one committed image in the composer and switch focus directly to
   * Video Studio mode when `generate-video` is registered.
   */
  generateVideoFromImage?: (
    image: import('@deepseek-ai/dsh-attachment').ImageAttachmentRef,
  ) => Promise<void>
  /** Local click log. Absent when the writer is not mounted. */
  recordUiAction?: UiActionRecorder
}
