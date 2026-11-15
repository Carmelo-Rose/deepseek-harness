import clsx from 'clsx'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { IconChevronDownOutlineRegular, IconChevronLeftOutlineRegular, IconCloseOutlineRegular } from './icons/index.tsx'
import { Menu, type MenuEntry } from './Menu.tsx'
import { StatusTag } from './StatusTag.tsx'
import css from './ModeChip.module.css'

/**
 * What one segment contributes to the chip sentence: `identity` names the
 * mode, `target` names what it acts on, `param` tunes how it runs. The kind
 * drives grouping: a hairline separates target from param.
 */
export type ModeChipSegmentKind = 'identity' | 'target' | 'param'

/** One clickable or static section of a focused mode chip. */
export interface ModeChipSegmentProps {
  kind: ModeChipSegmentKind
  /** Accessible name. It stays when the visible label switches to `compact`. */
  label: string
  /** Visible text, omitted for a glyph-only segment. */
  children?: ReactNode
  /**
   * Shorter visible label used when the composer row is at most 460px wide.
   * The full `children` stay mounted. A segment without this keeps its full
   * text at every width.
   */
  compact?: ReactNode
  /** Leading glyph. */
  icon?: ReactNode
  /**
   * Whether this segment's menu is open. Supplying it (either boolean) is
   * what makes the segment a menu trigger: it gains the chevron and the menu
   * ARIA. A segment with `onClick` and no `expanded` is a plain button.
   */
  expanded?: boolean
  /** Act on the segment; omit for a segment that is only a label. */
  onClick?: () => void
  disabled?: boolean
  /**
   * Present but not actionable. The control stays in the tab sequence so a
   * tooltip can explain why, and a click does not run `onClick`.
   */
  unavailable?: boolean
  /** Static label, not a button. Used when a parameter has only one value. */
  labelOnly?: boolean
  /**
   * Localized label of a small status tag after the text (for example the
   * owning plugin's "Experimental"). It hides when `compact` is showing.
   */
  tag?: string
}

/** Container props for the composer mode chip. */
export interface ModeChipProps {
  /**
   * Whether this mode currently holds the composer tool focus. Focused chips
   * take the business-state fill and carry their own segments; idle chips are
   * one outline segment.
   */
  focused?: boolean
  children: ReactNode
  className?: string
}

/**
 * Leading control of a focused chip: it reopens the full tool menu, so a user
 * inside one mode can move straight to another instead of exiting first. The
 * control owns the menu itself — every focused chip switches tools the same
 * way, and no plugin re-implements the roster popover.
 */
export interface ModeChipBackProps {
  label: string
  /** Every registered tool, already localized by the owner. */
  items: readonly MenuEntry[]
  /** The tool this chip belongs to, shown as the selected row. */
  selectedId?: string
  /** Switch the composer tool focus to the chosen tool. */
  onSelect: (id: string) => void
}

/** Trailing control that releases the composer tool focus. */
export interface ModeChipExitProps {
  label: string
  onClick: () => void
}

function ModeChipSegment({
  kind, label, children, compact, icon, expanded, onClick, disabled, unavailable, labelOnly, tag,
}: ModeChipSegmentProps) {
  const menu = expanded !== undefined
  const blocked = unavailable === true
  const content = (
    <>
      {icon !== undefined && <span className={css.icon}>{icon}</span>}
      {children !== undefined && (
        <span className={css.text}>
          {compact === undefined ? children : (
            <>
              <span className={css.textFull}>{children}</span>
              <span className={css.textCompact}>{compact}</span>
            </>
          )}
        </span>
      )}
      {tag !== undefined && <StatusTag>{tag}</StatusTag>}
      {menu && labelOnly !== true && <IconChevronDownOutlineRegular className={clsx(css.chevron, expanded && css.chevronOpen)} />}
    </>
  )
  if (labelOnly === true) {
    return (
      <span className={clsx(css.segment, css[kind])} role="group" aria-label={label}>
        {content}
      </span>
    )
  }
  return (
    <button
      type="button"
      className={clsx(css.segment, css[kind])}
      aria-label={label}
      aria-haspopup={menu ? 'menu' : undefined}
      aria-expanded={menu ? expanded : undefined}
      aria-disabled={blocked || undefined}
      disabled={!blocked && (disabled === true || onClick === undefined)}
      onClick={blocked ? (event) => { event.preventDefault() } : onClick}
    >
      {content}
    </button>
  )
}

function ModeChipBack({ label, items, selectedId, onSelect }: ModeChipBackProps) {
  const [open, setOpen] = useState(false)
  return (
    <Menu
      open={open}
      portal
      side="top"
      compact
      items={items}
      selectedId={selectedId}
      onSelect={(id) => {
        setOpen(false)
        onSelect(id)
      }}
      onClose={() => { setOpen(false) }}
      anchor={(
        <button
          type="button"
          className={css.back}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => { setOpen(current => !current) }}
        >
          <IconChevronLeftOutlineRegular />
        </button>
      )}
    />
  )
}

function ModeChipExit({ label, onClick }: ModeChipExitProps) {
  return (
    <button type="button" className={css.exit} aria-label={label} onClick={onClick}>
      <IconCloseOutlineRegular size={12} />
    </button>
  )
}

/**
 * The composer tool chip shared by every plugin in the composer tool row.
 *
 * Idle chips hold a single segment naming the mode. A focused chip holds an
 * optional {@link ModeChip.Back}, its identity and target segments, its
 * parameter segments, and {@link ModeChip.Exit}; the caller supplies the
 * menus by using each segment as a `Menu` anchor.
 * @param props.focused - whether this mode holds the composer tool focus.
 * @param props.children - the chip's segments and controls, in reading order.
 * @param props.className - host class for placement only.
 * @returns The chip container.
 */
export function ModeChip({ focused = false, children, className }: ModeChipProps) {
  return (
    <span className={clsx(css.chip, focused ? css.focused : css.idle, className)} data-focused={focused || undefined}>
      {children}
    </span>
  )
}

ModeChip.Segment = ModeChipSegment
ModeChip.Back = ModeChipBack
ModeChip.Exit = ModeChipExit
