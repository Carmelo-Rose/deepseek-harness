/** Toast action and banner declarations as CSS text; jsdom has no layout, so the rendering spec cannot show them. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const toastCss = readFileSync(fileURLToPath(new URL('../src/client/Toast.module.css', import.meta.url)), 'utf8')

describe('Toast.module.css', () => {
  it('gives an action a box larger than its glyphs, and opts the banner into pointer events', () => {
    const action = /\.action \{([^}]*)\}/.exec(toastCss)?.[1] ?? ''
    expect(action).toContain('display: inline-block')
    expect(action).toContain('padding: 6px 4px')
    expect(action).not.toContain('display: inline;')
    const banner = /\.toast\[data-banner-action\] \{([^}]*)\}/.exec(toastCss)?.[1] ?? ''
    expect(banner).toContain('pointer-events: auto')
  })
})
