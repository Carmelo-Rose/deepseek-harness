// @vitest-environment jsdom
/** Web-only theme override plugin: style mount ordering, skin attributes, cleanup, and HeroBackdrop rendering. */
import { Context } from '@deepseek-ai/cordis'
import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HeroBackdrop } from '../src/client/HeroBackdrop.tsx'
import { apply } from '../src/client/index.ts'

const PLUGIN_ID = '@deepseek-ai/dsh-client-ui-web-theme'
const contexts = new Set<Context>()

afterEach(async () => {
  for (const ctx of contexts) await ctx.fiber.dispose()
  contexts.clear()
  document.head.querySelectorAll(`style[data-plugin="${PLUGIN_ID}"]`).forEach((node) => { node.remove() })
  delete document.documentElement.dataset.dshWebSkin
  delete document.documentElement.dataset.dshWebSkinActive
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mountWebTheme() {
  const ctx = new Context()
  contexts.add(ctx)
  ctx.provide('theme', {
    getTheme: () => ({ active: { colorScheme: 'light' } }),
    setTheme: () => {},
  })
  ctx.provide('locale', {
    register: () => () => {},
  })
  ctx.provide('slots', {
    inject: (_name: string, factory: () => () => void) => factory(),
    register: () => () => {},
  })
  const fiber = ctx.plugin({ apply })
  await fiber.await()
  return fiber
}

describe('ui-web-theme', () => {
  it('sets the root skin markers, mounts all stylesheets in order, and cleans up on dispose', async () => {
    const fiber = await mountWebTheme()
    expect(document.documentElement.dataset.dshWebSkin).toBe('studio')
    expect(document.documentElement.dataset.dshWebSkinActive).toBe('true')

    const styles = [...document.head.querySelectorAll<HTMLStyleElement>(`style[data-plugin="${PLUGIN_ID}"]`)]
    expect(styles.map(style => style.dataset.pluginCss)).toEqual([
      `${PLUGIN_ID}/workbench-tokens.css`,
      `${PLUGIN_ID}/workbench-surfaces.css`,
      `${PLUGIN_ID}/workbench-motion.css`,
    ])

    await fiber.dispose()
    expect(document.documentElement.dataset.dshWebSkin).toBeUndefined()
    expect(document.documentElement.dataset.dshWebSkinActive).toBeUndefined()
    expect(document.head.querySelectorAll(`style[data-plugin="${PLUGIN_ID}"]`)).toHaveLength(0)
  })

  it('does not throw when document is unavailable', async () => {
    vi.stubGlobal('document', undefined)
    await expect(mountWebTheme()).resolves.toBeDefined()
  })

  it('renders the ambient backdrop only while hero is active', () => {
    const active = render(
      <HeroBackdrop hero>
        <span>content</span>
      </HeroBackdrop>,
    )
    expect(active.container.querySelector('[data-web-hero-backdrop]')).not.toBeNull()
    expect(active.getByText('content')).toBeTruthy()
    active.unmount()

    const inactive = render(
      <HeroBackdrop hero={false}>
        <span>content</span>
      </HeroBackdrop>,
    )
    expect(inactive.container.querySelector('[data-web-hero-backdrop]')).toBeNull()
    expect(inactive.getByText('content')).toBeTruthy()
  })
})
