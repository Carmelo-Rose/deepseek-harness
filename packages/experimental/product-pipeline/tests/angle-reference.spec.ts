import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listAngleReferenceImages } from '../src/angle-reference.ts'

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('listAngleReferenceImages', () => {
  it('lists slot5 and slot6 folders when present', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'angle-ref-'))
    temporaryRoots.push(root)
    await mkdir(path.join(root, 'slot5'), { recursive: true })
    await mkdir(path.join(root, 'slot6'), { recursive: true })
    await writeFile(path.join(root, 'slot5', 'a.jpg'), 'a')
    await writeFile(path.join(root, 'slot6', 'b.jpg'), 'b')
    const images = listAngleReferenceImages(root)
    expect(images.map(image => image.slot).sort()).toEqual([5, 6])
    expect(images.find(image => image.slot === 5)?.label).toBe('右侧主图斜视角')
    expect(images.find(image => image.slot === 6)?.label).toBe('右斜视角')
  })
})
