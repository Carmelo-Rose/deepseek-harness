/**
 * Parent-process IPC stop for supervisors that cannot deliver SIGTERM.
 * The listener is absent unless this process was spawned with an IPC channel
 * and `DSH_PARENT_IPC_SHUTDOWN` is `1`. A stop uses the same disposal as the
 * first SIGTERM and never escalates to a forced exit.
 */

/** Environment switch the parent sets when it spawned this process with IPC. */
export const PARENT_IPC_SHUTDOWN_ENV = 'DSH_PARENT_IPC_SHUTDOWN'

/** The only parent message that starts shutdown. */
export const PARENT_GRACEFUL_STOP_TYPE = 'dsh-graceful-stop'

/** Why a parent message was ignored. The log line carries this token and not the message. */
export type ParentIpcIgnoreReason = 'not-object' | 'unexpected-fields' | 'unknown-type'

/** Process slice the listener registers on. Tests pass a substitute. */
export interface ParentIpcHost {
  /** Environment read for {@link PARENT_IPC_SHUTDOWN_ENV}. */
  readonly env: NodeJS.ProcessEnv
  /** Present when Node spawned this process with an IPC channel. */
  readonly send: unknown
  /**
   * Register `listener` for parent messages or channel disconnect.
   * @param event - `message` or `disconnect`.
   * @param listener - Called with the raw message, or with no value for disconnect.
   */
  on(event: 'message', listener: (message: unknown) => void): void
  /** @param event - channel disconnect. @param listener - called once the parent closes IPC. */
  on(event: 'disconnect', listener: () => void): void
  /**
   * Remove a listener registered with `on`.
   * @param event - `message` or `disconnect`.
   * @param listener - the same function passed to `on`.
   */
  off(event: 'message', listener: (message: unknown) => void): void
  /** @param event - channel disconnect. @param listener - the same function passed to `on`. */
  off(event: 'disconnect', listener: () => void): void
}

/**
 * Classify a parent message.
 * @param message - the raw IPC value.
 * @returns a reason when `message` is not exactly `{type:'dsh-graceful-stop'}`.
 */
export function rejectParentGracefulStop(message: unknown): ParentIpcIgnoreReason | undefined {
  if (message === null || typeof message !== 'object' || Array.isArray(message)) return 'not-object'
  const keys = Object.keys(message)
  if (keys.length !== 1 || keys[0] !== 'type') return 'unexpected-fields'
  const type: unknown = Reflect.get(message, 'type')
  if (type !== PARENT_GRACEFUL_STOP_TYPE) return 'unknown-type'
  return undefined
}

/**
 * Listen for one parent graceful stop.
 * The first exact `{type:'dsh-graceful-stop'}` message and a parent disconnect
 * each call `requestStop` once. Later messages and a later disconnect do not.
 * Any other message is reported and ignored. Nothing is registered when
 * `DSH_PARENT_IPC_SHUTDOWN` is not `1` or when `send` is absent.
 * @param requestStop - starts the same disposal as the first SIGTERM and must not force exit on a repeat.
 * @param host - IPC channel. The default is this process.
 * @param reportIgnored - receives a fixed reason. The default writes stderr and omits the message.
 * @returns removes the listeners. A no-op when none were registered.
 */
export function installParentIpcShutdown(
  requestStop: () => void,
  host: ParentIpcHost = hostFromProcess(process),
  reportIgnored: (reason: ParentIpcIgnoreReason) => void = reportIgnoredParentIpc,
): () => void {
  if (host.env[PARENT_IPC_SHUTDOWN_ENV] !== '1' || typeof host.send !== 'function') return () => {}
  let stopped = false
  const stopOnce = (): void => {
    if (stopped) return
    stopped = true
    requestStop()
  }
  const onMessage = (message: unknown): void => {
    const reason = rejectParentGracefulStop(message)
    if (reason !== undefined) {
      try {
        reportIgnored(reason)
      } catch (error: unknown) {
        // A failed log line must not turn an ignored message into a process failure.
        void error
      }
      return
    }
    stopOnce()
  }
  const onDisconnect = (): void => { stopOnce() }
  host.on('message', onMessage)
  host.on('disconnect', onDisconnect)
  return () => {
    host.off('message', onMessage)
    host.off('disconnect', onDisconnect)
  }
}

/** @param reason - stable ignore token, never the parent payload. */
function reportIgnoredParentIpc(reason: ParentIpcIgnoreReason): void {
  process.stderr.write(`dsh: ignored parent IPC message (${reason})\n`)
}

/**
 * @param proc - the current process.
 * @returns the slice the listener uses. `send` is only a presence flag.
 */
function hostFromProcess(proc: NodeJS.Process): ParentIpcHost {
  return {
    env: proc.env,
    send: typeof Reflect.get(proc, 'send') === 'function' ? () => true : undefined,
    on(event, listener) {
      proc.on(event, listener)
    },
    off(event, listener) {
      proc.off(event, listener)
    },
  }
}
