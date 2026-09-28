/** Sign-out glyph (a door with an outgoing arrow), inline so it follows currentColor. */

/** @returns the 16px sign-out icon. */
export function LogoutIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6.5 2.5H4.2c-.94 0-1.7.76-1.7 1.7v7.6c0 .94.76 1.7 1.7 1.7h2.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M10.5 5 13.5 8l-3 3M13.3 8H6.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
