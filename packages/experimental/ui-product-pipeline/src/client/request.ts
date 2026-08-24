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
