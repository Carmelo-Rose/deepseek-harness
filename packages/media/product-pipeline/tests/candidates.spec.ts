import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CANDIDATE_MAX_DEPTH, flatProductOutputName, listProductCandidates } from '../src/candidates.ts'

describe('listProductCandidates', () => {
  let root: string | undefined

  afterEach(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
    root = undefined
  })

  it('returns sorted relative paths that contain 原图 and marks published detail folders', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-product-candidates-'))
    const sourceRoot = join(root, 'source')
    const detailRoot = join(root, 'detail')
    mkdirSync(join(sourceRoot, 'brand', 'sku-2', '原图'), { recursive: true })
    mkdirSync(join(sourceRoot, 'sku-1', '原图'), { recursive: true })
    mkdirSync(join(sourceRoot, 'empty'), { recursive: true })
    mkdirSync(join(detailRoot, 'sku-1'), { recursive: true })
    writeFileSync(join(sourceRoot, 'sku-1', '原图', 'a.jpg'), 'x')

    await expect(listProductCandidates(sourceRoot, detailRoot)).resolves.toEqual([
      { relativePath: 'brand/sku-2', hasPublishedOutput: false },
      { relativePath: 'sku-1', hasPublishedOutput: true },
    ])
  })

  it('returns an empty list when sourceRoot is missing', async () => {
    await expect(listProductCandidates(join(tmpdir(), 'missing-product-source'), undefined))
      .resolves.toEqual([])
  })

  it('does not descend past the candidate depth ceiling', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-product-candidates-deep-'))
    const segments = Array.from({ length: CANDIDATE_MAX_DEPTH + 2 }, (_, index) => `d${String(index)}`)
    mkdirSync(join(root, ...segments, '原图'), { recursive: true })
    await expect(listProductCandidates(root, undefined)).resolves.toEqual([])
  })

  it('uses the authored code plus variant for flat output names', () => {
    expect(flatProductOutputName('123')).toBe('123')
    expect(flatProductOutputName('XM2606011/普通版')).toBe('XM2606011-普通版')
    expect(flatProductOutputName('PD62607026/PD62607026-1')).toBe('PD62607026-1')
  })

  it('appends the configured suffix only to the final name', () => {
    expect(flatProductOutputName('123', '-AI')).toBe('123-AI')
    expect(flatProductOutputName('XM2606011/普通版', '-AI')).toBe('XM2606011-普通版-AI')
    expect(flatProductOutputName('PD62607026/PD62607026-1', '-AI')).toBe('PD62607026-1-AI')
    expect(flatProductOutputName('123', '')).toBe('123')
  })
})
