import type { ReactNode } from 'react'
import { image2RatioShape } from './constants.ts'

/** Square drawing space, in user units, every glyph is fitted into. */
const BOX = 16

/** Longest glyph edge, in user units; the gap to {@link BOX} holds the stroke. */
const EDGE = 13

/** Outline weight, in user units. */
const STROKE = 1.5

/** Corner radius cap, in user units; narrower shapes round down from here. */
const MAX_RADIUS = 2.5

/**
 * One aspect ratio drawn as its own shape: a rounded rectangle at the tag's
 * width:height, fitted into a square box and stroked in the inherited color.
 * The composer's ratio menu pairs it with the tag so a choice is legible as a
 * shape before it is read as text, and the ratio segment shows the current one
 * in place of a generic glyph.
 * @param props.ratio - a tag from the ratio list (`16:9`); any other value
 * reads as square.
 * @returns an SVG filling its icon slot.
 */
export function RatioGlyph({ ratio }: { ratio: string }): ReactNode {
  const [w, h] = image2RatioShape(ratio)
  const scale = EDGE / Math.max(w, h)
  const width = w * scale
  const height = h * scale
  const radius = Math.min(MAX_RADIUS, Math.min(width, height) / 4)
  return (
    <svg viewBox={`0 0 ${BOX} ${BOX}`} width="100%" height="100%" aria-hidden="true" focusable="false">
      <rect
        x={(BOX - width) / 2}
        y={(BOX - height) / 2}
        width={width}
        height={height}
        rx={radius}
        ry={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={STROKE}
      />
    </svg>
  )
}
