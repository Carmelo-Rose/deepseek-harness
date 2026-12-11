import type { ReactNode } from 'react'
import clsx from 'clsx'
import { AnimatePresence, motion } from 'motion/react'
import { SPRING_GENTLE } from './springs.tsx'
import css from './SpringList.module.css'

/** Props for {@link SpringList}. */
export interface SpringListProps<Item> {
  /** Ordered items to render. */
  items: readonly Item[]
  /** Stable unique key extractor per item. */
  getKey: (item: Item) => string
  /** Render callback for each list item. */
  renderItem: (item: Item) => ReactNode
  /** Optional class name for the list container. */
  className?: string | undefined
  /** Optional class name for each item wrapper. */
  itemClassName?: string | undefined
}

/**
 * Render a list whose items animate smoothly with spring physics when
 * reordered, inserted, or removed.
 * @param props - items array, key extractor, and item renderer.
 * @returns the spring-animated list element.
 */
export function SpringList<Item>({
  items, getKey, renderItem, className, itemClassName,
}: SpringListProps<Item>) {
  return (
    <ul className={clsx(css.list, className)}>
      <AnimatePresence initial={false} mode="popLayout">
        {items.map(item => (
          <motion.li
            key={getKey(item)}
            layout
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94 }}
            transition={SPRING_GENTLE}
            className={clsx(css.item, itemClassName)}
          >
            {renderItem(item)}
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  )
}
