/**
 * Test-build entry for the drain gate.
 * It is not a `dsh` profile, package bin, or `build:artifacts` output.
 * Assigning `profileShutdownTestHold` here is the only way the hold runs.
 */
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { bootCompliance } from '../../../../packages/media/product-compliance/tests/fixtures/composition.ts'
import { profileShutdownTestHold, runProfile } from '../../src/profile-boot.ts'
import { DRAIN_GATE_SHUTDOWN_BUDGET_MS, holdDrainGate, writeListening } from './hold.ts'

const root = process.argv[2]
if (root === undefined || root === '') {
  throw new Error('drain gate entry requires a private data directory')
}

const listening: { port?: number } = {}
profileShutdownTestHold.timeoutMs = DRAIN_GATE_SHUTDOWN_BUDGET_MS
profileShutdownTestHold.launch = () => bootCompliance(root, {}, { web: true })
profileShutdownTestHold.current = async () => {
  const port = listening.port
  if (port === undefined) throw new Error('drain gate entered before the server listened')
  await holdDrainGate(port)
}

try {
  const { ctx } = await runProfile({
    environment: createLaunchEnvironmentSnapshot([]),
    profile: 'web',
    patchFiles: [],
    args: [],
  })
  const port = ctx.webServer.port
  if (port === undefined) throw new Error('share route did not listen')
  listening.port = port
  writeListening(port)
  // The open port keeps this process up until parent IPC graceful stop, or one POSIX SIGTERM, enters the hold.
  await new Promise<void>(() => {})
} catch (error: unknown) {
  const detail = error instanceof Error ? error.stack ?? error.message : 'drain gate failed'
  process.stderr.write(`drain-gate: ${detail}\n`)
  process.exit(1)
}
