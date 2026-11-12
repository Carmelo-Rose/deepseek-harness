import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkPackage, isAssetImport, resolveClientImport } from './verify-client-domain-graph.ts'

/** One throwaway `src/client` tree; every case lays out its own files. */
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** Write one fixture file, creating its parent directories. */
function layOut(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-domain-graph-'))
  roots.push(root)
  for (const [rel, source] of Object.entries(files)) {
    const file = join(root, rel)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${source}\n`)
  }
  return root
}

describe('client domain import resolution', () => {
  it('preserves imports that leave src/client from a top-level file', () => {
    expect(resolveClientImport('styles.ts', '../styles/base.css?inline'))
      .toBe('../styles/base.css?inline')
  })

  it('normalizes imports between domains inside src/client', () => {
    expect(resolveClientImport('input/hub.ts', '../queue/store.ts'))
      .toBe('queue/store.ts')
  })
})

describe('client domain layering policy', () => {
  it('lets a contract module face the sibling domain it re-exports', () => {
    const clientDir = layOut({
      'contract/queue.ts': "export type { QueueRow } from '../queue/store.ts'",
      'contract/registry.ts': "export { QueueRegistry } from '../queue/registry.ts'",
    })

    expect(checkPackage('fixture', clientDir)).toEqual([])
  })

  it('lets any layer import static artwork from an assets directory', () => {
    const clientDir = layOut({
      'OnboardingStep.tsx': "import welcome from './assets/welcome.webp'",
      'html/HtmlBody.tsx': "import badge from '../assets/badge.svg?url'",
    })

    expect(checkPackage('fixture', clientDir)).toEqual([])
  })

  it('still rejects a code module imported from an assets directory', () => {
    const clientDir = layOut({ 'OnboardingStep.tsx': "import { art } from './assets/index.ts'" })

    expect(checkPackage('fixture', clientDir)).toEqual([
      {
        file: 'fixture/src/client/OnboardingStep.tsx',
        imported: './assets/index.ts',
        reason: 'top-level non-assembly file imports domain "assets" (only apply/index may assemble)',
      },
    ])
    expect(isAssetImport('../queue/store')).toBe(false)
  })

  it('rejects a domain importing a sibling domain directly', () => {
    const clientDir = layOut({ 'html/HtmlBody.tsx': "import { registry } from '../document/registry.ts'" })

    expect(checkPackage('fixture', clientDir)).toEqual([
      {
        file: 'fixture/src/client/html/HtmlBody.tsx',
        imported: '../document/registry.ts',
        reason: 'domain "html" imports sibling domain "document" (route shared API through contract/)',
      },
    ])
  })

  it('lets a domain import a target inside contract/', () => {
    const clientDir = layOut({ 'html/HtmlBody.tsx': "import { registry } from '../contract/registry.ts'" })

    expect(checkPackage('fixture', clientDir)).toEqual([])
  })

  it('rejects a top-level non-assembly file importing a domain', () => {
    const clientDir = layOut({
      'store.ts': "import { registry } from './document/registry.ts'",
      'face.ts': "import { registry } from './document/registry.ts'",
    })

    expect(checkPackage('fixture', clientDir).map(violation => violation.reason)).toEqual([
      'top-level non-assembly file imports domain "document" (only apply/index may assemble)',
      'top-level non-assembly file imports domain "document" (only apply/index may assemble)',
    ])
  })

  it('lets the assembly files import across domains', () => {
    const clientDir = layOut({
      'index.ts': "import { registry } from './document/registry.ts'",
      'apply.ts': "import { lines } from './text/lines.ts'",
      'index.tsx': "import { registry } from './document/registry.ts'",
    })

    expect(checkPackage('fixture', clientDir)).toEqual([])
  })

  it('ignores imports that stay inside one domain or leave src/client', () => {
    const clientDir = layOut({
      'text/lines.ts': "import { layout } from './layout.ts'",
      'text/body.ts': "import { shared } from '../shared.ts'",
      'contract/text.ts': "import { lines } from '../../outside.ts'",
      'index.ts': "import { styles } from '../styles/base.css?inline'",
    })

    expect(checkPackage('fixture', clientDir)).toEqual([])
  })
})
