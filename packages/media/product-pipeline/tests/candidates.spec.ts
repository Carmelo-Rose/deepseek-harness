import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertProductFolder, browseChildPath, CANDIDATE_MAX_DEPTH, classifyProductRootFailure, flatProductOutputName,
  listDirectoryEntries, listProductCandidates, ProductRootFailureError, productRootFailureText,
} from '../src/candidates.ts'

/** A rejection carrying one Node filesystem `code`. */
function fsError(code: string): Error {
  return Object.assign(new Error(`${code}: ${code} failed`), { code })
}

describe('browseChildPath', () => {
  const root = 'P:\\团队空间\\包罗\\【商品套图-原图-运营】'

  it('joins a child with the path style of the absolute root', () => {
    expect(browseChildPath(root, '')).toBe(root)
    expect(browseChildPath(root, 'PD62610294')).toBe(`${root}\\PD62610294`)
    expect(browseChildPath(root, 'PD62610294/nested')).toBe(`${root}\\PD62610294\\nested`)
    expect(browseChildPath('/tmp/products', 'PD62610294')).toBe('/tmp/products/PD62610294')
  })

  it('rejects a path that leaves the browse root', () => {
    expect(() => browseChildPath(root, '..')).toThrow('browse path must stay inside the browse root')
    expect(() => browseChildPath(root, 'PD62610294/../../outside')).toThrow('browse path must stay inside the browse root')
    expect(() => browseChildPath(root, 'P:\\other')).toThrow('browse path must be relative to the browse root')
  })
})

describe('listDirectoryEntries', () => {
  let root: string | undefined

  afterEach(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
    root = undefined
  })

  it('returns the immediate directories and files and does not walk further', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-browse-entries-'))
    mkdirSync(join(root, 'PD62610294'))
    writeFileSync(join(root, 'readme.txt'), 'note')
    writeFileSync(join(root, 'PD62610294', 'front.jpg'), 'a')
    await expect(listDirectoryEntries(root)).resolves.toEqual([
      { name: 'PD62610294', kind: 'directory' },
      { name: 'readme.txt', kind: 'file' },
    ])
  })
})

describe('classifyProductRootFailure', () => {
  it('separates an absent root from a denied one and an unreachable share', () => {
    expect(classifyProductRootFailure(fsError('ENOENT'))).toBe('missing')
    expect(classifyProductRootFailure(fsError('ENOTDIR'))).toBe('missing')
    expect(classifyProductRootFailure(fsError('EACCES'))).toBe('denied')
    expect(classifyProductRootFailure(fsError('EPERM'))).toBe('denied')
    // libuv reports UNKNOWN when the SMB redirector cannot resolve the server or share.
    expect(classifyProductRootFailure(fsError('UNKNOWN'))).toBe('unavailable')
    expect(classifyProductRootFailure(fsError('ENOTCONN'))).toBe('unavailable')
    expect(classifyProductRootFailure(fsError('EHOSTUNREACH'))).toBe('unavailable')
  })

  it('leaves a rejection without a filesystem code unclassified', () => {
    expect(classifyProductRootFailure(new Error('boom'))).toBeUndefined()
    expect(classifyProductRootFailure('boom')).toBeUndefined()
    expect(classifyProductRootFailure(fsError('EINVAL'))).toBeUndefined()
  })
})

describe('assertProductFolder', () => {
  let root: string | undefined

  afterEach(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
    root = undefined
  })

  it('accepts a readable directory', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-product-folder-'))
    mkdirSync(join(root, '待制作'))
    expect((await assertProductFolder(join(root, '待制作'))).isDirectory()).toBe(true)
  })

  it('reports an absent folder as missing and keeps the Host path out of the message', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-product-folder-'))
    const missing = join(root, '待制作')
    const checked = assertProductFolder(missing)
    await expect(checked).rejects.toBeInstanceOf(ProductRootFailureError)
    await expect(checked).rejects.toMatchObject({ reason: 'missing', absolute: missing })
    await expect(checked).rejects.toHaveProperty('message', 'product-pipeline: missing product folder')
    expect(productRootFailureText(new ProductRootFailureError('missing', 'product folder', missing, fsError('ENOENT'))))
      .toBe('product-pipeline: the product folder is missing')
  })

  it('reports a file in place of a folder as missing', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-product-folder-'))
    writeFileSync(join(root, '待制作'), 'x')
    await expect(assertProductFolder(join(root, '待制作'))).rejects.toMatchObject({ reason: 'missing' })
  })

  it('renders an unreachable share as an actionable reason that stays off the Host path', () => {
    const error = new ProductRootFailureError('unavailable', 'source root', '\\\\192.168.1.99\\picture', fsError('UNKNOWN'))
    expect(productRootFailureText(error)).toBe(
      'product-pipeline: the source root is unreachable — the source network share is offline or the Host session is not signed in to it',
    )
    expect(productRootFailureText(error)).not.toContain('192.168.1.99')
    expect(productRootFailureText(new ProductRootFailureError('denied', 'product folder', '/secret/root', fsError('EACCES'))))
      .toBe('product-pipeline: the Host account cannot read the product folder (access denied)')
  })
})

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

  it('returns the same sorted results with concurrent reads and observes later folder changes', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-product-candidates-concurrent-'))
    const source = join(root, 'source')
    const detail = join(root, 'detail')
    for (let index = 0; index < 24; index++) {
      const code = `sku-${String(index).padStart(2, '0')}`
      mkdirSync(join(source, 'brand', code, '原图'), { recursive: true })
      if (index % 2 === 0) mkdirSync(join(detail, `${code}-AI`), { recursive: true })
    }
    // A product is a discovery leaf even if it contains nested eligible folders.
    mkdirSync(join(source, 'brand', 'sku-00', 'nested', '原图'), { recursive: true })
    const output = (relative: string) => `${relative.split('/').at(-1)}-AI`
    const serial = await listProductCandidates(source, detail, output, 1)
    expect(serial).toHaveLength(24)
    expect(serial.filter(candidate => candidate.hasPublishedOutput)).toHaveLength(12)
    expect(await listProductCandidates(source, detail, output, 8)).toEqual(serial)
    rmSync(join(source, 'brand', 'sku-00'), { recursive: true })
    const refreshed = await listProductCandidates(source, detail, output, 8)
    expect(refreshed).toEqual(serial.filter(candidate => candidate.relativePath !== 'brand/sku-00'))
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
