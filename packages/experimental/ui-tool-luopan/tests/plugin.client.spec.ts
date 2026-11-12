import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { apply as nodeApply, name } from '../src/index.ts'
import { apply, inject } from '../src/client/index.ts'
import { LuopanListRow } from '../src/client/LuopanListRow.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh } from '../src/client/locales.ts'

interface PresentationCapture {
  slots: SlotRegistry
  dictionaries: Array<{ namespace: string; dictionaries: unknown }>
  localeDisposed: boolean
}

/** Provide the presentation registries and capture the plugin's registrations. */
function providePresentation(ctx: Context): PresentationCapture {
  const slots = new SlotRegistry(ctx)
  slots.register({
    name: 'root',
    children: { 'tool.call.toolview': { kind: 'keyed', scope: 'session' } },
  } as never, () => null)
  const capture: PresentationCapture = {
    slots,
    dictionaries: [],
    localeDisposed: false,
  }
  ctx.provide('locale', {
    register(namespace: string, dictionaries: unknown) {
      capture.dictionaries.push({ namespace, dictionaries })
      return () => { capture.localeDisposed = true }
    },
  })
  return capture
}

describe('ui-tool-luopan plugin', () => {
  it('keeps the node half inert', () => {
    expect(name).toBe('ui-tool-luopan')
    expect(() => { nodeApply() }).not.toThrow()
  })

  it('registers both list cards and their locale dictionaries', async () => {
    expect(inject).toEqual(['slots', 'locale'])
    const ctx = new Context()
    const presentation = providePresentation(ctx)
    await ctx.plugin({ inject: [...inject], apply }).await()
    const entries = presentation.slots.entries('tool.call.toolview')
    expect(entries).toHaveLength(2)
    expect(entries.map(entry => entry.options)).toEqual([
      expect.objectContaining({ key: 'luopan_events' }),
      expect.objectContaining({ key: 'luopan_board' }),
    ])
    expect(entries.map(entry => entry.locale)).toEqual([NS, NS])
    expect(entries.every(entry => entry.component === LuopanListRow)).toBe(true)
    expect(presentation.dictionaries).toEqual([{ namespace: NS, dictionaries: { zh, en, ja, es, fr, de, ru, pt } }])
  })

  it('removes the keyed toolviews when the fiber disposes', async () => {
    const ctx = new Context()
    const presentation = providePresentation(ctx)
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(presentation.slots.entries('tool.call.toolview')).toHaveLength(2)
    await fiber.dispose()
    expect(presentation.slots.entries('tool.call.toolview')).toHaveLength(0)
    expect(presentation.localeDisposed).toBe(true)
  })
})
