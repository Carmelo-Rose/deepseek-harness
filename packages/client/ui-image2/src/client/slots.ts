/**
 * Injected share of the `generate_image` toolview entry: the session-scoped
 * image resolver from the conversation service, closed over the apply ctx.
 */
export interface GenerateImageFace {
  /**
   * Resolve one committed image to a session-authorized browser URL
   * (cached by the conversation service across the rendered session).
   * @param attachment - durable image reference from the result meta.
   */
  loadImage: (attachment: import('@deepseek-ai/dsh-attachment').ImageAttachmentRef) => Promise<string>
}
