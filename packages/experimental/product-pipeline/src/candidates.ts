/**
 * Walk a product source root for folders that contain an immediate `原图/`
 * child. Relative paths stay inside the configured roots; absolute network
 * paths never leave the Host.
 * @module @deepseek-ai/dsh-experimental-product-pipeline/candidates
 */

import path from 'node:path'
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

/**
 * List product folders under `sourceRoot` that contain `原图/`.
 * @param sourceRoot - absolute configured source root.
 * @param detailRoot - absolute configured detail root, or undefined when unset.
 * @returns sorted candidates; empty when the root is missing or unreadable.
 */
export async function listProductCandidates(
  sourceRoot: string,
  detailRoot: string | undefined,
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
      if (current.relative === '' && isENOENT(error)) return []
      throw asError(error)
    }

    const hasOriginals = entries.some(entry => entry.isDirectory() && entry.name === '原图')
    if (hasOriginals && current.relative !== '') {
      found.push({
        relativePath: current.relative,
        hasPublishedOutput: detailRoot === undefined
          ? false
          : await directoryExists(path.join(detailRoot, current.relative)),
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

/** True when `error` is an ENOENT filesystem failure. */
function isENOENT(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** Coerce an unknown throw into an Error. */
function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * @param absolute - absolute directory path.
 * @returns whether the path exists and is a directory.
 */
async function directoryExists(absolute: string): Promise<boolean> {
  try {
    const info = await stat(absolute)
    return info.isDirectory()
  } catch (error: unknown) {
    if (isENOENT(error)) return false
    throw asError(error)
  }
}
