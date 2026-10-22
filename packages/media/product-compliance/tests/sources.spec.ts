/** Shared-drive snapshots cannot follow paths changed after directory enumeration. */
import { mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { AttachmentId, FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { snapshotComplianceSource } from '../src/sources.ts'
import { Config } from '../src/config.ts'

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

it.skipIf(process.platform === 'win32')('refuses a later file swapped to an outside symlink before its open', async () => {
  const root = await mkdtemp(join(tmpdir(), 'compliance-source-race-'))
  const outside = await mkdtemp(join(tmpdir(), 'compliance-outside-'))
  roots.push(root, outside)
  await writeFile(join(root, 'a.txt'), 'A')
  await writeFile(join(root, 'b.txt'), 'B')
  await writeFile(join(outside, 'outside.txt'), 'OUTSIDE-ROOT-MARKER')
  const saved: string[] = []
  let replaced = false
  const files = await snapshotComplianceSource({ id: 'p', label: 'P', path: root }, '', Config({} as never).limits,
    async (stream, name): Promise<FileAttachmentRef> => {
      const chunks: Uint8Array[] = []
      for await (const chunk of stream) chunks.push(chunk)
      saved.push(Buffer.concat(chunks).toString('utf8'))
      if (!replaced) {
        replaced = true
        const other = name === 'a.txt' ? 'b.txt' : 'a.txt'
        await unlink(join(root, other))
        await symlink(join(outside, 'outside.txt'), join(root, other))
      }
      return { attachmentId: name as AttachmentId, name, bytes: Buffer.concat(chunks).length }
    }, new AbortController().signal)
  expect(saved).not.toContain('OUTSIDE-ROOT-MARKER')
  expect(files.some(file => file.unavailableReason !== undefined)).toBe(true)
  expect(await readFile(join(outside, 'outside.txt'), 'utf8')).toBe('OUTSIDE-ROOT-MARKER')
})
