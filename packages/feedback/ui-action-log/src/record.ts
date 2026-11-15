/**
 * Browser helper that reports one interface click and never throws to the caller.
 * @module @deepseek-ai/dsh-ui-action-log/record
 */

/** Fields a button sends. The backend assigns `v` and drops anything the catalog rejects. */
export interface UiActionRecordRequest {
  readonly plugin: string
  readonly action: string
  readonly target?: string
  readonly at?: number
}

/** Host method the browser calls. */
export type UiActionSender = (request: UiActionRecordRequest) => Promise<void>

/** One gesture. `target` is omitted when the click has no short id. */
export type UiActionRecorder = (plugin: string, action: string, target?: string) => void

/** Keep a target the log can store. Anything else is omitted so the click itself is still recorded. */
const TARGET_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/

/**
 * Return `value` when it is a short task or image id, otherwise undefined.
 * @param value - candidate id from the control.
 * @returns The same string, or undefined when it must not be sent.
 */
export function uiActionTarget(value: string | undefined): string | undefined {
  return value !== undefined && TARGET_PATTERN.test(value) ? value : undefined
}

/**
 * Record one click when a recorder is mounted.
 * @param record - button recorder, omitted when the writer is not mounted.
 * @param plugin - stable feature id.
 * @param action - stable action id.
 * @param target - optional short id.
 */
export function logUiAction(
  record: UiActionRecorder | undefined,
  plugin: string,
  action: string,
  target?: string,
): void {
  if (record !== undefined) record(plugin, action, target)
}

/**
 * Bind a sender that already reached the tenant backend.
 * A throw or rejection is swallowed so the original click still runs.
 * @param send - Remote `record` method, or a stand-in when that namespace is absent.
 * @returns A function buttons call as `recordUiAction(plugin, action, target?)`.
 */
export function createUiActionRecorder(send: UiActionSender): UiActionRecorder {
  return (plugin, action, target) => {
    const at = Date.now()
    const request: UiActionRecordRequest = target === undefined
      ? { plugin, action, at }
      : { plugin, action, target, at }
    try {
      void send(request).catch((error: unknown) => {
        // The click already ran. A rejected append must not surface on that call.
        void error
      })
    } catch (error: unknown) {
      // `send` can throw before it returns a promise when the remote namespace is absent.
      void error
    }
  }
}

/**
 * Read the mounted `uiActionLog` namespace without requiring it.
 * @param remote - Client remote object, or undefined when this plugin does not inject it.
 * @returns A sender that resolves immediately when the namespace is missing.
 */
export function uiActionSender(remote: object | undefined): UiActionSender {
  return (request) => {
    const record = readRecord(remote)
    if (record === undefined) return Promise.resolve()
    const pending: unknown = record(request)
    return pending instanceof Promise ? pending : Promise.resolve()
  }
}

/**
 * Build a recorder from a Cordis context without requiring `remote` in `inject`.
 * A test double that has no `get` records nothing.
 * @param ctx - browser plugin context or a test double.
 * @returns A recorder buttons can call.
 */
export function uiActionRecorderFrom(ctx: { get?: (name: string) => unknown }): UiActionRecorder {
  let remote: unknown
  if (typeof ctx.get === 'function') {
    try {
      remote = ctx.get('remote')
    } catch (error: unknown) {
      // A context that cannot read remote still lets the click run.
      void error
      remote = undefined
    }
  }
  return createUiActionRecorder(uiActionSender(typeof remote === 'object' && remote !== null ? remote : undefined))
}

function readRecord(remote: object | undefined): ((request: UiActionRecordRequest) => unknown) | undefined {
  if (remote === undefined || !('uiActionLog' in remote)) return undefined
  const namespace = remote.uiActionLog
  if (typeof namespace !== 'object' || namespace === null || !('record' in namespace)) return undefined
  const record = namespace.record
  if (typeof record !== 'function') return undefined
  return (request) => Reflect.apply(record, namespace, [request])
}
