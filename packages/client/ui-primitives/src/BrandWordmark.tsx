import type { IconProps } from './icons/props.ts'

/** Display options for the Baoluo Harness wordmark. */
export interface BrandWordmarkProps extends IconProps {
  /** Whether to include the leading Baoluo logo; defaults to true. */
  includeMark?: boolean | undefined
}

/**
 * Render the Baoluo Harness wordmark.
 * @param props.size - height in px (default 28; the artwork scales with it).
 * @param props.className - extra class for layout placement.
 * @param props.includeMark - whether to include the leading Baoluo logo.
 * @returns the decorative logo and wordmark group.
 */
export function BrandWordmark({ size = 28, className, includeMark = true }: BrandWordmarkProps) {
  return (
    <span
      className={className}
      style={{
        display: 'inline-flex',
        minWidth: 0,
        maxWidth: '100%',
        alignItems: 'center',
        gap: Math.max(6, Math.round(size * 0.29)),
        whiteSpace: 'nowrap',
        lineHeight: 1,
      }}
      aria-hidden="true"
    >
      {includeMark && (
        <img
          src="/baoluo-logo.png"
          width={size}
          height={size}
          alt=""
          style={{
            flex: 'none',
            display: 'block',
            width: size,
            height: size,
            objectFit: 'contain',
            borderRadius: Math.round(size * 0.12),
          }}
        />
      )}
      <span
        style={{
          overflow: 'hidden',
          color: 'currentColor',
          fontSize: Math.max(18, Math.round(size * 0.71)),
          fontWeight: 650,
          letterSpacing: '-0.035em',
          textOverflow: 'ellipsis',
        }}
      >
        Baoluo
      </span>
      <span
        style={{
          flex: 'none',
          borderRadius: Math.max(2, Math.round(size * 0.1)),
          padding: `${Math.max(2, Math.round(size * 0.11))}px ${Math.max(4, Math.round(size * 0.22))}px`,
          background: 'currentColor',
          color: 'var(--dsw-alias-label-primary-inverted)',
          fontSize: Math.max(9, Math.round(size * 0.38)),
          fontWeight: 700,
          letterSpacing: '0.06em',
        }}
      >
        HARNESS
      </span>
    </span>
  )
}
