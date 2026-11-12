/**
 * Walk a product source root for folders that contain an immediate `原图/`
 * child. Relative paths stay inside the configured roots; absolute network
 * paths never leave the Host.
 * @module @deepseek-ai/dsh-product-pipeline/candidates
 */

import path from 'node:path'
import type { Stats } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'

/** One product folder eligible for a product-set run. */
export interface ProductCandidate {
  /** Path relative to `sourceRoot`. */
  readonly relativePath: string
  /** True when `detailRoot/<relativePath>` already exists as a directory. */
  readonly hasPublishedOutput: boolean
}

/** Maximum directory depth under `sourceRoot` (the root itself is depth 0). */
export const CANDIDATE_MAX_DEPTH = 5

/** Why a configured product root could not be read on the Host. */
export type ProductRootFailure = 'missing' | 'denied' | 'unavailable'

/**
 * A configured folder could not be read as a directory. The absolute Host path
 * is carried for Host-side logs only; {@link productRootFailureText} renders the
 * operator-facing message without it.
 */
export class ProductRootFailureError extends Error {
  /** Stable failure identity shared by every picker catalog call. */
  readonly code = 'root-unavailable'
  /**
   * @param reason - classified filesystem failure kind.
   * @param subject - safe name of what could not be read, e.g. `product folder`.
   * @param absolute - Host path that failed; never sent to a Remote caller.
   * @param cause - filesystem rejection.
   */
  constructor(readonly reason: ProductRootFailure, readonly subject: string, readonly absolute: string, cause: unknown) {
    super(`product-pipeline: ${reason} ${subject}`, { cause })
    this.name = 'ProductRootFailureError'
  }
}

/**
 * Describe a root failure for a Remote caller.
 * @param error - failure to report.
 * @returns an actionable message naming no absolute Host path and no configured folder name.
 */
export function productRootFailureText(error: ProductRootFailureError): string {
  if (error.reason === 'denied') return `product-pipeline: the Host account cannot read the ${error.subject} (access denied)`
  if (error.reason === 'unavailable') {
    return `product-pipeline: the ${error.subject} is unreachable — the source network share is offline or the Host session is not signed in to it`
  }
  return `product-pipeline: the ${error.subject} is missing`
}

/**
 * Classify a filesystem rejection on a configured product root.
 * @param error - rejection from `readdir`, `stat` or `realpath`.
 * @returns the failure kind, or undefined when the rejection is not a filesystem availability failure.
 */
export function classifyProductRootFailure(error: unknown): ProductRootFailure | undefined {
  if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string') return undefined
  if (isVanished(error)) return 'missing'
  if (error.code === 'EACCES' || error.code === 'EPERM') return 'denied'
  // `UNKNOWN` is what libuv reports when the SMB redirector cannot resolve the
  // server or share at all, so the whole root is unreachable rather than absent.
  if (['ENOTCONN', 'EBUSY', 'EAGAIN', 'ENODEV', 'ENXIO', 'EHOSTDOWN', 'EHOSTUNREACH', 'ENETDOWN', 'ENETUNREACH',
    'ETIMEDOUT', 'EREMOTEIO', 'UNKNOWN'].includes(error.code)) return 'unavailable'
  return undefined
}

/**
 * Report a filesystem rejection on one configured folder as a root failure.
 * @param error - rejection from `readdir` or `stat`.
 * @param subject - safe name of what could not be read.
 * @param absolute - Host path that failed.
 * @returns the failure to throw, carrying the classified {@link ProductRootFailure}. A rejection
 *   whose filesystem code is not mapped reports `unavailable`: the path is neither absent nor denied.
 */
export function toRootFailure(error: unknown, subject: string, absolute: string): ProductRootFailureError {
  return new ProductRootFailureError(classifyProductRootFailure(error) ?? 'unavailable', subject, absolute, error)
}

/**
 * Assert that a configured folder is readable as a directory.
 * @param absolute - Host path below a configured root.
 * @param subject - safe name of what is being checked, e.g. `product folder`.
 * @returns the folder's `stat` result.
 * @throws {ProductRootFailureError} when the path is absent, denied, unreachable, or not a directory.
 */
export async function assertProductFolder(absolute: string, subject = 'product folder'): Promise<Stats> {
  const info = await stat(absolute).catch((error: unknown) => {
    throw toRootFailure(error, subject, absolute)
  })
  if (!info.isDirectory()) throw new ProductRootFailureError('missing', subject, absolute, new Error('not a directory'))
  return info
}

/**
 * List product folders under `sourceRoot` that contain `原图/`.
 * @param sourceRoot - absolute configured source root.
 * @param detailRoot - absolute configured detail root, or undefined when unset.
 * @param publishedPath - output path below `detailRoot` for a candidate.
 * @returns sorted candidates; empty when the root is missing.
 * @throws {ProductRootFailureError} when a root is denied or unreachable mid-walk.
 */
export async function listProductCandidates(
  sourceRoot: string,
  detailRoot: string | undefined,
  publishedPath: (relativePath: string) => string = relativePath => relativePath,
): Promise<readonly ProductCandidate[]> {
  const found: ProductCandidate[] = []
  const queue: { absolute: string; relative: string; depth: number }[] = [
    { absolute: sourceRoot, relative: '', depth: 0 },
  ]

  while (queue.length > 0) {
    const current = queue.shift()
    if (current === undefined) continue
    let entries
    try {
      entries = await readdir(current.absolute, { withFileTypes: true })
    } catch (error: unknown) {
      if (isVanished(error)) {
        if (current.relative === '') return []
        // The folder was removed while the walk was in flight; it is no longer a candidate.
        continue
      }
      throw toRootFailure(error, current.relative === '' ? 'source root' : 'product folder', current.absolute)
    }

    const hasOriginals = entries.some(entry => entry.isDirectory() && entry.name === '原图')
    if (hasOriginals && current.relative !== '') {
      found.push({
        relativePath: current.relative,
        hasPublishedOutput: detailRoot === undefined
          ? false
          : await directoryExists(path.join(detailRoot, publishedPath(current.relative))),
      })
      // A product folder is a leaf for discovery; do not descend into 原图 or siblings.
      continue
    }

    if (current.depth >= CANDIDATE_MAX_DEPTH) continue
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === '原图') continue
      const absolute = path.join(current.absolute, entry.name)
      const relative = current.relative === '' ? entry.name : `${current.relative}/${entry.name}`
      queue.push({ absolute, relative, depth: current.depth + 1 })
    }
  }

  return found.sort((left, right) => left.relativePath.localeCompare(right.relativePath))
}

/**
 * Flatten a product path below a configured business folder into one output
 * name. A child that already starts with its parent code keeps that authored
 * name; other children append their variant label.
 * @param relativePath - candidate path below its configured business folder.
 * @param suffix - suffix appended to the final output name (e.g. `-AI`).
 * @returns one directory name for the shared output root.
 */
export function flatProductOutputName(relativePath: string, suffix = ''): string {
  const [first, ...rest] = relativePath.split('/')
  if (first === undefined || first === '') throw new Error('product-pipeline: empty product path')
  const name = rest.reduce((acc, segment) => segment.startsWith(`${acc}-`) ? segment : `${acc}-${segment}`, first)
  return `${name}${suffix}`
}

/** True when `error` reports a path that is absent or not a directory. */
function isVanished(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

/**
 * @param absolute - absolute directory path.
 * @returns whether the path exists and is a directory.
 */
async function directoryExists(absolute: string): Promise<boolean> {
  try {
    return (await stat(absolute)).isDirectory()
  } catch (error: unknown) {
    if (isVanished(error)) return false
    throw toRootFailure(error, 'published output folder', absolute)
  }
}
