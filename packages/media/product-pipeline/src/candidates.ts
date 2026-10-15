/**
 * Walk a product source root for folders that contain an immediate `原图/`
 * child. Relative paths stay inside the configured roots; absolute network
 * paths never leave the Host.
 * @module @deepseek-ai/dsh-product-pipeline/candidates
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
 * @param publishedPath - output path below `detailRoot` for a candidate.
 * @returns sorted candidates; empty when the root is missing.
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
      if (current.relative === '' && isENOENT(error)) return []
      throw asError(error)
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
