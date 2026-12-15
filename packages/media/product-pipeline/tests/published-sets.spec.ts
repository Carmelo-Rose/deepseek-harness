/** Output visibility is tenant-owned even when both accounts use the same product code. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'
import { PublishedSetIndex } from '../src/published-sets.ts'

it('indexes only deliverables and rechecks access even when a manifest is warm', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-published-sets-'))
  const folder = join(root, 'outputs', 'A23')
  let enabled = true
  const index = new PublishedSetIndex({
    outputIndexPath: () => join(root, 'outputs.sqlite'),
    authorizeOutput: (path) => {
      if (!enabled || relative(folder, path) !== '') throw new Error('denied')
    },
  })
  try {
    await mkdir(join(folder, '主图'), { recursive: true })
    await writeFile(join(folder, '主图', '10.jpg'), 'new')
    await writeFile(join(folder, '主图', '2.jpg'), 'existing')
    await writeFile(join(folder, '.private'), 'not an output')
    await index.refresh(folder)
    expect((await index.list(folder)).map(file => file.entry)).toEqual(['主图/2.jpg', '主图/10.jpg'])
    await expect(index.list(join(root, 'other', 'A23'))).rejects.toThrow('denied')
    enabled = false
    await expect(index.list(folder)).rejects.toThrow('denied')
  } finally {
    await index.close()
    await rm(root, { recursive: true, force: true })
  }
})
