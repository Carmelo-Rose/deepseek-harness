import { useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { IconCloseOutlineRegular } from '../icons/index.tsx'
import { useModalLayer } from '../useModalLayer.ts'
import { SPRING_DRAWER } from './springs.tsx'
import css from './SpringDrawer.module.css'

/** Props for {@link SpringDrawer}. */
export interface SpringDrawerProps {
  /** Whether the drawer is currently open. */
  open: boolean
  /** Callback invoked on mask click, close button, or Escape key. */
  onClose: () => void
  /** Drawer heading text (also used for `aria-label`). */
  title: string
  /** Optional subtitle shown beneath the title. */
  subtitle?: string | undefined
  /** Localized accessible label for the close button. */
  closeLabel: string
  /** Scrollable drawer body content. */
  children: ReactNode
  /** Optional extra class for the drawer sheet. */
  className?: string | undefined
}

/**
 * Render a right-edge spring-animated drawer portaled to `document.body`,
 * integrated with {@link useModalLayer} for Escape handling, focus trapping,
 * and focus restoration.
 * @param props - open state, close handler, heading, and body content.
 * @returns the portaled drawer overlay, or null when unmounted.
 */
export function SpringDrawer({
  open, onClose, title, subtitle, closeLabel, children, className,
}: SpringDrawerProps) {
  const sheetRef = useRef<HTMLDivElement>(null)
  useModalLayer(sheetRef, open, onClose)

  if (typeof document === 'undefined') return null

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className={css.root} role="presentation">
          <motion.div
            className={css.mask}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
          />
          <motion.div
            ref={sheetRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className={clsx(css.sheet, className)}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={SPRING_DRAWER}
          >
            <div className={css.header}>
              <div className={css.headingGroup}>
                <h2 className={css.title}>{title}</h2>
                {subtitle !== undefined && subtitle !== '' && (
                  <p className={css.subtitle}>{subtitle}</p>
                )}
              </div>
              <button
                type="button"
                className={css.close}
                aria-label={closeLabel}
                onClick={onClose}
              >
                <IconCloseOutlineRegular size={14} />
              </button>
            </div>
            <div className={css.body}>{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
