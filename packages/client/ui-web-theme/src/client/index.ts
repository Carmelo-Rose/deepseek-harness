/**
 * Web-only workbench theme plugin, browser half: mounts the multi-preset
 * stylesheets after ui-theme, registers an ambient Hero backdrop in
 * `conversation.hero.frame`, and registers a live skin switcher pill in
 * `shell.overlay`.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import tokensCss from '../styles/workbench-tokens.css?inline'
import surfacesCss from '../styles/workbench-surfaces.css?inline'
import motionCss from '../styles/workbench-motion.css?inline'
import { HeroBackdrop } from './HeroBackdrop.tsx'
import { ThemeSkinBar, type WebSkin } from './ThemeSkinBar.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from './locales.ts'

const PLUGIN_ID = '@deepseek-ai/dsh-client-ui-web-theme'
const SKIN_STORAGE_KEY = 'dsh.web.skin'
const DEFAULT_SKIN: WebSkin = 'studio'

const STYLES = [
  ['workbench-tokens.css', tokensCss],
  ['workbench-surfaces.css', surfacesCss],
  ['workbench-motion.css', motionCss],
] as const

function isWebSkin(value: unknown): value is WebSkin {
  return value === 'studio' || value === 'mono' || value === 'sage' || value === 'original'
}

function readStoredSkin(): WebSkin {
  try {
    const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem(SKIN_STORAGE_KEY)
    return isWebSkin(stored) ? stored : DEFAULT_SKIN
  } catch (error) {
    // Storage access can throw in restricted browser contexts; fall back to default.
    void error
    return DEFAULT_SKIN
  }
}

function writeStoredSkin(skin: WebSkin): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(SKIN_STORAGE_KEY, skin)
  } catch (error) {
    // Ignore storage write failures when cookies/storage are blocked.
    void error
  }
}

function applyRootSkinAttributes(skin: WebSkin): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (skin === 'original') {
    delete root.dataset.dshWebSkin
    delete root.dataset.dshWebSkinActive
    return
  }
  root.dataset.dshWebSkin = skin
  root.dataset.dshWebSkinActive = 'true'
}

function createSkinObservable(ctx: ClientContext): {
  observable: HostObservable<WebSkin>
  setSkin: (skin: WebSkin) => void
} {
  let current: WebSkin = readStoredSkin()
  const listeners = new Set<() => void>()

  if (typeof document !== 'undefined') {
    ctx.effect(() => {
      const root = document.documentElement
      const previousSkin = root.dataset.dshWebSkin
      const previousActive = root.dataset.dshWebSkinActive
      applyRootSkinAttributes(current)
      return () => {
        if (previousSkin === undefined) delete root.dataset.dshWebSkin
        else root.dataset.dshWebSkin = previousSkin
        if (previousActive === undefined) delete root.dataset.dshWebSkinActive
        else root.dataset.dshWebSkinActive = previousActive
      }
    }, 'ui-web-theme: root skin attributes')
  }

  const setSkin = (next: WebSkin): void => {
    if (current === next) return
    current = next
    writeStoredSkin(next)
    applyRootSkinAttributes(next)
    for (const listener of listeners) listener()
  }

  const observable: HostObservable<WebSkin> = {
    getSnapshot: () => current,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  return { observable, setSkin }
}

function createColorSchemeObservable(ctx: ClientContext): HostObservable<'light' | 'dark'> {
  let current: 'light' | 'dark' = ctx.theme.getTheme().active.colorScheme
  return {
    getSnapshot: () => current,
    subscribe: listener => ctx.on('theme/change', (snapshot) => {
      const next = snapshot.active.colorScheme
      if (next === current) return
      current = next
      listener()
    }),
  }
}

function installWebThemeStyles(ctx: ClientContext): void {
  if (typeof document === 'undefined') return
  for (const [name, css] of STYLES) {
    ctx.effect(() => {
      const tag = document.createElement('style')
      tag.dataset.plugin = PLUGIN_ID
      tag.dataset.pluginCss = `${PLUGIN_ID}/${name}`
      tag.textContent = css
      document.head.appendChild(tag)
      return () => { tag.remove() }
    }, `ui-web-theme: ${name} stylesheet`)
  }
}

/** Required services: theme (mount order & light/dark toggle), slots, and locale. */
export const inject = ['theme', 'slots', 'locale']

/**
 * Mount Web-only theme override stylesheets, register the Hero backdrop, and
 * register the floating live skin switcher bar.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register('webTheme', { zh, en, ja, es, fr, de, ru, pt }), 'ui-web-theme: locales')
  installWebThemeStyles(ctx)

  const { observable: skin, setSkin } = createSkinObservable(ctx)
  const colorScheme = createColorSchemeObservable(ctx)

  ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
    name: 'conversation.hero.frame',
    id: 'web-workbench-backdrop',
  }, HeroBackdrop))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'web-theme-skin-bar',
    locale: 'webTheme',
    inject: () => ({
      hooks: { skin, colorScheme },
      selectSkin: setSkin,
      toggleColorScheme: () => {
        const next = ctx.theme.getTheme().active.colorScheme === 'dark' ? 'light' : 'dark'
        ctx.theme.setTheme(next)
      },
    }),
  }, ThemeSkinBar))
}
