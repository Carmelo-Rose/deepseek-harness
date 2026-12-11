/** Interactive Route B motion playground drawer powered by `@deepseek-ai/dsh-client-ui-primitives`. */
import { useState } from 'react'
import {
  ExpandableToolbar,
  MorphingCard,
  MorphingCardGroup,
  SpringDrawer,
  SpringList,
  SpringTabs,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { WebThemeKey } from './locales.ts'
import css from './MotionPlaygroundDrawer.module.css'

type CategoryTab = 'all' | 'productSet' | 'videoRemake' | 'sourcing'
type ToolbarTab = 'ratio' | 'quality' | 'batch'
type CardId = 'card1' | 'card2' | 'card3'

interface DemoTaskItem {
  readonly id: string
  readonly labelKey: WebThemeKey
}

const INITIAL_TASKS: readonly DemoTaskItem[] = [
  { id: 't1', labelKey: 'motion.list.item1' },
  { id: 't2', labelKey: 'motion.list.item2' },
  { id: 't3', labelKey: 'motion.list.item3' },
  { id: 't4', labelKey: 'motion.list.item4' },
]

const TOOLBAR_OPTIONS: Record<ToolbarTab, readonly WebThemeKey[]> = {
  ratio: [
    'motion.toolbar.opt.ratio1',
    'motion.toolbar.opt.ratio2',
    'motion.toolbar.opt.ratio3',
    'motion.toolbar.opt.ratio4',
  ],
  quality: [
    'motion.toolbar.opt.quality1',
    'motion.toolbar.opt.quality2',
    'motion.toolbar.opt.quality3',
  ],
  batch: [
    'motion.toolbar.opt.batch1',
    'motion.toolbar.opt.batch2',
    'motion.toolbar.opt.batch3',
  ],
}

const CATEGORY_DESC: Record<CategoryTab, WebThemeKey> = {
  all: 'motion.tabs.desc.all',
  productSet: 'motion.tabs.desc.productSet',
  videoRemake: 'motion.tabs.desc.videoRemake',
  sourcing: 'motion.tabs.desc.sourcing',
}

/** Props for {@link MotionPlaygroundDrawer}. */
export interface MotionPlaygroundDrawerProps extends PropsLocale<'webTheme'> {
  /** Whether the playground drawer is open. */
  open: boolean
  /** Callback to close the drawer. */
  onClose: () => void
}

/**
 * Render an interactive showcase of Route B spring physics primitives
 * (`SpringTabs`, `MorphingCard`, `ExpandableToolbar`, `SpringList`) inside a
 * `SpringDrawer`, styled solely with `--dsw-*` tokens.
 * @param props - open state, close handler, and localized translator.
 * @returns the motion playground drawer.
 */
export function MotionPlaygroundDrawer({ open, onClose, t }: MotionPlaygroundDrawerProps) {
  const [category, setCategory] = useState<CategoryTab>('all')
  const [openCard, setOpenCard] = useState<CardId | null>(null)
  const [toolbarTab, setToolbarTab] = useState<ToolbarTab | null>('ratio')
  const [selectedOption, setSelectedOption] = useState<Record<ToolbarTab, WebThemeKey>>({
    ratio: 'motion.toolbar.opt.ratio2',
    quality: 'motion.toolbar.opt.quality2',
    batch: 'motion.toolbar.opt.batch2',
  })
  const [tasks, setTasks] = useState<readonly DemoTaskItem[]>(INITIAL_TASKS)

  const cards: readonly {
    readonly id: CardId
    readonly titleKey: WebThemeKey
    readonly metaKey: WebThemeKey
    readonly summaryKey: WebThemeKey
    readonly actionKey: WebThemeKey
  }[] = [
    {
      id: 'card1',
      titleKey: 'motion.morph.card1.title',
      metaKey: 'motion.morph.card1.meta',
      summaryKey: 'motion.morph.card1.summary',
      actionKey: 'motion.morph.card1.action',
    },
    {
      id: 'card2',
      titleKey: 'motion.morph.card2.title',
      metaKey: 'motion.morph.card2.meta',
      summaryKey: 'motion.morph.card2.summary',
      actionKey: 'motion.morph.card2.action',
    },
    {
      id: 'card3',
      titleKey: 'motion.morph.card3.title',
      metaKey: 'motion.morph.card3.meta',
      summaryKey: 'motion.morph.card3.summary',
      actionKey: 'motion.morph.card3.action',
    },
  ]

  const shuffleTasks = () => {
    setTasks((prev) => {
      if (prev.length <= 1) return prev
      const copy = [...prev]
      const first = copy.shift()
      if (first !== undefined) copy.push(first)
      return copy.reverse()
    })
  }

  return (
    <SpringDrawer
      open={open}
      onClose={onClose}
      title={t('motion.title')}
      subtitle={t('motion.subtitle')}
      closeLabel={t('motion.close')}
    >
      <div className={css.sections} data-motion-playground="">
        <section className={css.section}>
          <div className={css.sectionHeader}>
            <h3 className={css.sectionTitle}>{t('motion.tabs.title')}</h3>
            <p className={css.sectionHint}>{t('motion.tabs.hint')}</p>
          </div>
          <SpringTabs<CategoryTab>
            id="playground-category"
            label={t('motion.tabs.title')}
            value={category}
            onChange={setCategory}
            items={[
              { value: 'all', label: t('motion.tabs.all') },
              { value: 'productSet', label: t('motion.tabs.productSet') },
              { value: 'videoRemake', label: t('motion.tabs.videoRemake') },
              { value: 'sourcing', label: t('motion.tabs.sourcing') },
            ]}
          />
          <p className={css.tabDesc}>{t(CATEGORY_DESC[category])}</p>
        </section>

        <section className={css.section}>
          <div className={css.sectionHeader}>
            <h3 className={css.sectionTitle}>{t('motion.morph.title')}</h3>
            <p className={css.sectionHint}>{t('motion.morph.hint')}</p>
          </div>
          <MorphingCardGroup id="playground-cards">
            <div className={css.cardGrid}>
              {cards.map(card => (
                <MorphingCard
                  key={card.id}
                  id={`playground-${card.id}`}
                  open={openCard === card.id}
                  onOpenChange={(next) => { setOpenCard(next ? card.id : null) }}
                  title={t(card.titleKey)}
                  closeLabel={t('motion.close')}
                  preview={(
                    <div className={css.cardPreview}>
                      <span className={css.cardTitle}>{t(card.titleKey)}</span>
                      <span className={css.cardMeta}>{t(card.metaKey)}</span>
                    </div>
                  )}
                  detail={(
                    <div className={css.cardDetail}>
                      <span className={css.cardDetailBadge}>{t(card.metaKey)}</span>
                      <p className={css.cardDetailText}>{t(card.summaryKey)}</p>
                      <p className={css.cardDetailAction}>{t(card.actionKey)}</p>
                    </div>
                  )}
                />
              ))}
            </div>
          </MorphingCardGroup>
        </section>

        <section className={css.section}>
          <div className={css.sectionHeader}>
            <h3 className={css.sectionTitle}>{t('motion.toolbar.title')}</h3>
            <p className={css.sectionHint}>{t('motion.toolbar.hint')}</p>
          </div>
          <ExpandableToolbar
            className={css.expandable}
            panelKey={toolbarTab ?? 'closed'}
            panel={toolbarTab === null
              ? undefined
              : (
                <div className={css.toolbarPanel}>
                  {TOOLBAR_OPTIONS[toolbarTab].map(optKey => (
                    <button
                      key={optKey}
                      type="button"
                      className={css.optionPill}
                      aria-pressed={selectedOption[toolbarTab] === optKey}
                      onClick={() => {
                        setSelectedOption(prev => ({ ...prev, [toolbarTab]: optKey }))
                      }}
                    >
                      {t(optKey)}
                    </button>
                  ))}
                </div>
              )}
          >
            <div className={css.toolbarTabs}>
              {(['ratio', 'quality', 'batch'] as const).map(tab => (
                <button
                  key={tab}
                  type="button"
                  className={css.toolbarTab}
                  aria-pressed={toolbarTab === tab}
                  onClick={() => { setToolbarTab(prev => (prev === tab ? null : tab)) }}
                >
                  {t(`motion.toolbar.${tab}`)}
                </button>
              ))}
              {toolbarTab !== null && (
                <button
                  type="button"
                  className={css.toolbarCollapse}
                  onClick={() => { setToolbarTab(null) }}
                >
                  {t('motion.toolbar.collapse')}
                </button>
              )}
            </div>
          </ExpandableToolbar>
        </section>

        <section className={css.section}>
          <div className={css.listHeaderRow}>
            <div className={css.sectionHeader}>
              <h3 className={css.sectionTitle}>{t('motion.list.title')}</h3>
              <p className={css.sectionHint}>{t('motion.list.hint')}</p>
            </div>
            <div className={css.listActions}>
              <button type="button" className={css.smallAction} onClick={shuffleTasks}>
                {t('motion.list.shuffle')}
              </button>
              {tasks.length < INITIAL_TASKS.length && (
                <button
                  type="button"
                  className={css.smallAction}
                  onClick={() => { setTasks(INITIAL_TASKS) }}
                >
                  {t('motion.list.reset')}
                </button>
              )}
            </div>
          </div>
          <SpringList
            items={tasks}
            getKey={item => item.id}
            renderItem={item => (
              <div className={css.taskRow}>
                <span className={css.taskTitle}>{t(item.labelKey)}</span>
                <button
                  type="button"
                  className={css.removeButton}
                  onClick={() => { setTasks(prev => prev.filter(entry => entry.id !== item.id)) }}
                >
                  {t('motion.list.remove')}
                </button>
              </div>
            )}
          />
        </section>
      </div>
    </SpringDrawer>
  )
}
