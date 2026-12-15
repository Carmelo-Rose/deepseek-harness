/**
 * Crisp 16px SVG star glyph for favorite toggles across gallery cards,
 * compact dock tiles, and the detail modal footer.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/StarGlyph
 */

import React from 'react'

/** Props for {@link StarGlyph}. */
export interface StarGlyphProps {
  /** Whether the asset is currently favorited. */
  readonly filled: boolean
  /** Rendered width and height in CSS pixels (defaults to 14). */
  readonly size?: number
}

/**
 * Render an outlined or filled star inheriting `currentColor`.
 * @param props - favorite state and optional size.
 * @returns the star SVG icon.
 */
export function StarGlyph({ filled, size = 14 }: StarGlyphProps): React.ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M8 1.75l1.86 3.77 4.16.6-3.01 2.94.71 4.14L8 11.25l-3.72 1.95.71-4.14L1.98 6.12l4.16-.6L8 1.75z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
    </svg>
  )
}
