/** URL and file checks for the Zhejiang invoice download flow. */
const TAX_ORIGIN = 'https://dppt.zhejiang.chinatax.gov.cn:8443'

/**
 * Check the QR code's complete text against the supported invoice entry.
 * @param text - Decoded QR code text.
 * @returns Whether the text is an invoice entry without additional URL components.
 */
export function isInvoiceEntry(text: string): boolean {
  return text === text.trim() && /^https:\/\/dppt\.zhejiang\.chinatax\.gov\.cn:8443\/v\/[A-Za-z0-9_-]{46}$/.test(text)
}

/**
 * Check a request or redirect destination before sending it to the tax service.
 * @param url - Absolute URL to inspect.
 * @returns Whether the URL belongs to the permitted HTTPS origin.
 */
export function isTaxOrigin(url: string): boolean {
  try {
    const parsed = new URL(url)
    return url.length <= 4096 && parsed.protocol === 'https:' && parsed.origin === TAX_ORIGIN
      && parsed.username === '' && parsed.password === '' && parsed.hash === ''
  } catch {
    return false
  }
}

/**
 * Check a browser-generated download URL.
 * @param url - Download URL reported by Chrome.
 * @returns Whether the URL is a blob created by the tax service.
 */
export function isTaxBlob(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'blob:' && parsed.origin === TAX_ORIGIN && parsed.hash === ''
  } catch {
    return false
  }
}

/**
 * Check the bytes returned by the tax service before passing them to a PDF reader.
 * @param bytes - Downloaded content.
 * @returns Whether the content has a PDF header and a trailing end marker.
 */
export function isPdf(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || Buffer.from(bytes.subarray(0, 5)).toString('ascii') !== '%PDF-') return false
  return Buffer.from(bytes.subarray(Math.max(0, bytes.length - 1024))).includes('%%EOF')
}
