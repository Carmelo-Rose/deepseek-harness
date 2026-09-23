/**
 * Pure projection from one failed generation slot to its result fields.
 * @module @deepseek-ai/dsh-image-generation/slot-result
 */

/** Why one slot's generation failed. */
export type ImageGenerationErrorSource = 'vendor' | 'local'

/** The fields shared by failed image-generation slots and their result records. */
export interface ImageGenerationSlotFailure {
  /** Zero-based slot position. */
  index: number
  /** Last failure reason of the slot. */
  error: string
  /** Whether the failure came from the vendor or local code/config/I-O. */
  errorSource?: ImageGenerationErrorSource
  /** The vendor's raw rejection text when the response body included one. */
  errorDetail?: string
}

/**
 * Project one caller-approved slot failure while omitting absent detail fields.
 * @param index - zero-based slot position.
 * @param error - failure reason accepted by the caller.
 * @param errorSource - optional source of the failure.
 * @param errorDetail - optional raw vendor rejection text.
 * @returns the stable result fields for that slot.
 */
export function imageGenerationSlotFailure(
  index: number,
  error: string,
  errorSource?: ImageGenerationErrorSource,
  errorDetail?: string,
): ImageGenerationSlotFailure {
  return {
    index,
    error,
    ...errorSource === undefined ? {} : { errorSource },
    ...errorDetail === undefined ? {} : { errorDetail },
  }
}
