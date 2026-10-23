/** Responsive layout contract for the three-pane inspection workbench. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/compliance.module.css', import.meta.url)), 'utf8')
const media = (width: number): string => new RegExp(`@media \\(max-width: ${width}px\\) \\{([\\s\\S]*?)\\n\\}`).exec(css)?.[1] ?? ''

describe('product compliance report layout', () => {
  it('keeps three desktop panes and stacks every primary surface on narrow screens', () => {
    expect(css).toMatch(/\.workbench\s*\{[^}]*grid-template-columns:\s*minmax\(180px, 220px\) minmax\(320px, 1fr\) minmax\(260px, 0\.9fr\);/)
    expect(css).toMatch(/@container compliance-product \(max-width: 520px\) \{[\s\S]*?\.findingOption\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto;/)
    expect(css).toMatch(/@container compliance-report \(max-width: 760px\) \{[\s\S]*?\.workbench\s*\{[^}]*flex-direction:\s*column;/)
    const narrow = media(860)
    expect(narrow).toMatch(/\.workbench\s*\{[^}]*flex-direction:\s*column;/)
    expect(narrow).toMatch(/\.queuePanel\s*\{[^}]*max-height:\s*260px;/)
    const mobile = media(600)
    expect(mobile).toMatch(/\.findingOption\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto;/)
    expect(mobile).toMatch(/\.sheet li\s*\{[^}]*grid-template-columns:\s*10px minmax\(0, 1fr\);/)
    expect(`${narrow}\n${mobile}`).not.toMatch(/display:\s*none/)
  })
})
