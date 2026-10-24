// @vitest-environment jsdom
/** Material paths and pre-upload limits stay deterministic across composer sources. */
import { describe, expect, it } from 'vitest'
import type { ComplianceLimits } from '@deepseek-ai/dsh-product-compliance/types'
import { complianceFilePath, complianceFileProblem } from '../src/client/files.ts'
import { capabilities } from './fixtures.client.ts'

const limits: ComplianceLimits = capabilities.limits

function nested(contents: string, name: string, relativePath: string): File {
  const file = new File([contents], name)
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath })
  return file
}

describe('composer material files', () => {
  it('preserves folder-relative paths and gives unnamed pasted images stable paths', () => {
    expect(complianceFilePath(nested('a', 'same.png', 'P1/主图/same.png'), 0)).toBe('P1/主图/same.png')
    expect(complianceFilePath(new File(['b'], 'same.png'), 1)).toBe('same.png')
    expect(complianceFilePath(new File(['c'], ''), 2)).toBe('material-3')
  })

  it('accepts equal filenames in different folders but rejects an exact duplicate path', () => {
    const first = nested('first', 'same.png', 'P1/same.png')
    const second = nested('second', 'same.png', 'P2/same.png')
    expect(complianceFileProblem([
      { file: first, relativePath: complianceFilePath(first, 0) },
      { file: second, relativePath: complianceFilePath(second, 1) },
    ], limits)).toBeUndefined()
    expect(complianceFileProblem([
      { file: first, relativePath: 'P1/same.png' },
      { file: second, relativePath: 'P1/same.png' },
    ], limits)).toBe('duplicate')
  })

  it('separates loose images with equal names without changing folder paths', () => {
    const image = new File(['first'], 'image.png', { type: 'image/png' })
    expect(complianceFilePath(image, 0, true)).toBe('material-1/image.png')
    expect(complianceFilePath(image, 1, true)).toBe('material-2/image.png')
    expect(complianceFilePath(image, 0, true, new Set(['material-1/image.png', 'material-2/image.png'])))
      .toBe('material-3/image.png')
    expect(complianceFilePath(nested('second', 'image.png', '商品/主图/image.png'), 0, true))
      .toBe('商品/主图/image.png')
  })

  it('checks file count, one-file size, and cumulative size before upload', () => {
    const tiny = new File(['x'], 'tiny.txt')
    expect(complianceFileProblem(Array.from({ length: 3 }, (_, index) => ({
      file: tiny, relativePath: `${String(index)}.txt`,
    })), { ...limits, maxFiles: 2 })).toBe('files')

    const large = new File(['12345'], 'large.txt')
    expect(complianceFileProblem([{ file: large, relativePath: large.name }], {
      ...limits, maxFileBytes: 4,
    })).toBe('size')

    const first = new File(['123'], 'first.txt')
    const second = new File(['456'], 'second.txt')
    expect(complianceFileProblem([
      { file: first, relativePath: first.name }, { file: second, relativePath: second.name },
    ], { ...limits, maxFileBytes: 10, maxTotalBytes: 5 })).toBe('size')
  })
})
