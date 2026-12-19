/** The preference follows namespace availability, business-admin access, and plugin disposal. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { apply as settingsApply, inject as settingsInject } from '@deepseek-ai/dsh-client-ui-settings/client'
import { apply, inject } from '../src/client/index.ts'
import { apply as hostApply } from '../src/index.ts'
import type { UploadInjected } from '../src/client/UploadRow.tsx'

interface Boot {
  ctx: Context
  slots: SlotRegistry
  describe: ReturnType<typeof vi.fn>
  remote: TestRemote
  access: SnapshotStore<boolean>
}

async function boot(visible: boolean): Promise<Boot> {
  const ctx = new Context()
  const access = createSnapshotStore(visible)
  ctx.provide('uiConversation', { developerAccess: access })
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', new LocaleRuntime(ctx))
  const describe = vi.fn(async () => ({ ok: true as const, value: {
    writable: true, hasDocument: true,
    namespaces: [] as { ns: string; schema: object; value: object; applies: 'live'; secrets: never[]; revision: number }[],
  } }))
  const remote = new TestRemote(ctx, { settings: { describe } })
  await ctx.plugin({ inject: [...settingsInject], apply: settingsApply }).await()
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({ name: 'root', children: {
    'settings.general.group.data.item': { kind: 'list', scope: 'root' },
    'shell.overlay': { kind: 'list', scope: 'root' },
  } } as never, () => null)
  return { ctx, slots, describe, remote, access }
}

function serveUpload(describe: Boot['describe'], enabled = true): void {
  describe.mockResolvedValue({ ok: true, value: { writable: true, hasDocument: true, namespaces: [{
    ns: 'session-log-deepseek', schema: { type: 'object', dict: { enabled: { type: 'boolean' } } }, value: { enabled }, applies: 'live', secrets: [], revision: 1,
  }] } })
}

it('adds the last General row only while served and removes all contributions on disposal', async () => {
  expect(hostApply).not.toThrow()
  const { ctx, slots, describe, remote } = await boot(true)
  try {
    const fiber = ctx.plugin({ inject, apply })
    await fiber.await()
    await ctx.configForms.describe().ensure()
    expect(slots.entries('settings.general.group.data.item')).toHaveLength(0)
    describe.mockResolvedValue({ ok: true, value: { writable: true, hasDocument: true, namespaces: [{
      ns: 'session-log-deepseek', schema: {}, value: { enabled: true }, applies: 'live', secrets: [], revision: 1,
    }] } })
    remote.emit('settings/document-updated', ['session-log-deepseek', 1])
    await vi.waitFor(() => { expect(slots.entries('settings.general.group.data.item')).toHaveLength(1) })
    expect(slots.entries('settings.general.group.data.item')[0]!.options).toMatchObject({ id: 'session-log-deepseek', order: 90 })
    expect(slots.entries('shell.overlay')).toHaveLength(1)
    const row = slots.entries('settings.general.group.data.item')[0]!
    const face = row.inject!() as UploadInjected & Record<string, unknown>
    const form = ctx.configForms.get('session-log-deepseek')
    const set = vi.spyOn(form, 'set').mockResolvedValue(false)
    await face.setEnabled(false)
    expect(set).toHaveBeenCalledWith('enabled', false)
    expect(face.hooks.mutation.getSnapshot().notice).toBe('failed')
    const toast = slots.entries('shell.overlay')[0]!.inject!() as UploadInjected & Record<string, unknown>
    expect(toast.hooks.mutation).toBe(face.hooks.mutation)
    toast.dismiss()
    expect(face.hooks.mutation.getSnapshot().notice).toBeNull()
    describe.mockResolvedValue({ ok: true, value: { writable: true, hasDocument: true, namespaces: [] } })
    remote.emit('settings/document-updated', ['session-log-deepseek', 2])
    await vi.waitFor(() => { expect(slots.entries('settings.general.group.data.item')).toHaveLength(0) })
    await fiber.dispose()
    expect(slots.entries('shell.overlay')).toHaveLength(0)
  } finally {
    await ctx.fiber.dispose()
  }
})

it('hides the upload row until business-admin access is granted and does not write enabled', async () => {
  const { ctx, slots, describe, remote, access } = await boot(false)
  try {
    const fiber = ctx.plugin({ inject, apply })
    await fiber.await()
    await ctx.configForms.describe().ensure()
    serveUpload(describe)
    remote.emit('settings/document-updated', ['session-log-deepseek', 1])
    await vi.waitFor(() => {
      expect(ctx.configForms.get('session-log-deepseek').getSnapshot().value).toEqual({ enabled: true })
    })
    expect(slots.entries('settings.general.group.data.item')).toHaveLength(0)
    expect(slots.entries('shell.overlay')).toHaveLength(1)
    const form = ctx.configForms.get('session-log-deepseek')
    const set = vi.spyOn(form, 'set')
    access.set(true)
    expect(slots.entries('settings.general.group.data.item')).toHaveLength(1)
    access.set(false)
    expect(slots.entries('settings.general.group.data.item')).toHaveLength(0)
    expect(set).not.toHaveBeenCalled()
    expect(form.getSnapshot().value).toEqual({ enabled: true })
    await fiber.dispose()
    expect(slots.entries('shell.overlay')).toHaveLength(0)
  } finally {
    await ctx.fiber.dispose()
  }
})
