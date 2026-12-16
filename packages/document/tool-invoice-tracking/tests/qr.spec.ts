import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { isInvoiceEntry, isPdf, isTaxBlob, isTaxOrigin } from '../src/qr-policy.ts'
import { downloadInvoice } from '../src/qr.ts'

const origin = 'https://dppt.zhejiang.chinatax.gov.cn:8443'
const entry = `${origin}/v/${'A'.repeat(46)}`

describe('invoice QR policy', () => {
  it('accepts only the complete Zhejiang invoice entry', () => {
    expect(isInvoiceEntry(entry)).toBe(true)
    for (const value of [
      `${entry}?token=extra`, `${entry}#extra`, `${entry}/`, `${entry}\n`,
      entry.slice(0, -1), entry.replace(':8443', ''), entry.replace('https:', 'http:'),
      entry.replace('gov.cn', 'gov.cn.example.org'), entry.replace('/v/', '/other/'),
      entry.replace('A'.repeat(46), '%2f' + 'A'.repeat(43)),
    ]) expect(isInvoiceEntry(value)).toBe(false)
  })

  it('restricts requests and redirects to the tax origin', () => {
    expect(isTaxOrigin(`${origin}/page?key=value`)).toBe(true)
    for (const value of [
      'https://example.org/', 'http://dppt.zhejiang.chinatax.gov.cn:8443/',
      'https://dppt.zhejiang.chinatax.gov.cn/', 'https://user:pass@dppt.zhejiang.chinatax.gov.cn:8443/',
      `${origin}/page#fragment`, `blob:${origin}/example-id`, '/relative', 'file:///tmp/file.pdf',
    ]) expect(isTaxOrigin(value)).toBe(false)
  })

  it('accepts only blobs from the tax origin', () => {
    expect(isTaxBlob(`blob:${origin}/example-id`)).toBe(true)
    expect(isTaxBlob('blob:https://example.org/example-id')).toBe(false)
    expect(isTaxBlob(`${origin}/example-id`)).toBe(false)
    expect(isTaxBlob('blob:null/example-id')).toBe(false)
  })

  it('requires a PDF header and end marker', () => {
    expect(isPdf(Buffer.from('%PDF-1.7\nexample\n%%EOF\n'))).toBe(true)
    expect(isPdf(Buffer.from('<html>%%EOF</html>'))).toBe(false)
    expect(isPdf(Buffer.from('%PDF-1.7\ntruncated'))).toBe(false)
  })
})

describe('downloadInvoice', () => {
  it('rejects unsupported data before opening Chrome', async () => {
    await expect(downloadInvoice(Buffer.from('not an image'), new AbortController().signal)).rejects.toThrow('PNG')
  })

  it('rejects an image without a supported QR code', async () => {
    const image = await sharp({ create: { width: 32, height: 32, channels: 4, background: 'white' } }).png().toBuffer()
    await expect(downloadInvoice(image, new AbortController().signal)).rejects.toThrow('二维码')
  })

  it('honors cancellation before decoding', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(downloadInvoice(new Uint8Array(), controller.signal)).rejects.toBe(controller.signal.reason)
  })
})
