import type { ReactNode } from 'react'
import clsx from 'clsx'
import { IconSparkleRegular } from './icons/index.tsx'
import { Tooltip } from './Tooltip.tsx'
import css from './StudioStyleCard.module.css'

/** Props for the Studio composer style-thumbnail card. */
export interface StudioStyleCardProps {
  /** Visible style title rendered along the bottom of the thumbnail. */
  readonly title: string
  /** Localized action label shown in the hover tooltip and accessible label (for example "更换风格"). */
  readonly changeLabel: string
  /** Thumbnail image URL for the active style; falls back to `artwork` or a sparkle tile when absent. */
  readonly thumbnailSrc?: string | undefined
  /** Custom visual node used when no raster or SVG data-URL thumbnail is supplied. */
  readonly artwork?: ReactNode | undefined
  /** Open the style-picker modal. */
  readonly onClick: () => void
  /** Disable interaction while the composer is locked. */
  readonly disabled?: boolean | undefined
  /** Optional placement class on the outer card wrapper. */
  readonly className?: string | undefined
}

/**
 * Render the leftmost visual style card with a hover tooltip and overhanging circular swap badge.
 * @param props - localized style title, change tooltip copy, preview media, and click handler.
 * @returns the interactive style card and swap trigger.
 */
export function StudioStyleCard({
  title,
  changeLabel,
  thumbnailSrc,
  artwork,
  onClick,
  disabled = false,
  className,
}: StudioStyleCardProps): ReactNode {
  const accessibleLabel = `${changeLabel}：${title}`
  return (
    <div className={clsx(css.root, className)} data-studio-style-card>
      <button
        type="button"
        className={css.card}
        aria-label={accessibleLabel}
        disabled={disabled}
        onClick={onClick}
      >
        {thumbnailSrc !== undefined && thumbnailSrc !== '' ? (
          <img src={thumbnailSrc} alt="" className={css.media} draggable={false} />
        ) : (
          <span className={css.artwork} aria-hidden="true">
            {artwork ?? <IconSparkleRegular size={22} />}
          </span>
        )}
        <span className={css.changeOverlay} aria-hidden="true">{changeLabel}</span>
        <span className={css.cornerMark} aria-hidden="true">
          <IconSparkleRegular size={11} />
        </span>
        <span className={css.caption}>{title}</span>
      </button>
      <Tooltip label={changeLabel} side="top" portal disabled={disabled}>
        <button
          type="button"
          className={css.swapBadge}
          aria-label={changeLabel}
          disabled={disabled}
          tabIndex={-1}
          data-studio-style-swap
          onClick={onClick}
        >
          <svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true">
            <path
              d="M3 5.5H12.5L10 3M13 10.5H3.5L6 13"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </Tooltip>
    </div>
  )
}
