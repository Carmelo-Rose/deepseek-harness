/** Ambient GPU-composited backdrop for the Web blank-session Hero surface. */
import type { ReactNode } from 'react'
import type { HeroFrameOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import css from './HeroBackdrop.module.css'

/** Frame owner state and the wrapped Conversation scroll content. */
export type HeroBackdropProps = HeroFrameOwnerProps & { children: ReactNode }

/**
 * Wrap the Conversation scroll body and render a subtle ambient glow and dot-grid
 * layer behind the centered Hero while the session is on its blank landing view.
 * @param props - hero visibility state and wrapped scroll body.
 * @returns a layout-neutral frame around the children.
 */
export function HeroBackdrop({ hero, children }: HeroBackdropProps) {
  return (
    <div className={css.layer}>
      {hero && (
        <div className={css.backdrop} data-web-hero-backdrop="" aria-hidden="true">
          <div className={css.glow} />
          <div className={css.grid} />
        </div>
      )}
      {children}
    </div>
  )
}
