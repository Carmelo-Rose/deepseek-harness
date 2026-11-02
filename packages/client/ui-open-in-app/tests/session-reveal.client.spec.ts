import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { MenuRegistry } from '@deepseek-ai/dsh-client-ui-context-menu/src/client/registry.ts'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { OpenInAppController } from '../src/client/controller.ts'
import { registerSessionReveal } from '../src/client/session-reveal.tsx'
import { en, zh, NS } from '../src/client/locales.ts'

function bench(apps: readonly string[] | null, cwd: string | undefined, developerAllowed = true) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  locale.register(NS, { en, zh }); locale.setLocale('en')
  const registry = new MenuRegistry(vi.fn())
  onTestFinished(() => { registry.dispose() })
  ctx.provide('contextMenus', { register: registry.register.bind(registry) } as never)
  const sessionId = SessionId('captured')
  const list = createSnapshotStore<SessionListState>({ ids: [sessionId], byId: {
    [sessionId]: { id: sessionId, ...(cwd === undefined ? {} : { cwd }), displayTitle: 'Captured', running: false, blank: false, updatedAt: 1, retainedBy: {} },
  }, phase: 'ready', projectionsBySession: {} })
  ctx.provide('sessions', { list } as never)
  const developerAccess = createSnapshotStore(developerAllowed)
  ctx.provide('uiConversation', { developerAccess } as never)
  const controller = new OpenInAppController()
  controller.apps.set(apps)
  const launch = vi.spyOn(controller, 'launch').mockResolvedValue({ kind: 'opened' })
  const report = vi.fn()
  registerSessionReveal(ctx, controller, locale.bind(NS), report)
  return { ctx, registry, sessionId, list, controller, launch, report, developerAccess }
}

it.each([
  [['finder'], '/workspace', 'Show in Finder', false],
  [['explorer'], '/workspace', 'Show in folder', false],
  [['filemanager'], '/workspace', 'Show in folder', false],
  [['vscode'], '/workspace', 'Show in folder', true],
  [null, '/workspace', 'Show in folder', true],
  [['finder'], undefined, 'Show in Finder', true],
] as const)('reveals the captured directory with catalog %j and path %s', async (apps, cwd, label, disabled) => {
  const { registry, sessionId, launch, report } = bench(apps, cwd)
  const menu = registry.resolve({ kind: 'session', value: { sessionId, displayTitle: 'Captured' } })
  expect(menu.source.getSnapshot()[0]).toMatchObject({ label, disabled })
  menu.select('open-in-app.reveal/reveal')
  if (disabled) {
    expect(launch).not.toHaveBeenCalled()
    expect(report).not.toHaveBeenCalled()
  } else {
    expect(launch).toHaveBeenCalledWith(apps?.[0], cwd)
    await vi.waitFor(() => { expect(report).toHaveBeenCalledWith({ kind: 'opened' }) })
  }
})

it('updates Session directory reveal with business access without removing unrelated Session actions', () => {
  const h = bench(null, '/workspace', false)
  const otherAction = vi.fn()
  h.registry.register({ id: 'session.other', target: 'session', order: 1000,
    resolve: () => [{ id: 'other', label: 'Other', run: otherAction }],
  })
  const menu = h.registry.resolve({ kind: 'session', value: { sessionId: h.sessionId, displayTitle: 'Captured' } })
  expect(menu.source.getSnapshot().map(item => item.id)).toEqual(['session.other/other'])
  h.controller.apps.set(['finder'])
  expect(menu.source.getSnapshot().map(item => item.id)).toEqual(['session.other/other'])
  h.developerAccess.set(true)
  expect(menu.source.getSnapshot()).toMatchObject([
    { id: 'open-in-app.reveal/reveal', disabled: false }, { id: 'session.other/other' },
  ])
  h.developerAccess.set(false)
  expect(menu.source.getSnapshot().map(item => item.id)).toEqual(['session.other/other'])
  menu.select('open-in-app.reveal/reveal')
  expect(h.launch).not.toHaveBeenCalled()
  expect(h.report).not.toHaveBeenCalled()
  menu.select('session.other/other')
  expect(otherAction).toHaveBeenCalledOnce()
})
