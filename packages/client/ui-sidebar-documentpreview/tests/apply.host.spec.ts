import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished } from 'vitest'
import { apply, Config, inject } from '../src/index.ts'
import { PDF_PAYLOAD_PATH } from '../src/pdf-payload-path.ts'

describe('ui-sidebar-documentpreview host apply', () => {
  it('registers the lazy PDF payload route', async () => {
    const ctx = new Context()
    const routes: Array<{ kind: string; path: string }> = []
    ctx.provide('webServer', {
      register(route: { kind: string; path: string }) {
        routes.push({ kind: route.kind, path: route.path })
        return () => {}
      },
    } as never)
    const fiber = ctx.plugin({
      inject,
      apply: (hostCtx: Context) => {
        apply(hostCtx, Config({
          office: { maxCachedEntries: 8, maxCachedBytes: 64 * 1024 * 1024, maxPending: 8, maxReaders: 32 },
          excel: { maxBytes: 16 * 1024 * 1024, maxCells: 250_000, timeoutMs: 15_000 },
        }))
      },
    })
    onTestFinished(async () => { await fiber.dispose() })
    await fiber.await()
    expect(routes).toEqual([{ kind: 'exact', path: PDF_PAYLOAD_PATH }])
  })
})
