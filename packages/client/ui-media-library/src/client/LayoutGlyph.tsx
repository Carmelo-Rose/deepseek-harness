/**
 * Crisp 16px layout glyph toggling between staggered masonry columns and
 * uniform 4:3 grid tiles in the Media Library toolbar.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/LayoutGlyph
 */

import React from 'react'

/** Props for {@link LayoutGlyph}. */
export interface LayoutGlyphProps {
  /** Active layout mode represented by the icon. */
  readonly mode: 'masonry' | 'grid'
  /** Rendered width and height in CSS pixels (defaults to 16). */
  readonly size?: number | undefined
}

/**
 * Render an outlined masonry or uniform grid glyph inheriting `currentColor`.
 * @param props - target mode and optional pixel size.
 * @returns the layout SVG icon.
 */
export function LayoutGlyph({ mode, size = 16 }: LayoutGlyphProps): React.ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinejoin="round" aria-hidden="true" focusable="false">
      {mode === 'masonry' ? (
        <>
          <rect x="2" y="2" width="5.2" height="7.2" rx="1.4" />
          <rect x="8.8" y="2" width="5.2" height="4.6" rx="1.4" />
          <rect x="8.8" y="8.2" width="5.2" height="5.8" rx="1.4" />
          <rect x="2" y="10.8" width="5.2" height="3.2" rx="1.4" />
        </>
      ) : (
        <>
          <rect x="2" y="2.5" width="5.2" height="4.6" rx="1.4" />
          <rect x="8.8" y="2.5" width="5.2" height="4.6" rx="1.4" />
          <rect x="2" y="8.9" width="5.2" height="4.6" rx="1.4" />
          <rect x="8.8" y="8.9" width="5.2" height="4.6" rx="1.4" />
        </>
      )}
    </svg>
  )
}
