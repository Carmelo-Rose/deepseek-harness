import { linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveLinuxNodePtyAddon, resolveWindowsNodePtyAddons, stageNodePtyPrebuilds } from './executable-native-pty.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('resolveLinuxNodePtyAddon', () => {
  it('prefers the manylinux build produced by the release workflow', () => {
    const root = temporaryPackage()
    const built = createAddon(root, 'build', 'Release', 'pty.node')
    createAddon(root, 'prebuilds', 'linux-x64', 'pty.node')

    expect(resolveLinuxNodePtyAddon(root, 'x64')).toBe(built)
  })

  it('uses the target prebuild after an ordinary beta install', () => {
    const root = temporaryPackage()
    const prebuilt = createAddon(root, 'prebuilds', 'linux-arm64', 'pty.node')

    expect(resolveLinuxNodePtyAddon(root, 'arm64')).toBe(prebuilt)
  })

  it('reports both expected locations when no addon is installed', () => {
    const root = temporaryPackage()

    expect(() => resolveLinuxNodePtyAddon(root, 'x64')).toThrow(
      `node-pty addon is absent from both ${join(root, 'build', 'Release', 'pty.node')} and ${join(root, 'prebuilds', 'linux-x64', 'pty.node')}`,
    )
  })
})

describe('resolveWindowsNodePtyAddons', () => {
  it('requires both ConPTY addons from the x64 prebuild', () => {
    const root = temporaryPackage()
    const conpty = createAddon(root, 'prebuilds', 'win32-x64', 'conpty.node')
    const consoleList = createAddon(root, 'prebuilds', 'win32-x64', 'conpty_console_list.node')

    expect(resolveWindowsNodePtyAddons(root, 'x64')).toEqual([conpty, consoleList])
  })

  it('keeps Windows prebuilds already staged by pnpm deploy', async () => {
    const root = temporaryPackage()
    const sourceDirectory = join(root, 'source', 'prebuilds', 'win32-x64')
    const destinationDirectory = join(root, 'staged', 'prebuilds', 'win32-x64')
    for (const name of ['conpty.node', 'conpty_console_list.node', 'conpty/conpty.dll']) {
      const source = join(sourceDirectory, name)
      const destination = join(destinationDirectory, name)
      mkdirSync(dirname(source), { recursive: true })
      mkdirSync(dirname(destination), { recursive: true })
      writeFileSync(source, name)
      linkSync(source, destination)
    }

    await stageNodePtyPrebuilds(sourceDirectory, destinationDirectory)
    expect(resolveWindowsNodePtyAddons(join(root, 'staged'), 'x64')).toEqual([
      join(destinationDirectory, 'conpty.node'), join(destinationDirectory, 'conpty_console_list.node'),
    ])
  })

  it('copies Windows prebuilds missing from the deployed package', async () => {
    const root = temporaryPackage()
    const sourceDirectory = join(root, 'source', 'prebuilds', 'win32-x64')
    const destinationDirectory = join(root, 'staged', 'prebuilds', 'win32-x64')
    createAddon(sourceDirectory, 'conpty.node')
    createAddon(sourceDirectory, 'conpty_console_list.node')

    await stageNodePtyPrebuilds(sourceDirectory, destinationDirectory)
    expect(resolveWindowsNodePtyAddons(join(root, 'staged'), 'x64')).toEqual([
      join(destinationDirectory, 'conpty.node'), join(destinationDirectory, 'conpty_console_list.node'),
    ])
  })

  it('names every missing Windows addon', () => {
    const root = temporaryPackage()

    expect(() => resolveWindowsNodePtyAddons(root, 'x64')).toThrow(
      `Windows node-pty addons are missing: ${join(root, 'prebuilds', 'win32-x64', 'conpty.node')}, ${join(root, 'prebuilds', 'win32-x64', 'conpty_console_list.node')}`,
    )
  })
})

function temporaryPackage(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-node-pty-addon-'))
  roots.push(root)
  return root
}

function createAddon(root: string, ...segments: string[]): string {
  const path = join(root, ...segments)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '')
  return path
}
