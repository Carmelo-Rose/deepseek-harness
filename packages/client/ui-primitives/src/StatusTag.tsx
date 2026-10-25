import clsx from 'clsx'
import type { ReactNode } from 'react'
import css from './StatusTag.module.css'

/** Props for the composer-tool status capsule. */
export interface StatusTagProps {
  /** Localized capsule text, such as the owning plugin's "实验". */
  children: ReactNode
  /** Host class for placement only. */
  className?: string | undefined
}

/**
 * Render the small status capsule an idle composer-tool chip shows beside its name.
 * @param props.children - localized capsule text.
 * @param props.className - host class for placement only.
 * @returns the capsule.
 */
export function StatusTag({ children, className }: StatusTagProps) {
  return <span className={clsx(css.tag, className)} data-status-tag>{children}</span>
}
