/**
 * Cross-filesystem publish: copy onto the destination volume, then rename.
 * @module @deepseek-ai/dsh-product-pipeline/publish
 */

import { randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { applyAiWatermark } from './ai-watermark.ts'
import { ProductFontError } from './product-font.ts'

/**
 * Publish `stage` onto `destination` by copying to a sibling on that volume
 * then renaming. A rename is atomic only within one filesystem.
 * @param stage - local staging directory to publish and then delete on success.
 * @param destination - final directory on the detail volume.
 */
export async function atomicPublish(stage: string, destination: string): Promise<void> {
  const parent = path.dirname(destination)
  await mkdir(parent, { recursive: true })
  const publishStage = path.join(parent, `.${path.basename(destination)}.dsh-stage-${randomUUID()}`)
  const backup = `${destination}.backup-${randomUUID()}`
  let movedExisting = false
  let published = false
  try {
    await cp(stage, publishStage, { recursive: true, errorOnExist: true })
    try {
      await rename(destination, backup)
      movedExisting = true
    } catch (error: unknown) {
      if (!isEnoent(error)) throw error
    }
    await rename(publishStage, destination)
    published = true
  } catch (error: unknown) {
    if (movedExisting && !published) {
      try {
        await rename(backup, destination)
      } catch (_restoreFailed) {
        // Best-effort restore of the previous published tree.
      }
    }
    throw error
  } finally {
    if (!published) await rm(publishStage, { recursive: true, force: true })
  }
  await Promise.all([
    rm(backup, { recursive: true, force: true }),
    rm(stage, { recursive: true, force: true }),
  ])
}

/**
 * Merge named files from `stage` onto `destination`, keeping unmentioned files.
 * @param stage - this run's files.
 * @param destination - published directory.
 * @param names - files to overlay.
 */
export async function publishNamedFiles(
  stage: string,
  destination: string,
  names: ReadonlySet<string>,
): Promise<void> {
  const merge = `${stage}-merged`
  await mkdir(merge, { recursive: true })
  try {
    await cp(destination, merge, { recursive: true, errorOnExist: false })
  } catch (error: unknown) {
    if (!isEnoent(error)) throw error
  }
  for (const name of names) {
    await cp(path.join(stage, name), path.join(merge, name))
  }
  await atomicPublish(merge, destination)
}

/** One deliverable whose mark failed. The file is not published. */
export interface WatermarkPublishFailure {
  readonly fileName: string
  readonly reason: string
}

/**
 * Publish watermarked copies of `names` and leave every file in `stage` unchanged.
 *
 * `replace` swaps the destination only when every named file was marked. A
 * partial failure publishes the marked files onto the destination and leaves
 * the failed names unpublished. A missing packaged font rejects before any
 * copy is published.
 * @param stage - unwatermarked source directory. It is not modified or deleted.
 * @param destination - published directory.
 * @param names - file names in `stage` to mark and publish.
 * @param mode - `replace` removes other destination files when every mark succeeds; `merge` overlays marked files.
 * @returns the names that were published and the names that were not.
 */
export async function publishWatermarkedCopies(
  stage: string,
  destination: string,
  names: readonly string[],
  mode: 'merge' | 'replace',
): Promise<{ published: string[]; failed: WatermarkPublishFailure[] }> {
  if (names.some(name => name.length === 0 || path.basename(name) !== name)) {
    throw /* plain-error: publishWatermarkedCopies throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid published filename')
  }
  const temp = await mkdtemp(path.join(tmpdir(), 'dsh-ai-watermark-'))
  const published: string[] = []
  const failed: WatermarkPublishFailure[] = []
  let consumed = false
  try {
    for (const name of names) {
      try {
        const marked = await applyAiWatermark(path.join(stage, name))
        await writeFileAtomic(path.join(temp, name), marked, { mode: 0o644 })
        published.push(name)
      } catch (error: unknown) {
        if (error instanceof ProductFontError) throw error
        failed.push({
          fileName: name,
          reason: error instanceof Error ? error.message : String(error),
        })
      }
    }
    if (published.length === 0) return { published, failed }
    if (mode === 'replace' && failed.length === 0) {
      await atomicPublish(temp, destination)
      consumed = true
    } else {
      await publishNamedFiles(temp, destination, new Set(published))
    }
    return { published, failed }
  } finally {
    if (!consumed) await rm(temp, { recursive: true, force: true })
  }
}

function isEnoent(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}
