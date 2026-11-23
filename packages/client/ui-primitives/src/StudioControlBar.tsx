import { forwardRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconChevronDownOutlineRegular,
  IconImageOutlineRegular,
  IconSparkleRegular,
  IconVideoGenerateOutlineRegular,
} from './icons/index.tsx'
import { Menu, type MenuEntry } from './Menu.tsx'
import css from './StudioControlBar.module.css'

/** Built-in creation mode glyph kinds for {@link StudioModeSwitcher}. */
export type StudioCreationModeIcon = 'video' | 'image' | 'agent'

function creationModeGlyph(kind: StudioCreationModeIcon, size = 15): ReactNode {
  switch (kind) {
    case 'video':
      return <IconVideoGenerateOutlineRegular size={size} />
    case 'image':
      return <IconImageOutlineRegular size={size} />
    case 'agent':
      return (
        <svg viewBox="0 0 16 16" width={size} height={size} fill="none" aria-hidden="true">
          <path
            d="M3.2 11.8C4.8 7.4 6.7 4.2 8.2 4.2C9.4 4.2 8.1 11.4 9.5 11.4C10.8 11.4 12.1 8.2 13.2 4.6"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
  }
}

/** Selectable option in {@link StudioModeSwitcher}. */
export interface StudioModeOption {
  /** Mode identifier (`'generate-video'`, `'image2'`, or `'agent'`). */
  readonly id: string
  /** Localized option label. */
  readonly label: string
  /** Built-in mode icon kind. */
  readonly icon: StudioCreationModeIcon
}

/** Props for the Jimeng-style Creation Type mode switcher dropdown. */
export interface StudioModeSwitcherProps {
  /** Group header rendered at the top of the dropdown (for example "创作类型"). */
  readonly headingLabel: string
  /** Accessible name for the mode trigger button. */
  readonly triggerLabel: string
  /** Visible text on the trigger pill (for example "视频生成" or "图片生成"). */
  readonly activeLabel: string
  /** Icon kind shown on the trigger pill. */
  readonly activeIcon: StudioCreationModeIcon
  /** Currently active mode id, marked with a checkmark in the dropdown. */
  readonly selectedId: string
  /** Ordered mode options offered in the dropdown. */
  readonly options: readonly StudioModeOption[]
  /** Switch to the selected mode id. */
  readonly onSelect: (id: string) => void
  /** Disable switching while the composer is locked. */
  readonly disabled?: boolean | undefined
}

/**
 * Render the Studio mode switcher pill and its portaled Creation Type menu.
 * @param props - localized heading/labels, active mode, options, and selection handler.
 * @returns the mode switcher control.
 */
export function StudioModeSwitcher({
  headingLabel,
  triggerLabel,
  activeLabel,
  activeIcon,
  selectedId,
  options,
  onSelect,
  disabled = false,
}: StudioModeSwitcherProps): ReactNode {
  const [open, setOpen] = useState(false)
  const items: MenuEntry[] = [
    { type: 'label', id: 'studio-creation-type', text: headingLabel },
    ...options.map(option => ({
      id: option.id,
      label: option.label,
      icon: creationModeGlyph(option.icon, 15),
    })),
  ]

  return (
    <Menu
      open={open && !disabled}
      portal
      side="top"
      listClassName={css.modeMenu}
      selectedId={selectedId}
      items={items}
      onSelect={(id) => {
        setOpen(false)
        onSelect(id)
      }}
      onClose={() => { setOpen(false) }}
      anchor={(
        <button
          type="button"
          className={css.modeTrigger}
          aria-label={triggerLabel}
          aria-haspopup="menu"
          aria-expanded={open && !disabled}
          disabled={disabled}
          data-studio-mode-switcher={selectedId}
          onClick={() => { setOpen(current => !current) }}
        >
          {creationModeGlyph(activeIcon, 15)}
          <span>{activeLabel}</span>
          <IconChevronDownOutlineRegular
            size={12}
            className={clsx(css.modeChevron, open && css.modeChevronOpen)}
          />
        </button>
      )}
    />
  )
}

/** Props for one bottom-bar Studio parameter button. */
export interface StudioControlButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Accessible name of the parameter button. */
  readonly label: string
  /** Visible parameter value or action text. */
  readonly children: ReactNode
  /** Leading parameter icon. */
  readonly icon?: ReactNode | undefined
  /** Highlight the leading icon in business blue. */
  readonly accentIcon?: boolean | undefined
  /** Append a small business-blue sparkle indicator after the text. */
  readonly spark?: boolean | undefined
  /** Optional promotional or status pill tag inside the button. */
  readonly tag?: string | undefined
  /** Optional corner count badge (such as "+5" parallel reference models). */
  readonly cornerBadge?: string | undefined
  /** Whether this trigger's menu is currently open. */
  readonly expanded?: boolean | undefined
  /** Secondary text tone for auxiliary actions such as History. */
  readonly tone?: 'primary' | 'secondary' | undefined
  /** Allow shedding text down to the icon on narrow composer widths. */
  readonly collapsible?: boolean | undefined
}

/**
 * Render a compact Studio control-bar parameter trigger or static indicator.
 * @param props - accessible label, leading icon, visible value, badges, and button handlers.
 * @returns the control button wrapped with any corner badge.
 */
export const StudioControlButton = forwardRef<HTMLButtonElement, StudioControlButtonProps>(
  function StudioControlButton(
    {
      label,
      children,
      icon,
      accentIcon = false,
      spark = false,
      tag,
      cornerBadge,
      expanded,
      tone = 'primary',
      collapsible = false,
      className,
      disabled,
      onClick,
      ...rest
    },
    ref,
  ) {
    const isMenu = expanded !== undefined
    const button = (
      <button
        {...rest}
        ref={ref}
        type="button"
        className={clsx(css.control, className)}
        aria-label={label}
        aria-haspopup={isMenu ? 'menu' : undefined}
        aria-expanded={isMenu ? expanded : undefined}
        disabled={disabled === true || onClick === undefined}
        data-tone={tone}
        data-accent-icon={accentIcon || undefined}
        data-collapsible={collapsible || undefined}
        onClick={onClick}
      >
        {icon !== undefined && <span className={css.icon}>{icon}</span>}
        <span className={css.text}>{children}</span>
        {spark && (
          <span className={css.accentSpark} aria-hidden="true">
            <IconSparkleRegular size={11} />
          </span>
        )}
        {tag !== undefined && <span className={css.tag}>{tag}</span>}
      </button>
    )
    if (cornerBadge === undefined) return button
    return (
      <span className={css.controlWrap}>
        {button}
        <span className={css.cornerBadge} aria-hidden="true">{cornerBadge}</span>
      </span>
    )
  },
)

/**
 * Horizontal Studio bottom-bar container grouping the mode switcher and parameter controls.
 * @param props - child controls and optional className.
 * @returns the Studio control-bar flex container.
 */
export function StudioControlBar({
  children,
  className,
}: {
  readonly children: ReactNode
  readonly className?: string | undefined
}): ReactNode {
  return (
    <div className={clsx(css.bar, className)} data-studio-control-bar>
      {children}
    </div>
  )
}
