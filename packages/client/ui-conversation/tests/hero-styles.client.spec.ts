/** Home hero fish animation contract. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/skeleton/HeroShell.module.css', import.meta.url)), 'utf8')

describe('HeroShell.module.css', () => {
  it('restores the fish swim only on hover when motion is allowed', () => {
    expect(css).toMatch(/\.fish\s*\{[^}]*transform-origin:\s*50% 60%;/s)
    expect(css).toMatch(
      // oxlint-disable-next-line @stylistic/max-len
      /@keyframes hero-fish-swim\s*\{\s*0%,\s*100%\s*\{\s*transform:\s*none;\s*}\s*35%\s*\{\s*transform:\s*rotate\(-4deg\) translate\(-0\.4px, -0\.9px\);\s*}\s*70%\s*\{\s*transform:\s*rotate\(1\.6deg\) translate\(0\.3px, 0\.2px\);\s*}\s*\}/s,
    )
    expect(css).toMatch(
      // oxlint-disable-next-line @stylistic/max-len
      /@media \(hover: hover\) and \(prefers-reduced-motion: no-preference\)\s*\{\s*\.fishHitbox:hover \.fish\s*\{\s*animation:\s*hero-fish-swim 1\.6s ease-in-out infinite;/s,
    )
  })
})
