/** Catalog rejection, field checks, and the 512-byte line limit. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { acceptUiAction, loadUiActionCatalog, UI_ACTION_MAX_LINE_BYTES, type UiActionCatalog } from '../src/line.ts'

const catalogText = readFileSync(fileURLToPath(new URL('../ui-action-catalog.json', import.meta.url)), 'utf8')
const catalog = loadUiActionCatalog(catalogText)

describe('ui action catalog', () => {
  it('loads the committed allowlist, including image2 storyboard, retry, and edit', () => {
    expect(catalog.allows('image2', 'storyboard')).toBe(true)
    expect(catalog.allows('image2', 'retry')).toBe(true)
    expect(catalog.allows('image2', 'edit')).toBe(true)
    expect(catalog.allows('inventory-reconciliation', 'reconcile')).toBe(true)
  })

  it('rejects a catalog that is not version 1 JSON', () => {
    expect(() => loadUiActionCatalog('{')).toThrow(/not JSON/)
    expect(() => loadUiActionCatalog('{"v":2,"entries":[]}')).toThrow(/version 1/)
  })

  it('rejects a repeated plugin and action pair', () => {
    const text = JSON.stringify({
      v: 1,
      entries: [
        { plugin: 'image2', pluginLabel: '图片生成', action: 'retry', actionLabel: '重试' },
        { plugin: 'image2', pluginLabel: '图片生成', action: 'retry', actionLabel: '重试' },
      ],
    })
    expect(() => loadUiActionCatalog(text)).toThrow(/duplicate catalog pair image2\/retry/)
  })
})

describe('acceptUiAction', () => {
  const now = 1731600000000

  it('keeps a catalogued click and omits target when the click has none', () => {
    expect(acceptUiAction({ plugin: 'image2', action: 'edit' }, catalog, now))
      .toBe('{"v":1,"at":1731600000000,"plugin":"image2","action":"edit"}')
  })

  it('keeps a short target and the caller clock', () => {
    expect(acceptUiAction({
      plugin: 'image2', action: 'retry', target: 'job_abc', at: 1731600000000,
    }, catalog, 1)).toBe('{"v":1,"at":1731600000000,"plugin":"image2","action":"retry","target":"job_abc"}')
  })

  it('drops an unknown plugin or action', () => {
    expect(acceptUiAction({ plugin: 'missing', action: 'retry' }, catalog, now)).toBeUndefined()
    expect(acceptUiAction({ plugin: 'image2', action: 'not-a-button' }, catalog, now)).toBeUndefined()
  })

  it('drops an illegal or overlong target', () => {
    expect(acceptUiAction({ plugin: 'image2', action: 'retry', target: '../secret' }, catalog, now)).toBeUndefined()
    expect(acceptUiAction({ plugin: 'image2', action: 'retry', target: 'a'.repeat(65) }, catalog, now)).toBeUndefined()
    expect(acceptUiAction({ plugin: 'image2', action: 'retry', target: '' }, catalog, now)).toBeUndefined()
  })

  it('drops a line that would exceed 512 bytes', () => {
    const action = 'a'.repeat(UI_ACTION_MAX_LINE_BYTES)
    const longCatalog: UiActionCatalog = {
      entries: [],
      allows: (plugin, candidate) => plugin === 'image2' && candidate === action,
    }
    expect(acceptUiAction({ plugin: 'image2', action }, longCatalog, now)).toBeUndefined()
  })

  it('drops a click when the backend clock is not a safe millisecond time', () => {
    expect(acceptUiAction({ plugin: 'image2', action: 'edit' }, catalog, -1)).toBeUndefined()
    expect(acceptUiAction({ plugin: 'image2', action: 'edit' }, catalog, 1.5)).toBeUndefined()
  })

  it('drops a request whose fields are the wrong type', () => {
    expect(acceptUiAction(null, catalog, now)).toBeUndefined()
    expect(acceptUiAction({ plugin: 'image2', action: 'retry', at: -1 }, catalog, now)).toBeUndefined()
    expect(acceptUiAction({ plugin: 'image2', action: 'retry', prompt: 'secret' }, catalog, now)).toBeUndefined()
  })
})
