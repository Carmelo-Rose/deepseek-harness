import type { ReactNode } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { SPRING_GENTLE } from './springs.tsx'
import css from './ExpandableToolbar.module.css'

/** Props for {@link ExpandableToolbar}. */
export interface ExpandableToolbarProps {
  /** Primary toolbar row content (always visible). */
  children: ReactNode
  /** Optional expandable detail panel rendered above or below the row. */
  panel?: ReactNode
  /** Key identifying the current panel state for cross-fade transitions. */
  panelKey?: string | undefined
  /** Placement of the expanded panel relative to the main toolbar row. */
  panelPlacement?: 'top' | 'bottom' | undefined
  /** Optional ARIA role on the outer container. */
  role?: string | undefined
  /** Localized accessible label for the toolbar container. */
  ariaLabel?: string | undefined
  /** Optional class name for the outer container. */
  className?: string | undefined
  /** Optional class name for the expandable panel region. */
  panelClassName?: string | undefined
}

/**
 * Render a layout-morphed toolbar container whose dimensions spring smoothly
 * when its inline row expands/collapses or its detail panel opens/switches.
 * @param props - row content, optional expandable panel, and placement options.
 * @returns the spring-morphed toolbar element.
 */
export function ExpandableToolbar({
  children, panel, panelKey, panelPlacement = 'bottom', role, ariaLabel, className, panelClassName,
}: ExpandableToolbarProps) {
  const hasPanel = panel !== undefined && panel !== null && panel !== false
  const panelNode = (
    <AnimatePresence initial={false} mode="popLayout">
      {hasPanel && (
        <motion.div
          key={panelKey ?? 'panel'}
          layout="position"
          initial={{ opacity: 0, y: panelPlacement === 'top' ? 6 : -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: panelPlacement === 'top' ? 6 : -6 }}
          transition={SPRING_GENTLE}
          className={clsx(css.panel, panelClassName)}
        >
          {panel}
        </motion.div>
      )}
    </AnimatePresence>
  )

  return (
    <motion.div
      layout
      transition={SPRING_GENTLE}
      role={role}
      aria-label={ariaLabel}
      className={clsx(css.container, className)}
    >
      {panelPlacement === 'top' && panelNode}
      <motion.div layout="position" transition={SPRING_GENTLE} className={css.row}>
        {children}
      </motion.div>
      {panelPlacement === 'bottom' && panelNode}
    </motion.div>
  )
}
