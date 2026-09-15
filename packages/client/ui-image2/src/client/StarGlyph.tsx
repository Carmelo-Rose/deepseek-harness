/**
 * Favorite star. The shared icon set has no star, and a favorite reads as one
 * everywhere else in this product's surfaces, so the mark is drawn here rather
 * than borrowing an icon that means something else.
 * @param props.filled - true for a favorite row, false for the outline.
 * @returns the 14px star, inheriting the current color.
 */
export function StarGlyph({ filled }: { filled: boolean }) {
  return (
    <svg width={14} height={14} viewBox="0 0 16 16" aria-hidden focusable="false">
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
