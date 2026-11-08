/**
 * Real compliance Host whose parent IPC stop uses profile shutdown.
 * The extra before-shutdown wait keeps the share route up until the parent
 * has observed the draining refusal.
 */
import { prepareProfileShutdown } from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { createProcessShutdown } from '../../../../../apps/cli/src/process-shutdown.ts'
import { installParentIpcShutdown } from '../../../../../apps/cli/src/parent-ipc-shutdown.ts'
import { bootCompliance } from './composition.ts'

const root = process.argv[2]
if (root === undefined || process.send === undefined) {
  throw new Error('parent IPC share child requires a directory and an IPC channel')
}

const probes = Promise.withResolvers<undefined>()
process.on('message', (message: unknown) => {
  if (!isProbesDone(message)) return
  probes.resolve(undefined)
})

try {
  const ctx = await bootCompliance(root, {}, { web: true })
  ctx.on('app-boot/before-shutdown', () => probes.promise, { global: true })
  const started: { release: () => void } = { release() {} }
  const shutdown = createProcessShutdown(async () => {
    started.release()
    await prepareProfileShutdown(ctx)
    await ctx.fiber.dispose()
  })
  started.release = installParentIpcShutdown(() => { shutdown.gracefulStop(0) })
  const port = ctx.webServer.port
  if (port === undefined) throw new Error('share route did not listen')
  process.send({ type: 'ready', port })
} catch (error: unknown) {
  const detail = error instanceof Error ? error.stack ?? error.message : 'startup failed'
  process.stderr.write(`parent-ipc-share-child: ${detail}\n`)
  process.exit(1)
}

/** @param message - raw parent IPC value. @returns whether the parent finished its probes. */
function isProbesDone(message: unknown): boolean {
  if (message === null || typeof message !== 'object' || Array.isArray(message)) return false
  const keys = Object.keys(message)
  return keys.length === 1 && keys[0] === 'type' && Reflect.get(message, 'type') === 'dsh-probes-done'
}
