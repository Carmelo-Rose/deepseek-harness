/**
 * Cross-filesystem publish: copy onto the destination volume, then rename.
 * @module @deepseek-ai/dsh-experimental-product-pipeline/publish
 */

import { randomUUID } from 'node:crypto'
import { cp, mkdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'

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
      } catch {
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

function isEnoent(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}
