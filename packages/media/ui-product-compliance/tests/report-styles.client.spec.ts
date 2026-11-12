/** Responsive product navigation and evidence use the report's own available width. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/compliance.module.css', import.meta.url)), 'utf8')

it('keeps one result column and switches multi-product navigation below the report threshold', () => {
  expect(css).toMatch(/\.workbench\s*\{[^}]*grid-template-columns:\s*minmax\(170px, 220px\) minmax\(0, 1fr\);/)
  expect(css).toMatch(/\.workbench\[data-single='true'\]\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);/)
  expect(css).not.toMatch(/\.productPanel\s*\{[^}]*grid-template-columns:/)
  const narrow = /@container compliance-report \(width < 760px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
  expect(narrow).toMatch(/\.queuePanel\s*\{[^}]*display:\s*none;/)
  expect(narrow).toMatch(/\.productSelector\s*\{[^}]*display:\s*block;/)
  expect(css).toMatch(/\.heroEvidence \.evidencePreview\s*\{[^}]*width:\s*100%;/)
  expect(css).toMatch(/@container compliance-report \(max-width: 460px\) \{[\s\S]*?\.findingPosition\s*\{[^}]*grid-column:\s*2;/)
})
