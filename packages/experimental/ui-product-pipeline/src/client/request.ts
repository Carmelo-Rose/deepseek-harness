/** Built-in template for the currently supported hat product category. */
export const DEFAULT_HAT_WORKFLOW_ID = 'hat-62604171-v1'

/**
 * Resolve an optional UI template field to the supported hat template.
 * @param value - optional workflow id entered by the user.
 * @returns entered workflow id, or the built-in hat template id when blank.
 */
export function resolveWorkflowId(value: string): string {
  return value.trim() || DEFAULT_HAT_WORKFLOW_ID
}

/**
 * Convert the optional comma-separated main-image input to request fields.
 * @param value - comma-separated main-image source stems entered by the user.
 * @returns trimmed non-empty source stems, or undefined when none were entered.
 */
export function parseOnlyMain(value: string): readonly string[] | undefined {
  const stems = value.split(',').map(stem => stem.trim()).filter(stem => stem !== '')
  return stems.length === 0 ? undefined : stems
}

/**
 * Convert the optional comma-separated paid-slot input to request fields.
 * @param value - comma-separated paid slot ids entered by the user.
 * @returns trimmed non-empty slot ids, or undefined when none were entered.
 */
export function parseOnlySlots(value: string): readonly string[] | undefined {
  const slots = value.split(',').map(slot => slot.trim()).filter(slot => slot !== '')
  return slots.length === 0 ? undefined : slots
}

/** Fields sent to `productPipeline.start` from dock/chip state. */
export interface ProductPipelineStartFields {
  readonly relativePath: string
  readonly workflowId: string
  readonly onlyMain?: readonly string[]
  readonly onlySlots?: readonly string[]
  readonly retryMain?: boolean
}

/**
 * Build a start request from composer fields.
 * @param input - path, optional template, and optional retry filters.
 * @returns Remote start fields without `sessionId`.
 */
export function buildProductPipelineStartFields(input: {
  readonly relativePath: string
  readonly workflowId: string
  readonly onlyMain: string
  readonly onlySlots: string
  readonly retryMain: boolean
}): ProductPipelineStartFields {
  const parsedOnlyMain = parseOnlyMain(input.onlyMain)
  const parsedOnlySlots = parseOnlySlots(input.onlySlots)
  return {
    relativePath: input.relativePath,
    workflowId: resolveWorkflowId(input.workflowId),
    ...parsedOnlyMain === undefined ? {} : { onlyMain: parsedOnlyMain },
    ...parsedOnlySlots === undefined ? {} : { onlySlots: parsedOnlySlots },
    ...input.retryMain ? { retryMain: true } : {},
  }
}
