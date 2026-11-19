/**
 * Drain-gate protocol for a test process.
 * Production never calls this module. The test entry assigns
 * {@link holdDrainGate} to `profileShutdownTestHold` in the same process.
 */
import { createInterface } from 'node:readline'

/** Stdout line emitted once the share route is listening and not yet draining. */
export const DRAIN_GATE_LISTENING_PREFIX = 'DRAIN_GATE_LISTENING'

/** Stdout line emitted after shutdown preparation and before fiber disposal. */
export const DRAIN_GATE_READY_LINE = 'DRAIN_GATE_ENTERED READY'

/** Stdin line that lets shutdown continue. */
export const DRAIN_GATE_RELEASE_LINE = 'RELEASE'

/**
 * Shutdown grace used only by the test entry.
 * Production keeps `PROCESS_SHUTDOWN_TIMEOUT_MS` (5 seconds).
 */
export const DRAIN_GATE_SHUTDOWN_BUDGET_MS = 120_000

/**
 * Announce the listening process. The line is one event, not a delay.
 * @param port - bound loopback port.
 * @param output - stdout of this process.
 */
export function writeListening(port: number, output: NodeJS.WritableStream = process.stdout): void {
  output.write(`${DRAIN_GATE_LISTENING_PREFIX} pid=${String(process.pid)} port=${String(port)}\n`)
}

/**
 * Hold shutdown until stdin receives `RELEASE`.
 * The ready line includes this process id and the still-listening port.
 * Closing stdin without that line rejects, and a timer is not a release.
 * @param port - bound loopback port that is still accepting connections.
 * @param input - stdin of this process.
 * @param output - stdout of this process.
 * @returns when the release line arrives.
 * @throws when the port is not a listening port, or stdin ends first.
 */
export async function holdDrainGate(
  port: number,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<void> {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('drain gate requires the listening port')
  }
  output.write(`${DRAIN_GATE_READY_LINE} pid=${String(process.pid)} port=${String(port)}\n`)
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const lines = createInterface({ input, crlfDelay: Infinity })
    const onError = (error: Error): void => { finish(error) }
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      input.off('error', onError)
      lines.close()
      if (error === undefined) resolve()
      else reject(error)
    }
    input.on('error', onError)
    lines.on('line', (line: string) => {
      if (line === DRAIN_GATE_RELEASE_LINE) finish()
    })
    lines.on('close', () => { finish(new Error('drain gate stdin ended before RELEASE')) })
  })
}
