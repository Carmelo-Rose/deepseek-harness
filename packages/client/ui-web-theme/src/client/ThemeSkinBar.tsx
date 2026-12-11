/** Floating live skin & light/dark quick-switcher pill registered in `shell.overlay`. */
import { useState } from 'react'
import { ExpandableToolbar, MotionSurface, SpringTabs } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { WebThemeKey } from './locales.ts'
import { MotionPlaygroundDrawer } from './MotionPlaygroundDrawer.tsx'
import css from './ThemeSkinBar.module.css'

/** Supported Web-only skin presets (`original` disables v2 overrides for comparison). */
export type WebSkin = 'studio' | 'mono' | 'sage' | 'original'

/** Injected state and actions for {@link ThemeSkinBar}. */
export interface ThemeSkinBarInjected {
  hooks: {
    skin: HostObservable<WebSkin>
    colorScheme: HostObservable<'light' | 'dark'>
  }
  selectSkin: (skin: WebSkin) => void
  toggleColorScheme: () => void
}

/** Composed slot props for {@link ThemeSkinBar}. */
export type ThemeSkinBarProps =
  & PropsRuntime<'shell.overlay'>
  & PropsLocale<'webTheme'>
  & InjectFace<ThemeSkinBarInjected>

const PRESETS: readonly { readonly id: WebSkin; readonly labelKey: WebThemeKey; readonly swatchClass: string | undefined }[] = [
  { id: 'studio', labelKey: 'skin.studio', swatchClass: css.swatchStudio },
  { id: 'mono', labelKey: 'skin.mono', swatchClass: css.swatchMono },
  { id: 'sage', labelKey: 'skin.sage', swatchClass: css.swatchSage },
  { id: 'original', labelKey: 'skin.original', swatchClass: css.swatchOriginal },
]

function SunGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

function MoonGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M13.2 9.9A5.5 5.5 0 0 1 6.1 2.8a5.6 5.6 0 1 0 7.1 7.1Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}

function SparkGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 1.8 9.6 6.4 14.2 8 9.6 9.6 8 14.2 6.4 9.6 1.8 8l4.6-1.6L8 1.8Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  )
}

function PaletteGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 2.2a5.8 5.8 0 1 0 0 11.6c.9 0 1.5-.6 1.5-1.3 0-.4-.2-.8-.2-1.1 0-.6.5-1 1.2-1h1.3A2.2 2.2 0 0 0 14 8.2 5.9 5.9 0 0 0 8 2.2Z" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="5.4" cy="6.6" r="0.8" fill="currentColor" />
      <circle cx="8" cy="5.2" r="0.8" fill="currentColor" />
      <circle cx="10.6" cy="6.6" r="0.8" fill="currentColor" />
    </svg>
  )
}

function CollapseGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6.2 4.5 9.8 8l-3.6 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/**
 * Render a collapsible floating pill at the bottom-right corner for live
 * switching between the Web studio skins, light/dark color schemes, and the
 * Route B spring-physics motion playground drawer.
 * @param props - slot-bound hooks, callbacks, and locale translator.
 * @returns the floating skin switcher bar and motion playground drawer.
 */
export function ThemeSkinBar({ useSkin, useColorScheme, selectSkin, toggleColorScheme, t }: ThemeSkinBarProps) {
  const skin = useSkin(value => value)
  const colorScheme = useColorScheme(value => value)
  const [collapsed, setCollapsed] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const modeLabel = colorScheme === 'dark' ? t('mode.toLight') : t('mode.toDark')

  return (
    <MotionSurface>
      <div className={css.dockAnchor} data-web-skin-bar="">
        <ExpandableToolbar
          className={css.dock}
          role="toolbar"
          ariaLabel={t('toolbar.label')}
        >
          {!collapsed && (
            <>
              <SpringTabs<WebSkin>
                id="web-skin-bar"
                size="sm"
                variant="bare"
                label={t('toolbar.label')}
                value={skin}
                onChange={selectSkin}
                items={PRESETS.map(preset => ({
                  value: preset.id,
                  label: (
                    <>
                      <span className={[css.swatch, preset.swatchClass].filter(Boolean).join(' ')} aria-hidden="true" />
                      <span>{t(preset.labelKey)}</span>
                    </>
                  ),
                }))}
              />
              <span className={css.divider} aria-hidden="true" />
              <button
                type="button"
                className={css.motionButton}
                aria-pressed={drawerOpen}
                aria-label={t('motion.openTooltip')}
                title={t('motion.openTooltip')}
                data-motion-drawer-trigger=""
                onClick={() => { setDrawerOpen(prev => !prev) }}
              >
                <SparkGlyph />
                <span>{t('motion.open')}</span>
              </button>
              <button
                type="button"
                className={css.iconButton}
                aria-label={modeLabel}
                title={modeLabel}
                onClick={toggleColorScheme}
              >
                {colorScheme === 'dark' ? <SunGlyph /> : <MoonGlyph />}
              </button>
            </>
          )}
          <button
            type="button"
            className={css.iconButton}
            aria-label={collapsed ? t('toggle.expand') : t('toggle.collapse')}
            title={collapsed ? t('toggle.expand') : t('toggle.collapse')}
            aria-expanded={!collapsed}
            onClick={() => { setCollapsed(prev => !prev) }}
          >
            {collapsed ? <PaletteGlyph /> : <CollapseGlyph />}
          </button>
        </ExpandableToolbar>
      </div>
      <MotionPlaygroundDrawer
        open={drawerOpen}
        onClose={() => { setDrawerOpen(false) }}
        t={t}
      />
    </MotionSurface>
  )
}
