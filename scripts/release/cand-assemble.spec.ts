/** Regression coverage for the deployment bundle assembler used by dsh-release. */

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { expect, it } from 'vitest'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const ASSEMBLER = fileURLToPath(new URL('../../.agents/skills/dsh-release/scripts/release/cand-assemble.mjs', import.meta.url))

/** Build an npm tarball whose manifest is available at package/package.json. */
function writePackageTarball(tarball: string, manifest: { name: string; version: string; dependencies?: Record<string, string> }): void {
  const directory = join(dirname(tarball), `fixture-${manifest.name.replaceAll('/', '-')}`)
  const packageDirectory = join(directory, 'package')
  mkdirSync(packageDirectory, { recursive: true })
  writeFileSync(join(packageDirectory, 'package.json'), `${JSON.stringify(manifest)}\n`)
  const result = spawnSync('tar', ['-czf', basename(tarball), '-C', directory, 'package'], { cwd: dirname(tarball), encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`tar failed: ${result.stdout}\n${result.stderr}`)
}

it('pins requested extra bundle dependencies to packed versions and rejects missing packages', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'dsh-cand-assemble-'))
  const tempParent = `${resolve(tmpdir())}${sep}`
  try {
    const resolvedRoot = resolve(tempRoot)
    if (!resolvedRoot.startsWith(tempParent)) throw new Error('fixture escaped the temporary directory')

    const release = join(tempRoot, 'release')
    const tarballs = join(release, 'tarballs')
    mkdirSync(tarballs, { recursive: true })
    const core = '@deepseek-ai/dsh-core'
    const extra = '@deepseek-ai/dsh-extra'
    writeFileSync(join(tarballs, 'pack-manifest.json'), `${JSON.stringify([
      { name: core, version: '0.5.1', file: 'core.tgz', family: 'dsh' },
      { name: extra, version: '0.6.0', file: 'extra.tgz', family: 'dsh' },
    ])}\n`)
    writePackageTarball(join(tarballs, 'core.tgz'), { name: core, version: '0.5.1' })
    writePackageTarball(join(tarballs, 'extra.tgz'), { name: extra, version: '0.6.0' })

    const liveBundle = join(tempRoot, 'live-bundle.tgz')
    writePackageTarball(liveBundle, {
      name: 'baoluo-deployment-bundle',
      version: '1.0.2',
      dependencies: { [core]: '0.1.0' },
    })

    const liveLock = join(tempRoot, 'package-lock.json')
    writeFileSync(liveLock, `${JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': {},
        'node_modules/@deepseek-ai/dsh-core': {},
        'node_modules/is-number': {},
      },
    })}\n`)

    const runAssembler = (extraPackages: string) => spawnSync(process.execPath, [
      '--import', 'tsx/esm', ASSEMBLER, release, liveBundle, liveLock, REPO_ROOT,
    ], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: { ...process.env, DSH_RELEASE_BUNDLE_EXTRA: extraPackages },
    })

    const assembled = runAssembler(extra)
    if (assembled.error) throw assembled.error
    expect(assembled.status, `${assembled.stdout}\n${assembled.stderr}`).toBe(0)

    const bundleFile = 'baoluo-deployment-bundle-1.0.2.tgz'
    const bundleManifest = spawnSync('tar', ['-xOzf', bundleFile, 'package/package.json'], {
      cwd: tarballs,
      encoding: 'utf8',
    })
    if (bundleManifest.error) throw bundleManifest.error
    expect(bundleManifest.status, bundleManifest.stderr).toBe(0)
    const parsedBundle = z.object({ dependencies: z.record(z.string(), z.string()) }).parse(JSON.parse(bundleManifest.stdout))
    expect(parsedBundle.dependencies).toMatchObject({
      [core]: '0.5.1',
      [extra]: '0.6.0',
    })

    const runtimeManifest = z.object({ dependencies: z.record(z.string(), z.string()) })
      .parse(JSON.parse(readFileSync(join(release, 'package.json'), 'utf8')))
    expect(runtimeManifest.dependencies[extra]).toBe('file:tarballs/extra.tgz')

    const missing = '@deepseek-ai/dsh-not-packed'
    const rejected = runAssembler(missing)
    if (rejected.error) throw rejected.error
    expect(rejected.status).not.toBe(0)
    expect(`${rejected.stdout}\n${rejected.stderr}`).toContain(`bundle extra ${missing} is not packed`)
  } finally {
    if (!resolve(tempRoot).startsWith(tempParent)) throw new Error('refusing to remove a fixture outside the temporary directory')
    rmSync(tempRoot, { recursive: true, force: true })
  }
})
