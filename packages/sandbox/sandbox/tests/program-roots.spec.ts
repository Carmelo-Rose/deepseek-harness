/**
 * Program-directory discovery. Fixtures live under the platform temp dir so
 * the walk cannot treat this checkout as their repository root.
 */

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, parse, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  collapseProgramRoots,
  discoverProgramRoots,
  isLexicallyInsideProgram,
  isPathInsideProgram,
  programRoots,
  programRootsStrictlyInside,
  targetInsideProgramRoots,
  workspaceOverlapsProgram,
} from '@deepseek-ai/dsh-sandbox'

// Predicates compare with the host separator, and a volume root canonicalizes to
// the host's root spelling, so lexical fixtures start at this volume's root.
const fixtureRoot = parse(process.cwd()).root

function fixturePath(...parts: string[]): string {
  return join(fixtureRoot, ...parts)
}

const scratch: string[] = []
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-program-roots-'))
  scratch.push(dir)
  return dir
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value))
}

describe('programRoots', () => {
  it('caches the directories that contain this module', () => {
    const moduleFile = fileURLToPath(import.meta.url)
    expect(programRoots()).toBe(programRoots())
    expect(isPathInsideProgram(moduleFile)).toBe(true)
    if (!moduleFile.split(sep).includes('node_modules')) {
      expect(discoverProgramRoots(moduleFile)).toEqual([harnessRoot(moduleFile)])
    }
  })
})

describe('discoverProgramRoots', () => {
  it('uses the source checkout root and skips invalid manifests beneath it', () => {
    const root = tempDir()
    const start = join(root, 'num', 'arr', 'nulljson', 'scalar', 'start')
    mkdirSync(start, { recursive: true })
    writeJson(join(root, 'package.json'), { name: '@deepseek-ai/dsh-root' })
    writeJson(join(root, 'num', 'package.json'), { name: 1 })
    writeFileSync(join(root, 'num', 'arr', 'package.json'), '[]')
    writeFileSync(join(root, 'num', 'arr', 'nulljson', 'package.json'), 'null')
    writeFileSync(join(root, 'num', 'arr', 'nulljson', 'scalar', 'package.json'), 'true')
    writeFileSync(join(root, 'num', 'arr', 'nulljson', 'scalar', 'start', 'broken.json'), '{')
    expect(discoverProgramRoots(join(start, 'index.ts'))).toEqual([realpathSync.native(root)])
  })

  it('stops at node_modules and keeps the nearest installed package', () => {
    const root = tempDir()
    const pkg = join(root, 'node_modules', 'leftpad')
    mkdirSync(join(pkg, 'lib'), { recursive: true })
    writeJson(join(root, 'package.json'), { name: '@deepseek-ai/dsh-root' })
    writeJson(join(pkg, 'package.json'), { name: 'leftpad' })
    expect(discoverProgramRoots(join(pkg, 'lib', 'index.js'))).toEqual([realpathSync.native(pkg)])
  })

  it('falls back to the start directory when no package manifest exists', () => {
    const start = join(tempDir(), 'a', 'b')
    mkdirSync(start, { recursive: true })
    expect(discoverProgramRoots(join(start, 'index.js'))).toEqual([realpathSync.native(start)])
    const modules = join(tempDir(), 'node_modules')
    mkdirSync(modules)
    expect(discoverProgramRoots(join(modules, 'mod.js'))).toEqual([realpathSync.native(modules)])
  })

  it('protects an installed @deepseek-ai scope, its dsh packages, and their real paths', () => {
    const root = tempDir()
    const scope = join(root, 'node_modules', '@deepseek-ai')
    const store = join(root, 'store', 'dsh-sandbox')
    mkdirSync(join(scope, 'dsh'), { recursive: true })
    mkdirSync(join(scope, 'dsh-fs'), { recursive: true })
    mkdirSync(join(scope, 'other'), { recursive: true })
    mkdirSync(store, { recursive: true })
    symlinkSync(store, join(scope, 'dsh-sandbox'))
    // The package directory exists through the symlink, so canonicalization
    // follows it out of node_modules. Discovery still has to see the scope.
    mkdirSync(join(scope, 'dsh-sandbox', 'lib'), { recursive: true })
    const moduleFile = join(scope, 'dsh-sandbox', 'lib', 'index.js')
    const found = discoverProgramRoots(moduleFile)
    expect(found).toContain(realpathSync.native(scope))
    expect(found).toContain(realpathSync.native(join(scope, 'dsh')))
    expect(found).toContain(realpathSync.native(join(scope, 'dsh-fs')))
    expect(found).toContain(realpathSync.native(store))
    expect(found).not.toContain(realpathSync.native(join(scope, 'other')))
  })

  it('records a hoisted scope beside a .pnpm store path', () => {
    const root = tempDir()
    const hoisted = join(root, 'node_modules', '@deepseek-ai')
    const inner = join(root, 'node_modules', '.pnpm', 'pkg', 'node_modules', '@deepseek-ai', 'dsh-sandbox')
    mkdirSync(join(hoisted, 'dsh-sandbox'), { recursive: true })
    mkdirSync(join(inner, 'lib'), { recursive: true })
    const found = discoverProgramRoots(join(inner, 'lib', 'index.js'))
    expect(found).toContain(realpathSync.native(hoisted))
    expect(found).toContain(realpathSync.native(join(hoisted, 'dsh-sandbox')))
    expect(found).toContain(realpathSync.native(dirname(inner)))
    expect(found).toContain(realpathSync.native(inner))
  })

  it('keeps an unreadable scope directory when its children cannot be listed', () => {
    const root = tempDir()
    const scope = join(root, 'node_modules', '@deepseek-ai')
    mkdirSync(join(root, 'node_modules'), { recursive: true })
    writeFileSync(scope, 'not-a-directory')
    expect(discoverProgramRoots(join(scope, 'dsh-sandbox', 'index.js'))).toEqual([realpathSync.native(scope)])
  })

  it('ignores a missing hoisted scope for a .pnpm path', () => {
    const root = tempDir()
    const inner = join(root, 'node_modules', '.pnpm', 'pkg', 'node_modules', '@deepseek-ai', 'dsh')
    mkdirSync(inner, { recursive: true })
    const found = discoverProgramRoots(join(inner, 'index.js'))
    expect(found).not.toContain(join(root, 'node_modules', '@deepseek-ai'))
    expect(found).toContain(realpathSync.native(dirname(inner)))
  })

  it('keeps the nearest named package when no harness root is visible', () => {
    const root = tempDir()
    const named = join(root, 'empty', 'named')
    mkdirSync(join(named, 'blank'), { recursive: true })
    writeFileSync(join(root, 'package.json'), '{')
    writeJson(join(root, 'empty', 'package.json'), {})
    writeJson(join(named, 'package.json'), { name: 'leftpad' })
    expect(discoverProgramRoots(join(named, 'blank', 'index.js'))).toEqual([realpathSync.native(named)])
  })
})

describe('program path predicates', () => {
  const roots = [fixturePath('opt', 'dsh'), fixturePath('opt', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-sandbox')]

  it('treats a program directory and its children as inside, and rejects a prefix sibling', () => {
    expect(isPathInsideProgram(fixturePath('opt', 'dsh'), roots)).toBe(true)
    expect(isPathInsideProgram(fixturePath('opt', 'dsh', 'packages', 'sandbox', 'src', 'index.ts'), roots)).toBe(true)
    expect(isPathInsideProgram(fixturePath('opt', 'dsh-extra', 'file'), roots)).toBe(false)
    expect(isPathInsideProgram(fixturePath('opt', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-sandbox', 'lib', 'index.js'), roots)).toBe(true)
    expect(isPathInsideProgram(fixturePath('tmp', 'project'), [])).toBe(false)
  })

  it('reports overlap in either direction and lists only strict descendants', () => {
    expect(workspaceOverlapsProgram(fixturePath('opt', 'dsh', 'packages'), roots)).toBe(true)
    expect(workspaceOverlapsProgram(fixturePath('opt'), roots)).toBe(true)
    expect(workspaceOverlapsProgram(fixturePath('opt', 'dsh'), roots)).toBe(true)
    expect(workspaceOverlapsProgram(fixturePath('var', 'project'), roots)).toBe(false)
    expect(programRootsStrictlyInside(fixturePath('opt', 'dsh'), roots)).toEqual([fixturePath('opt', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-sandbox')])
    expect(programRootsStrictlyInside(fixturePath('opt', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-sandbox'), roots)).toEqual([])
    expect(programRootsStrictlyInside(fixtureRoot, roots)).toEqual(roots)
  })

  it('folds case on Windows and does not treat a differently cased root as its own child', () => {
    const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    try {
      const roots = [fixturePath('opt', 'dsh'), fixturePath('opt', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-sandbox')]
      expect(isPathInsideProgram(fixturePath('OPT', 'DSH', 'file'), roots)).toBe(true)
      expect(isPathInsideProgram(fixturePath('OPT', 'DSH-extra', 'file'), roots)).toBe(false)
      expect(workspaceOverlapsProgram(fixturePath('OPT'), roots)).toBe(true)
      expect(programRootsStrictlyInside(fixturePath('OPT', 'DSH'), roots)).toEqual([fixturePath('opt', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-sandbox')])
      expect(programRootsStrictlyInside(fixturePath('opt', 'dsh'), [fixturePath('OPT', 'DSH')])).toEqual([])
    } finally {
      platform.mockRestore()
    }
  })
})

describe('collapsed program roots', () => {
  const store = fixturePath('proj', 'node_modules', '.pnpm')
  const packageA = join(store, 'a', 'node_modules', '@deepseek-ai', 'dsh-a')
  const packages = [
    packageA,
    join(store, 'b', 'node_modules', '@deepseek-ai', 'dsh-b'),
    join(store, 'c', 'node_modules', '@deepseek-ai', 'dsh-c'),
  ]
  const scope = fixturePath('proj', 'node_modules', '@deepseek-ai')
  const external = fixturePath('store', 'dsh-sandbox')

  it('merges one .pnpm store, drops nested roots, and still covers every original package', () => {
    const realpath = vi.spyOn(realpathSync, 'native')
    const collapsed = collapseProgramRoots([...packages, join(scope, 'dsh-a'), scope, external, packageA])
    expect(realpath).not.toHaveBeenCalled()
    realpath.mockRestore()
    expect(collapsed).toEqual([store, scope, external])
    for (const root of packages) {
      expect(isLexicallyInsideProgram(join(root, 'src', 'index.js'), collapsed)).toBe(true)
    }
    expect(isLexicallyInsideProgram(join(scope, 'dsh-a', 'src', 'index.js'), collapsed)).toBe(true)
    expect(isLexicallyInsideProgram(join(external, 'src', 'index.js'), collapsed)).toBe(true)
    expect(isLexicallyInsideProgram(fixturePath('proj', 'node_modules', '.pnpm-extra', 'file'), collapsed)).toBe(false)
    expect(isLexicallyInsideProgram(fixturePath('elsewhere', 'file'), collapsed)).toBe(false)
  })

  it('keeps distinct .pnpm stores and does not stat while comparing prefixes', async () => {
    const other = fixturePath('other', 'node_modules', '.pnpm')
    const collapsed = collapseProgramRoots([join(store, 'a', 'dsh-a'), join(other, 'b', 'dsh-b')])
    expect(collapsed).toEqual([store, other])
    const sameDirectory = vi.fn(async (_targetKey: string, _root: string) => false)
    await expect(targetInsideProgramRoots(join(packageA, 'src', 'index.js'), packages, sameDirectory)).resolves.toBe(true)
    expect(sameDirectory).not.toHaveBeenCalled()
    sameDirectory.mockResolvedValue(false)
    await expect(targetInsideProgramRoots(fixturePath('elsewhere', 'file'), packages, sameDirectory)).resolves.toBe(false)
    expect(sameDirectory).toHaveBeenCalledTimes(1)
    sameDirectory.mockReset()
    sameDirectory.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await expect(targetInsideProgramRoots(fixturePath('elsewhere', 'file'), [external, fixturePath('opt', 'other')], sameDirectory)).resolves.toBe(true)
    expect(sameDirectory).toHaveBeenCalledTimes(2)
    await expect(targetInsideProgramRoots(fixturePath('elsewhere', 'file'), [], sameDirectory)).resolves.toBe(false)
  })

  it('folds a .pnpm store on Windows, including a differently cased copy', () => {
    const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    try {
      const upper = fixturePath('PROJ', 'node_modules', '.PNPM')
      const collapsed = collapseProgramRoots([
        join(upper, 'a', 'node_modules', '@deepseek-ai', 'dsh-a'),
        fixturePath('proj', 'node_modules', '.pnpm', 'b', 'dsh-b'),
        fixturePath('PROJ', 'node_modules', '@deepseek-ai'),
        fixturePath('proj', 'node_modules', '@deepseek-ai', 'dsh-a'),
      ])
      expect(collapsed).toEqual([upper, fixturePath('PROJ', 'node_modules', '@deepseek-ai')])
      expect(isLexicallyInsideProgram(fixturePath('proj', 'node_modules', '.pnpm', 'a', 'file'), collapsed)).toBe(true)
      expect(isLexicallyInsideProgram(fixturePath('proj', 'node_modules', '.pnpm-extra', 'file'), collapsed)).toBe(false)
    } finally {
      platform.mockRestore()
    }
  })
})

function harnessRoot(moduleFile: string): string {
  let dir = dirname(moduleFile)
  for (;;) {
    const manifest = join(dir, 'package.json')
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(manifest, 'utf8'))
    } catch (_unreadableManifest) {
      // Keep walking while this ancestor has no readable manifest.
    }
    if (typeof parsed === 'object' && parsed !== null && 'name' in parsed && parsed.name === '@deepseek-ai/dsh-root') {
      return realpathSync.native(dir)
    }
    const parent = dirname(dir)
    if (parent === dir) throw new Error(`no @deepseek-ai/dsh-root ancestor of ${moduleFile}`)
    dir = parent
  }
}
