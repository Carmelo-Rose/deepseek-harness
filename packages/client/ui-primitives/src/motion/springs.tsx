import type { ReactNode } from 'react'
import { MotionConfig } from 'motion/react'
import type { Transition } from 'motion/react'

/** Crisp spring curve for small controls, tabs, and pill indicators. */
export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 36,
  mass: 0.7,
}

/** Balanced spring curve for card morphs, expandable containers, and list reflow. */
export const SPRING_GENTLE: Transition = {
  type: 'spring',
  stiffness: 360,
  damping: 32,
  mass: 0.9,
}

/** Expressive spring curve with subtle overshoot for playful accents. */
export const SPRING_BOUNCY: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 24,
  mass: 0.75,
}

/** Controlled spring curve for side drawers and sheet overlays. */
export const SPRING_DRAWER: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 38,
  mass: 0.85,
}

/**
 * Wrap a subtree in `MotionConfig` with `reducedMotion="user"` so every
 * nested motion primitive automatically honors OS reduced-motion settings.
 * @param props.children - subtree rendered inside the motion configuration.
 * @returns the configured motion subtree.
 */
export function MotionSurface({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>
}
