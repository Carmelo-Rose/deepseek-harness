import { useState, type ReactNode } from 'react'
import { IconSparkleRegular } from './icons/index.tsx'
import { Modal } from './Modal.tsx'
import css from './StylePickerModal.module.css'

/** Category tab entry in {@link StylePickerModal}. */
export interface StylePickerCategory {
  /** Stable category key (`'all'` or a domain category id). */
  readonly id: string
  /** Localized category tab label. */
  readonly label: string
}

/** One visual style card displayed in {@link StylePickerModal}. */
export interface StylePickerItem {
  /** Stable style or template identifier. */
  readonly id: string
  /** Localized card title rendered below the portrait preview. */
  readonly title: string
  /** Optional hover description explaining the style's behavior. */
  readonly description?: string | undefined
  /** Category key matched against non-`'all'` tabs. */
  readonly category?: string | undefined
  /** Image or SVG data-URL preview filling the 3:4 portrait frame. */
  readonly thumbnailSrc?: string | undefined
  /** Optional custom visual rendered when `thumbnailSrc` is absent. */
  readonly artwork?: ReactNode | undefined
  /** Optional short badge overlaid in the top-left corner of the preview. */
  readonly badge?: string | undefined
}

/** Props for the Jimeng-style visual style-picker modal. */
export interface StylePickerModalProps {
  /** Whether the modal is open. */
  readonly open: boolean
  /** Localized modal heading (for example "选择风格"). */
  readonly title: string
  /** Localized accessible label for the modal close button. */
  readonly closeLabel: string
  /** Accessible name for the category filter tab list. */
  readonly categoriesLabel: string
  /** Ordered category tabs; the first tab is selected when opening. */
  readonly categories: readonly StylePickerCategory[]
  /** Category id that displays every item without filtering; defaults to `'all'`. */
  readonly allCategoryId?: string | undefined
  /** Complete style card list in display order. */
  readonly items: readonly StylePickerItem[]
  /** Currently active style id, highlighted with a business-blue frame. */
  readonly selectedId: string | null
  /** Localized message shown when a filtered category has no items. */
  readonly emptyText?: string | undefined
  /** Optional trailing controls in the category bar (such as "管理模板"). */
  readonly headerActions?: ReactNode | undefined
  /** Notice kept with the title, outside the scrolling style list. */
  readonly notice?: string | undefined
  /**
   * Fill the viewport padding and scroll the style list inside the dialog.
   * Image2 omits this and keeps the content-sized dialog.
   */
  readonly contained?: boolean | undefined
  /** Select one style card. */
  readonly onSelect: (id: string) => void
  /** Dismiss the modal without changing selection. */
  readonly onClose: () => void
}

/**
 * Render a responsive 5-column visual style-picker modal with category filter tabs.
 * @param props - modal open state, localized labels, categories, style items, and selection callbacks.
 * @returns the portaled modal when open; otherwise null.
 */
export function StylePickerModal({
  open,
  title,
  closeLabel,
  categoriesLabel,
  categories,
  allCategoryId = 'all',
  items,
  selectedId,
  emptyText,
  headerActions,
  notice,
  contained = false,
  onSelect,
  onClose,
}: StylePickerModalProps): ReactNode {
  const [selectedTab, setSelectedTab] = useState(allCategoryId)
  const activeTab = categories.some(cat => cat.id === selectedTab)
    ? selectedTab
    : (categories[0]?.id ?? allCategoryId)

  const filtered = activeTab === allCategoryId
    ? items
    : items.filter(item => item.category === activeTab)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      closeLabel={closeLabel}
      className={contained ? `${css.dialog} ${css.dialogContained}` : css.dialog}
      contentClassName={contained ? `${css.content} ${css.contentContained}` : css.content}
      {...(notice !== undefined && notice !== '' ? { description: notice } : {})}
    >
      <div className={css.toolbar}>
        <div className={css.tabs} role="tablist" aria-label={categoriesLabel}>
          {categories.map((category, index) => {
            const selected = category.id === activeTab
            return (
              <button
                key={category.id}
                type="button"
                role="tab"
                className={css.tab}
                aria-selected={selected}
                data-modal-autofocus={index === 0 || undefined}
                onClick={() => { setSelectedTab(category.id) }}
              >
                {category.label}
              </button>
            )
          })}
        </div>
        {headerActions !== undefined && <div className={css.actions}>{headerActions}</div>}
      </div>
      <div className={css.scrollArea}>
        {filtered.length === 0 ? (
          emptyText !== undefined ? <p className={css.empty}>{emptyText}</p> : null
        ) : (
          <div className={css.grid}>
            {filtered.map((item) => {
              const selected = item.id === selectedId
              return (
                <button
                  key={item.id}
                  type="button"
                  className={css.card}
                  data-selected={selected || undefined}
                  data-style-picker-card={item.id}
                  aria-pressed={selected}
                  title={item.description ?? item.title}
                  onClick={() => {
                    onSelect(item.id)
                    onClose()
                  }}
                >
                  <span className={css.thumbFrame}>
                    {item.thumbnailSrc !== undefined && item.thumbnailSrc !== '' ? (
                      <img src={item.thumbnailSrc} alt="" className={css.thumbMedia} draggable={false} />
                    ) : (
                      <span className={css.thumbArtwork} aria-hidden="true">
                        {item.artwork ?? <IconSparkleRegular size={26} />}
                      </span>
                    )}
                    {item.badge !== undefined && <span className={css.badge}>{item.badge}</span>}
                  </span>
                  <span className={css.cardTitle}>{item.title}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
