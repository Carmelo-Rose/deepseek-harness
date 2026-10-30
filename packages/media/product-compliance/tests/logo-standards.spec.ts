import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import { Config, validateConfig } from '../src/config.ts'
import { loadLogoStandards } from '../src/logo-standards.ts'
import type { ComplianceMaterialIO } from '../src/materials.ts'

function storedFiles(): { io: ComplianceMaterialIO; files: Map<AttachmentId, Uint8Array> } {
  const files = new Map<AttachmentId, Uint8Array>()
  return { files, io: {
    async saveFile(data, name) {
      const attachmentId = createHash('sha256').update(data).digest('hex') as AttachmentId
      files.set(attachmentId, data)
      return { attachmentId, name, bytes: data.length }
    },
    async readFile(ref, signal) {
      signal.throwIfAborted()
      const bytes = files.get(ref.attachmentId)
      if (bytes === undefined) throw new Error('missing retained standard')
      return bytes
    },
  } }
}

describe('approved Logo standard snapshots', () => {
  it('retains approved image bytes independently of later source-file changes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'compliance-logo-standard-'))
    try {
      const image = await readFile(new URL('./fixtures/logo/reference.png', import.meta.url))
      const path = join(root, 'approved.png')
      await writeFile(path, image)
      const config = Config()
      config.logoReferences = [{ id: 'approved', path }]
      const { io } = storedFiles()
      const references = await loadLogoStandards(validateConfig(config), io, new AbortController().signal)
      await writeFile(path, 'changed')
      expect(references).toHaveLength(1)
      expect(references[0]?.template.id).toBe('approved')
      const file = references[0]?.file
      if (file === undefined) throw new Error('standard was not retained')
      const bytes = await io.readFile(file, new AbortController().signal)
      expect(Buffer.from(bytes).subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  it('rejects missing, oversized and undecodable configured standards', async () => {
    const root = await mkdtemp(join(tmpdir(), 'compliance-logo-standard-'))
    try {
      const path = join(root, 'approved.png')
      const config = Config()
      config.logoReferences = [{ id: 'approved', path }]
      const { io } = storedFiles()
      const signal = new AbortController().signal
      await expect(loadLogoStandards(config, io, signal)).rejects.toThrow()
      await writeFile(path, 'not an image')
      await expect(loadLogoStandards(config, io, signal)).rejects.toThrow()
      config.limits = { ...config.limits, maxFileBytes: 2 }
      await expect(loadLogoStandards(config, io, signal)).rejects.toThrow('byte limits')
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  it('honors cancellation before reading configured files', async () => {
    const config = Config()
    config.logoReferences = [{ id: 'approved', path: join(tmpdir(), 'not-read.png') }]
    const controller = new AbortController()
    controller.abort(new Error('standard load cancelled'))
    await expect(loadLogoStandards(config, storedFiles().io, controller.signal)).rejects.toThrow('standard load cancelled')
  })
})
