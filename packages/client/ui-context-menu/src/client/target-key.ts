/** Stable metadata equality, excluding the image's in-process original-URL loader. */
import type { ContextMenuTarget } from './types.ts'

/**
 * Compare captured target metadata independently of object key insertion order.
 * The optional image loader does not change the resource's identity.
 * @param target - captured immutable target.
 * @returns canonical JSON identity.
 */
export function menuTargetKey(target: ContextMenuTarget): string {
  return JSON.stringify(target, (_key: string, value: unknown): unknown => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
  })
}
