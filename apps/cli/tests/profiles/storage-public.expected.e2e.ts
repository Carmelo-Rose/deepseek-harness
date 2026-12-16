/** A real public profile does not require a Web host, lease, model or running Redis. */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import { expect, it, vi } from 'vitest'

it('publishes a catalog through storage-public and rejects unauthorized management reads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-storage-profile-'))
  const repo = fileURLToPath(new URL('../../../../', import.meta.url))
  try {
    const home = join(root, 'home')
    const dir = join(root, 'storage', 'test')
    const source = join(root, 'models')
    const tokenFile = join(root, 'token')
    const token = randomBytes(32).toString('hex')
    await mkdir(join(source, 'A23', '原图'), { recursive: true })
    await mkdir(dir, { recursive: true })
    await writeFile(tokenFile, token)
    await writeFile(join(dir, 'policy.json'), JSON.stringify({
      revision: 1, tenants: [], sources: [{ id: 'styles', kind: 'products', root: source }],
    }))
    await cp(join(repo, 'packages/storage/unified-storage/profile'), join(home, 'profiles/storage-public'), { recursive: true })
    const reservation = createServer()
    reservation.listen(0, '127.0.0.1')
    await once(reservation, 'listening')
    const address = reservation.address()
    await new Promise<void>(resolve => reservation.close(() =>{  resolve() }))
    if (!address || typeof address === 'string') throw new Error('No loopback port')
    const port = address.port
    const launch = resolveExampleLaunch({
      srcBin: join(repo, 'apps/cli/src/bin.ts'), mode: 'lib', configArgs: ['--profile', 'storage-public'],
      env: { DSH_HOME: home, DSH_UNIFIED_ROOT: join(root, 'storage'), DSH_UNIFIED_ENV: 'test',
        DSH_UNIFIED_PORT: String(port), DSH_UNIFIED_TOKEN_FILE: tokenFile, DSH_UNIFIED_REDIS_DISABLED: '1',
        NODE_PATH: undefined, NODE_OPTIONS: undefined, DSH_TELEMETRY_DISABLED: '1' },
    })
    const child = spawn(launch.command, launch.args, {
      cwd: root, env: { ...process.env, ...launch.env }, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true,
    })
    let errors = ''
    child.stderr.on('data', (chunk) => { errors += String(chunk) })
    const closed = new Promise<void>(resolve => child.once('close', () =>{  resolve() }))
    child.on('error', (error) => { errors += error.message })
    try {
      const url = `http://127.0.0.1:${port}/v1/storage`
      await vi.waitFor(async () => {
        const response = await fetch(url, { headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(1000) })
        expect(await response.json(), errors).toMatchObject({
          publicIndexes: [{ id: 'styles', count: 1, status: 'completed' }], overview: { redis: 'offline' },
        })
      }, { timeout: 20000, interval: 150 })
      expect((await fetch(url)).status).toBe(403)
      expect(await readFile(join(dir, 'policy.json'), 'utf8')).not.toContain(token)
    } finally {
      child.kill()
      const force = setTimeout(() => child.kill('SIGKILL'), 5000)
      try { await closed } finally { clearTimeout(force) }
    }
  } finally { await rm(root, { recursive: true, force: true }) }
}, 35000)
