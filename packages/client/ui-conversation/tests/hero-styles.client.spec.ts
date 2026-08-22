/** Home hero Logo animation contract. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/skeleton/HeroShell.module.css', import.meta.url)), 'utf8')

describe('HeroShell.module.css', () => {
  it('restores the logo wobble only on hover when motion is allowed', () => {
    expect(css).toMatch(/\.brandLogo\s*\{[^}]*transform-origin:\s*50% 60%;/s)
    expect(css).toMatch(
      // oxlint-disable-next-line @stylistic/max-len
      /@keyframes hero-logo-wobble\s*\{\s*0%, 100%\s*\{\s*transform:\s*translate\(0, 0\) rotate\(0deg\);\s*}\s*35%\s*\{\s*transform:\s*translate\(-1px, -1px\) rotate\(-5deg\);\s*}\s*70%\s*\{\s*transform:\s*translate\(1px, 0\) rotate\(3deg\);\s*}/s,
    )
    expect(css).toMatch(
      // oxlint-disable-next-line @stylistic/max-len
      /@media \(hover: hover\) and \(prefers-reduced-motion: no-preference\)\s*\{\s*\.brandLogoHitbox:hover \.brandLogo\s*\{\s*animation:\s*hero-logo-wobble var\(--ds-transition-duration-slow\) var\(--ds-ease-in-out\);/s,
    )
  })
})
