/**
 * Best-effort notice that this Host has entered share drain.
 * Sent only when the parent spawned the process with IPC and set
 * `DSH_PARENT_IPC_SHUTDOWN` to `1`. A closed channel does not fail shutdown.
 */

/** Parent switch read at the moment share writes start being refused. */
const PARENT_IPC_SHUTDOWN_ENV = 'DSH_PARENT_IPC_SHUTDOWN'

/**
 * Tell the parent that share delivery now refuses new chunk and report writes.
 * Does nothing unless `DSH_PARENT_IPC_SHUTDOWN` is `1` and `process.send` exists.
 * A throw or an asynchronous send error is ignored.
 */
export function notifyParentShareDraining(): void {
  if (process.env[PARENT_IPC_SHUTDOWN_ENV] !== '1') return
  const send = Reflect.get(process, 'send')
  if (typeof send !== 'function') return
  try {
    Reflect.apply(send, process, [{ type: 'dsh-draining' }, ignoreSendFailure])
  } catch (error: unknown) {
    // The parent channel can close between the check and the send.
    void error
  }
}

/** @param error - delivery failure from Node. Shutdown does not depend on the notice. */
function ignoreSendFailure(error: Error | null): void {
  void error
}
