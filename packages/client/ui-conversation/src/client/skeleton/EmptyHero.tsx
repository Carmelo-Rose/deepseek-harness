// The composer remains in ConversationRoot so switching out of the blank-draft
// phase does not remount its textarea.

import { useId, useState } from 'react'
import type { ReactNode, Ref } from 'react'
import {
  IconChevronDownOutlineRegular, IconFolderCloseRegular, IconFolderOpenRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { ConversationContentProps } from '../contract/slots.ts'
import type { ConversationKey } from '../locales.ts'
import css from './HeroShell.module.css'

const HERO_HEADLINE_KEYS = [
  'hero.headline.1', 'hero.headline.2', 'hero.headline.3', 'hero.headline.4',
  'hero.headline.5', 'hero.headline.6', 'hero.headline.7', 'hero.headline.8',
] as const satisfies readonly ConversationKey[]

/** The owner's locale seat type, passed to hero chrome as a plain prop. */
type HeroTranslate = ConversationContentProps['t']

/**
 * Basename label for the workspace chip (the shared derivation);
 * separator-only paths echo the raw cwd.
 * @param cwd - workspace directory path (non-empty).
 * @returns chip label.
 */
export function workspaceLabel(cwd: string): string {
  const base = workspaceTitleOf(cwd)
  return base !== '' ? base : cwd
}

/**
 * The workspace chip (folder + label + chevron), always interactive: before
 * the first message the workspace stays switchable — picking another one
 * moves the New Session flow to that workspace's blank session. Without a
 * label the chip renders its placeholder state: closed folder + the
 * "Choose workspace" call to action. Marks sit before the folder, inside the
 * same button, and their text starts the button's accessible name; without
 * marks the button is the same element it is without them.
 * @param props.label - chip label (see {@link workspaceLabel}); omitted → placeholder.
 * @param props.renderSlot - authorized renderer, which renders the marks inside the button.
 * @param props.marked - true while a mark is registered, which the caller derives; the button renders the list then.
 * @param props.menuOpen - menu expansion echo.
 * @param props.onClick - menu toggle.
 * @returns the chip button element.
 */
export function WorkspaceChip({ buttonRef, label, renderSlot, marked = false, menuOpen = false, onClick, t }: {
  buttonRef?: Ref<HTMLButtonElement>
  label?: string | undefined
  renderSlot: ConversationContentProps['renderSlot']
  marked?: boolean
  menuOpen?: boolean
  onClick?: () => void
  t: HeroTranslate
}) {
  const id = useId()
  const markId = `${id}-mark`
  return (
    <button
      ref={buttonRef}
      type="button"
      className={css.workspace}
      aria-label={t('hero.chooseWorkspace')}
      // The name reads the marks and then the button's own label; a list whose marks render nothing adds nothing.
      {...marked ? { id, 'aria-labelledby': `${markId} ${id}` } : {}}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onClick={onClick}
    >
      {marked && <span id={markId} className={css.workspaceMarks}>{renderSlot('conversation.hero.workspace.mark', {})}</span>}
      {label === undefined
        ? <IconFolderCloseRegular className={css.folder} size={16} />
        : <IconFolderOpenRegular className={css.folder} size={16} />}
      <span className={css.workspaceLabel}>{label ?? t('hero.chooseWorkspace')}</span>
      <IconChevronDownOutlineRegular className={css.chevron} size={12} />
    </button>
  )
}

/** Hero chrome props. The workspace row rides the InputBar accessory hole, not here. */
export interface HeroShellProps {
  /** The owner's locale seat, passed down as a plain prop. */
  t: HeroTranslate
  /** Authorized renderer for the hero brand-mark and headline slots. */
  renderSlot: ConversationContentProps['renderSlot']
  /** Text shown instead of the default headline and preview badge. */
  headline?: string | undefined
  /**
   * True for the standalone, non-embedded home, whose default headline text passes through the headline slot while
   * the preview badge stays outside it; omitted, the text renders directly.
   */
  standalone?: boolean
  /** Overlay content after the stack (modals). */
  children?: ReactNode
}

/**
 * Render the hero chrome (headline only; no composer, no workspace row).
 * @param props - see {@link HeroShellProps}.
 * @returns the centered hero element tree.
 */
export function HeroShell({ t, renderSlot, headline, standalone = false, children }: HeroShellProps) {
  const [headlineIndex] = useState(() => Math.floor(Math.random() * HERO_HEADLINE_KEYS.length))
  const headlineKey = HERO_HEADLINE_KEYS[headlineIndex] ?? HERO_HEADLINE_KEYS[0]
  const defaultHeadline = <span>{t(headlineKey)}</span>
  let title: ReactNode
  if (headline !== undefined) title = <span>{headline}</span>
  else if (standalone) title = renderSlot('conversation.hero.headline', {}, { children: defaultHeadline })
  else title = defaultHeadline
  return (
    <div className={css.root} data-conversation-hero="">
      <div className={css.stack}>
        <div className={css.headline}>
          {/* figma 34:10412: the 34px mark leads the headline, gap 10. The
              deployment's own logo is the fallback — the same file the Sidebar
              brand row falls back to, so both surfaces carry one identity in
              every build profile. Hovering still sways it: the swim keyframes
              ride .fishHitbox:hover in CSS, occupant or fallback alike. */}
          <span className={css.fishHitbox}>
            {renderSlot('conversation.hero.brand.mark', { size: 34, className: css.fish }, {
              fallback: <img className={css.fish} src="/baoluo-logo.png" width={34} height={34} alt="" />,
            })}
          </span>
          <span className={css.titleGroup}>
            {/* Own element: keeps the headline text addressable apart from the badge. */}
            {title}
            {headline === undefined && <span className={css.previewBadge}>{t('hero.preview')}</span>}
          </span>
        </div>
        <div className={css.body}>
          {/* The composer remains mounted outside this component. */}
        </div>
      </div>
      {children}
    </div>
  )
}
