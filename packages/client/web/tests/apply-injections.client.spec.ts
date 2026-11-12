// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { applyIndexInjections } from '../src/apply-injections.ts'

afterEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  delete (globalThis as { __DSH_BOOT__?: unknown }).__DSH_BOOT__
})

it('places body rows before the marker and body-end rows after it', async () => {
  document.body.innerHTML = '<div id="root" data-dsh-boot></div><script type="module" src="/src/main.ts"></script>'
  const loaded: Array<[string, string]> = []
  await applyIndexInjections([
    { kind: 'script', placement: 'head', text: 'window.__Q__=1' },
    { kind: 'style', text: '.dsh-boot{margin:0}' },
    { kind: 'html', placement: 'body', html: '<meta name="body-start">' },
    { kind: 'script', placement: 'body', text: 'window.__B__=1' },
    { kind: 'html', placement: 'head', html: '<meta name="head-row">' },
    { kind: 'script-src', placement: 'body-end', src: '/plugins/boot.js' },
    { kind: 'script', placement: 'body-end', text: 'window.__E__=1' },
    { kind: 'global', name: '__DSH_BOOT__', value: { rev: 1 } },
    { kind: 'script-preload', src: '/plugins/app.js' },
  ], async (src, placement) => { loaded.push([src, placement]) })

  expect(document.head.innerHTML.indexOf('window.__Q__=1')).toBeGreaterThan(-1)
  expect(document.head.querySelector('meta[name="head-row"]')).not.toBeNull()
  expect(document.head.querySelector('style')?.textContent).toContain('margin:0')
  const body = document.body.innerHTML
  const start = body.indexOf('name="body-start"')
  const bodyScript = body.indexOf('window.__B__=1')
  const marker = body.indexOf('data-dsh-boot')
  const moduleScript = body.indexOf('/src/main.ts')
  const end = body.indexOf('window.__E__=1')
  const order = [start, bodyScript, marker, moduleScript, end]
  expect(order.every(at => at >= 0)).toBe(true)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  expect(loaded).toEqual([['/plugins/boot.js', 'body-end']])
  expect((globalThis as { __DSH_BOOT__?: { rev: number } }).__DSH_BOOT__).toEqual({ rev: 1 })
  expect(document.querySelector('link[rel="preload"]')).toBeNull()
})

it('rejects an unknown injection row', async () => {
  await expect(applyIndexInjections([{ kind: 'nope' } as never], async () => {})).rejects.toThrow('unknown index injection row')
})
