/**
 * Atomic whole-file replacement for the JSON backend.
 *
 * Publish protocol: write a same-directory temp file, fsync it, then
 * `rename()` over the target. Rename is an atomic replace on POSIX and on
 * Windows (libuv maps it to `MoveFileExW(..., MOVEFILE_REPLACE_EXISTING)`),
 * and replacement is the intended semantic here — unlike the session-log
 * backend's link()+unlink() no-clobber protocol, a unit file has exactly one
 * writer per process and last-write-wins is correct. After the rename the
 * parent directory is fsynced on POSIX so the new entry is crash-durable.
 * On Windows, `EACCES`, `EBUSY`, and `EPERM` from that rename retry the same
 * fsynced temp file: eight extra attempts, delays of 20ms doubling to a 200ms
 * cap, about one second in all. The rejection is the first rename error.
 * Other platforms rename once. A failed temp removal does not replace it.
 * A failure is stamped with non-enumerable `dshFsStep`
 * (`mkdir`, `open`, `write`, `fsync`, `rename`, `cleanup`, or `other`).
 * @module @deepseek-ai/dsh-storage-json/src/atomic
 */

import { open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'

/** Filesystem step stamped on a failed JSON publish. */
export type FsFailureStep = 'mkdir' | 'open' | 'write' | 'fsync' | 'rename' | 'cleanup' | 'other'

/** Non-enumerable property carrying {@link FsFailureStep}. */
const FS_STEP = 'dshFsStep'

/** Sharing-violation codes libuv reports when a Windows rename cannot replace the target. */
const WINDOWS_RENAME_CODES: ReadonlySet<string> = new Set(['EACCES', 'EBUSY', 'EPERM'])

/** Extra attempts after the first rename. Eight waits stay near one second. */
const WINDOWS_RENAME_ATTEMPTS = 8

const WINDOWS_RENAME_INITIAL_MS = 20

const WINDOWS_RENAME_MAX_MS = 200

/**
 * Stamp `error` with the filesystem step that failed.
 * Object errors keep their identity. Other values are returned unchanged.
 * @param error - The rejection from the filesystem call.
 * @param step - The step that threw.
 * @returns The same error, stamped when it is an object.
 */
function markFsFailure(error: unknown, step: FsFailureStep): unknown {
  if (typeof error === 'object' && error !== null) {
    Object.defineProperty(error, FS_STEP, { value: step, enumerable: false, configurable: true })
  }
  return error
}

/**
 * Run one filesystem step and stamp a failure with that step.
 * @param step - The step to record if `operation` rejects.
 * @param operation - The filesystem call.
 * @returns The operation result.
 */
export async function runFsStep<T>(step: FsFailureStep, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    throw markFsFailure(error, step)
  }
}

/**
 * Durably replace `path` with `data`.
 * The temporary file is fsynced once before rename. On Windows, a rename that
 * fails with `EACCES`, `EBUSY`, or `EPERM` retries that same file for about one
 * second and then throws the first of those errors. Other errors, and every
 * rename on other platforms, fail on the first attempt. A failed temporary-file
 * removal does not replace the original error.
 * @param path - Absolute target file path.
 * @param data - Full new file content.
 * @returns Resolution after the replacement and the POSIX directory fsync.
 */
export async function writeAtomic(path: string, data: string): Promise<void> {
  const tmp = join(dirname(path), `.${randomUUID()}.tmp`)
  try {
    const handle = await runFsStep('open', () => open(tmp, 'wx', 0o600))
    try {
      await runFsStep('write', () => handle.writeFile(data, 'utf8'))
      await runFsStep('fsync', () => handle.sync())
    } finally {
      await handle.close()
    }
    await replaceWithRetry(tmp, path)
    await runFsStep('fsync', () => fsyncDirectory(dirname(path)))
  } catch (error) {
    try {
      await rm(tmp, { force: true })
    } catch (cleanup: unknown) {
      // The caller sees the publish error. Temp removal must not replace it.
      void cleanup
    }
    throw error
  }
}

/**
 * Persist directory-entry changes on POSIX; skip this unsupported operation on Windows.
 * @param path - Absolute directory path.
 * @returns Resolution after the directory is synced, or immediately on Windows.
 */
/* v8 ignore start -- Windows rejects O_RDONLY directory opens; POSIX coverage exercises this. */
export async function fsyncDirectory(path: string): Promise<void> {
  if (process.platform === 'win32') return
  const handle = await open(path, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}
/* v8 ignore stop */

/**
 * Replace `path` with the fsynced file at `tmp`.
 * Windows sharing violations retry the same temp file. The first of those
 * errors is rethrown after the budget. The temp file is not rewritten.
 * @param tmp - Absolute path of the fsynced temporary file.
 * @param path - Absolute target path.
 */
async function replaceWithRetry(tmp: string, path: string): Promise<void> {
  let first: unknown
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(tmp, path)
      return
    } catch (error) {
      if (!transientWindowsRename(error)) throw markFsFailure(error, 'rename')
      first ??= error
      if (attempt >= WINDOWS_RENAME_ATTEMPTS) throw markFsFailure(first, 'rename')
    }
    await setTimeout(Math.min(WINDOWS_RENAME_INITIAL_MS * 2 ** attempt, WINDOWS_RENAME_MAX_MS))
  }
}

/**
 * Whether `error` is a Windows rename sharing violation this publisher retries.
 * @param error - The rename rejection.
 * @returns `true` only for `EACCES`, `EBUSY`, and `EPERM` on win32.
 */
function transientWindowsRename(error: unknown): boolean {
  if (process.platform !== 'win32' || typeof error !== 'object' || error === null || !('code' in error)) return false
  const code = Reflect.get(error, 'code')
  return typeof code === 'string' && WINDOWS_RENAME_CODES.has(code)
}
