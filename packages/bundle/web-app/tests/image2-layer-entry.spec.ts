/** The shipped Web profile pins only composer tools that still register. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

it('does not pin the retired standalone layer-split action', () => {
  const patch = readFileSync(fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)), 'utf8')
  expect(patch).toMatch(/pinnedToolIds: \[image2, image-to-prompt, video-to-prompt\]/)
  expect(patch).not.toContain('image2-layer-split')
})
