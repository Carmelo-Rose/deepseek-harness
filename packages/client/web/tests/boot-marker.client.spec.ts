// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BOOT_LANG_SCRIPT, BOOT_MARKER_STYLE, bootMarkerMarkup, ensureBootMarkerStyle,
} from '../src/boot-marker.ts'
import { en, zh } from '../src/locales/boot.ts'

const INDEX = resolve(process.cwd(), 'apps/web/index.html')

describe('boot marker', () => {
  it('keeps the SpinKit three-bounce spec and the MIT notice', () => {
    expect(BOOT_MARKER_STYLE).toContain('Copyright (c) 2015 Tobias Ahlin')
    expect(BOOT_MARKER_STYLE).toContain('MIT License')
    expect(BOOT_MARKER_STYLE).toContain('https://github.com/tobiasahlin/SpinKit')
    expect(BOOT_MARKER_STYLE).toContain('animation:dsh-boot-bounce 1.4s infinite ease-in-out both')
    expect(BOOT_MARKER_STYLE).toContain('0%,80%,100%{transform:scale(0)}40%{transform:scale(1)}')
    expect(BOOT_MARKER_STYLE).toContain('animation-delay:-0.32s')
    expect(BOOT_MARKER_STYLE).toContain('animation-delay:-0.16s')
    expect(BOOT_MARKER_STYLE).toContain('animation-delay:0s')
    expect(BOOT_MARKER_STYLE).toContain('background:#FFFFFF')
    expect(BOOT_MARKER_STYLE).toContain('color:#1F2937')
    expect(BOOT_MARKER_STYLE).toContain('background:#111827')
    expect(BOOT_MARKER_STYLE).toContain('color:#E5E7EB')
    expect(BOOT_MARKER_STYLE).toContain('prefers-reduced-motion:reduce')
    expect(BOOT_MARKER_STYLE).toContain('opacity:.6')
    expect(BOOT_MARKER_STYLE).toContain('font-size:24px')
    expect(BOOT_MARKER_STYLE).toContain('font-weight:600')
    expect(BOOT_MARKER_STYLE).toContain('margin:0 0 16px')
    expect(BOOT_MARKER_STYLE).toContain('gap:6px')
    expect(BOOT_MARKER_STYLE).toContain('width:10px')
    expect(BOOT_MARKER_STYLE).toContain('margin:12px 0 0')
    expect(BOOT_MARKER_STYLE).toContain('font-size:14px')
    expect(BOOT_MARKER_STYLE).toContain('opacity:.75')
  })

  it('embeds both languages from the boot dictionaries', () => {
    const markup = bootMarkerMarkup('loading')
    expect(markup).toContain('data-dsh-boot-phase="loading"')
    expect(markup).toContain(zh['boot.wordmark'])
    expect(markup).toContain(zh['boot.preparing'])
    expect(markup).toContain(en['boot.preparing'])
    expect(markup).toContain(zh['boot.loading'])
    expect(markup).toContain(en['boot.loading'])
    expect(bootMarkerMarkup('preparing')).toContain('data-dsh-boot-phase="preparing"')
  })

  it('is inlined in the homepage ahead of the module entry', () => {
    const html = readFileSync(INDEX, 'utf8')
    const marker = html.indexOf('data-dsh-boot')
    const entry = html.indexOf('<script type="module"')
    expect(html).toContain(BOOT_MARKER_STYLE)
    expect(html).toContain(BOOT_LANG_SCRIPT)
    expect(html).toContain(bootMarkerMarkup('loading'))
    expect(marker).toBeGreaterThan(-1)
    expect(marker).toBeLessThan(entry)
  })

  it('does not add a second style element', () => {
    ensureBootMarkerStyle(document)
    ensureBootMarkerStyle(document)
    expect(document.querySelectorAll('#dsh-boot-style')).toHaveLength(1)
  })
})
