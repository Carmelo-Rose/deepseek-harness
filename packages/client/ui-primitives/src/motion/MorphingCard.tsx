import { useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { IconCloseOutlineRegular } from '../icons/index.tsx'
import { useModalLayer } from '../useModalLayer.ts'
import { SPRING_GENTLE } from './springs.tsx'
import css from './MorphingCard.module.css'

/**
 * Shared layout context for one or more {@link MorphingCard} triggers and dialogs.
 * @param props.id - optional LayoutGroup namespace id.
 * @param props.children - cards rendered inside the shared layout scope.
 * @returns the LayoutGroup wrapper.
 */
export function MorphingCardGroup({ id, children }: { id?: string | undefined; children: ReactNode }) {
  return <LayoutGroup {...(id !== undefined ? { id } : {})}>{children}</LayoutGroup>
}

/** Props for {@link MorphingCard}. */
export interface MorphingCardProps {
  /** Unique id linking the collapsed card and expanded dialog `layoutId`. */
  id: string
  /** Whether the morphed detail dialog is open. */
  open: boolean
  /** Callback to open or close the morphed detail dialog. */
  onOpenChange: (open: boolean) => void
  /** Dialog heading (and `aria-label` on the expanded dialog). */
  title: string
  /** Localized accessible label for the dialog close button. */
  closeLabel: string
  /** Compact card preview content rendered inline. */
  preview: ReactNode
  /** Expanded detail content rendered inside the morphed modal. */
  detail: ReactNode
  /** Optional class name applied to the inline card trigger. */
  className?: string | undefined
}

/**
 * Render an interactive card that morphs in place via `layoutId` into a
 * centered modal dialog and springs back to its grid slot on dismissal.
 * @param props - card identity, open state, preview, and modal detail content.
 * @returns the inline card trigger (or layout placeholder while open) plus portaled modal.
 */
export function MorphingCard({
  id, open, onOpenChange, title, closeLabel, preview, detail, className,
}: MorphingCardProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useModalLayer(dialogRef, open, () => { onOpenChange(false) })
  const sharedLayoutId = `morph-card-${id}`

  return (
    <>
      <div className={css.slot}>
        {open
          ? (
            <div aria-hidden="true" className={clsx(css.card, css.placeholder, className)}>
              {preview}
            </div>
          )
          : (
            <motion.button
              type="button"
              layoutId={sharedLayoutId}
              transition={SPRING_GENTLE}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.985 }}
              className={clsx(css.card, className)}
              onClick={() => { onOpenChange(true) }}
            >
              {preview}
            </motion.button>
          )}
      </div>

      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {open && (
            <div className={css.overlay} role="presentation">
              <motion.div
                className={css.mask}
                aria-hidden="true"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={() => { onOpenChange(false) }}
              />
              <motion.div
                ref={dialogRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-label={title}
                layoutId={sharedLayoutId}
                transition={SPRING_GENTLE}
                className={css.dialog}
              >
                <div className={css.dialogHeader}>
                  <h3 className={css.dialogTitle}>{title}</h3>
                  <button
                    type="button"
                    className={css.close}
                    aria-label={closeLabel}
                    onClick={() => { onOpenChange(false) }}
                  >
                    <IconCloseOutlineRegular size={14} />
                  </button>
                </div>
                <div className={css.dialogBody}>{detail}</div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}
