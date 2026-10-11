/** The host entry is inert and the browser entry occupies the sidebar foot only while mounted. */
import { Context, type Fiber } from '@deepseek-ai/cordis'
import { afterEach, expect, it } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { apply as hostApply } from '../src/index.ts'
import { apply, inject } from '../src/client/index.ts'

const owners: Fiber[] = []

afterEach(async () => {
  await Promise.all(owners.splice(0).map(owner => owner.dispose()))
})

it('keeps the host entry inert and names the services it uses', () => {
  expect(hostApply).not.toThrow()
  expect(inject).toEqual(['slots', 'locale'])
})

it('registers the footer action and removes it on dispose', async () => {
  const root = new Context()
  const owner = root.plugin((ctx: Context) => {
    ctx.plugin(SlotRegistry)
    ctx.provide('locale', new LocaleRuntime(ctx))
  })
  owners.push(owner)
  await owner.await()
  const slots = owner.ctx.get('slots') as SlotRegistry
  slots.register({
    name: 'root',
    children: { 'sidebar.footer.action': { kind: 'list', scope: 'root' } },
  }, () => null)
  const fiber = owner.ctx.plugin({ inject, apply })
  await fiber.await()
  expect(slots.entries('sidebar.footer.action')).toHaveLength(1)
  expect(slots.entries('sidebar.footer.action')[0]?.id).toBe('feature-request')
  await fiber.dispose()
  expect(slots.entries('sidebar.footer.action')).toHaveLength(0)
})
