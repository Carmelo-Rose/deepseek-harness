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

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /**
     * Extra actions on a settled `image_to_prompt` toolview. Image2 fills
     * this list with the composer-handoff control.
     */
    'tool.call.imagePrompt.actions': {
      kind: 'list'
      scope: 'session'
      owner: { readonly prompt: string }
    }
  }
}
