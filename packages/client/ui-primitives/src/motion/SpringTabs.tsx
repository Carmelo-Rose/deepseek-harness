import type { KeyboardEvent, ReactNode } from 'react'
import clsx from 'clsx'
import { LayoutGroup, motion } from 'motion/react'
import { SPRING_SNAPPY } from './springs.tsx'
import css from './SpringTabs.module.css'

/** One option rendered inside {@link SpringTabs}. */
export interface SpringTabItem<Value extends string = string> {
  /** Value emitted when this tab is selected. */
  value: Value
  /** Localized visible tab content. */
  label: ReactNode
  /** Optional accessible label override. */
  ariaLabel?: string | undefined
}

/** Props for {@link SpringTabs}. */
export interface SpringTabsProps<Value extends string = string> {
  /** Unique base id used for tab DOM ids and shared `layoutId`. */
  id: string
  /** Ordered tab items. */
  items: readonly SpringTabItem<Value>[]
  /** Currently active tab value. */
  value: Value
  /** Callback fired when the user selects another tab. */
  onChange: (next: Value) => void
  /** Localized accessible name for the tablist. */
  label: string
  /** Size preset: `sm` for compact toolbars, `md` for standard panels. */
  size?: 'sm' | 'md' | undefined
  /** Visual variant: `track` adds a pill track, `bare` blends into an outer dock. */
  variant?: 'track' | 'bare' | undefined
  /** Optional layout class name. */
  className?: string | undefined
}

/**
 * Render variable-width tabs with a velocity-preserving `layoutId` spring
 * indicator that glides and resizes smoothly across unequal-width labels.
 * @param props - tab items, selection state, and visual configuration.
 * @returns the spring-animated tablist element.
 */
export function SpringTabs<Value extends string>({
  id, items, value, onChange, label, size = 'md', variant = 'track', className,
}: SpringTabsProps<Value>) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = (index + items.length - 1) % items.length; break
      case 'ArrowRight': next = (index + 1) % items.length; break
      case 'Home': next = 0; break
      case 'End': next = items.length - 1; break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
    const tablist = event.currentTarget.parentElement
    const nextItem = items[next]
    if (tablist === null || nextItem === undefined) return
    tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]').item(next)?.focus()
    onChange(nextItem.value)
  }

  return (
    <LayoutGroup id={`${id}-group`}>
      <div
        role="tablist"
        aria-label={label}
        data-size={size}
        data-variant={variant}
        className={clsx(css.tabs, className)}
      >
        {items.map((item, index) => {
          const active = item.value === value
          return (
            <motion.button
              key={item.value}
              id={`${id}-${item.value}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={item.ariaLabel}
              tabIndex={active ? 0 : -1}
              className={css.tab}
              whileTap={{ scale: 0.96 }}
              transition={SPRING_SNAPPY}
              onClick={() => { if (!active) onChange(item.value) }}
              onKeyDown={(event) => { onKeyDown(event, index) }}
            >
              {active && (
                <motion.span
                  layoutId={`${id}-indicator`}
                  transition={SPRING_SNAPPY}
                  className={css.indicator}
                  aria-hidden="true"
                />
              )}
              <span className={css.content}>{item.label}</span>
            </motion.button>
          )
        })}
      </div>
    </LayoutGroup>
  )
}
