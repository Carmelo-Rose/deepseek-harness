/** Shipped Web composition no longer mounts hosted feature requests. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

it('does not mount the hosted feature-request plugin', () => {
  const patch = readFileSync(fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)), 'utf8')
  const manifest = readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')
  expect(patch).not.toMatch(/ui-feature-request/)
  expect(patch).not.toMatch(/dsh-client-ui-feature-request/)
  expect(manifest).not.toMatch(/dsh-client-ui-feature-request/)
})
