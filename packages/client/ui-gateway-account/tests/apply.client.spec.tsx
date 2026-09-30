// @vitest-environment jsdom
/** The gateway launcher holds the Settings seat against a tenant's built-in account menu. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, vi } from 'vitest'
import { ClientRoster, createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'

const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')) as {
  name: string
  dsh: { client: { inject: string[] } }
}
// Gateway tenants mount this row through the standalone deployment tenant overlay, outside the shipped web bundles.
const test = createClientTest({ roster: ClientRoster.of([...webApp.rows, {
  name: manifest.name, inject: manifest.dsh.client.inject, immediately: false,
}]) })

afterEach(() => { vi.unstubAllGlobals() })

const holder = () => <div />

test('holds the Settings seat against a priority-less occupant and hands it back on unload', async ({ start }) => {
  const c = await start()
  expect(c.ctx.slots.entries('settings.launcher').map(entry => entry.locale)).toEqual(['gatewayAccount'])
  // ui-settings-account registers the same seat without a priority once its account Host service answers.
  const release = c.ctx.slots.register({ name: 'settings.launcher', locale: 'settings.account' }, holder)
  try {
    expect(c.ctx.slots.entriesOfSlot('settings.launcher').map(entry => entry.locale)).toEqual(['gatewayAccount'])
    await c.unload(manifest.name)
    expect(c.ctx.slots.entriesOfSlot('settings.launcher').map(entry => entry.locale)).toEqual(['settings.account'])
    expect(c.ctx.slots.entries('settings.launcher')).toHaveLength(1)
  } finally {
    release()
  }
}, 60_000)
