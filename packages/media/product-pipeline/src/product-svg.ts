/**
 * Strict XML parsing and explicit text offsets for the product SVG outline converter.
 * @module @deepseek-ai/dsh-product-pipeline/product-svg
 */
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'

/**
 * Reject characters XML 1.0 cannot represent, including unpaired UTF-16 surrogates.
 * @param text - exact product copy or decoded XML content.
 * @returns normally for representable text; throws without removing characters.
 */
export function assertProductXmlCharacters(text: string): void {
  for (const character of text) {
    const code = character.codePointAt(0) ?? -1
    if (code !== 9 && code !== 10 && code !== 13
      && !(code >= 0x20 && code <= 0xd7ff) && !(code >= 0xe000 && code <= 0xfffd)
      && !(code >= 0x10000 && code <= 0x10ffff)) {
      throw new Error('product-pipeline: text contains an invalid XML character')
    }
  }
}

function malformed(): never {
  throw new Error('product-pipeline: malformed product SVG')
}

function checkNode(node: Node): void {
  assertProductXmlCharacters(node.nodeValue ?? '')
  if (node.nodeType === 8 && node.nodeValue?.includes('--')) malformed()
  if (node.nodeType === 1) {
    const element = node as Element
    for (const attribute of Array.from(element.attributes)) {
      assertProductXmlCharacters(attribute.value)
      if (attribute.prefix && !attribute.namespaceURI) malformed()
    }
    if (element.prefix && !element.namespaceURI) malformed()
  }
  for (let child = node.firstChild; child !== null; child = child.nextSibling) checkNode(child)
}

function pixelDimension(value: string | null): number {
  if (value === null || !/^\d+(?:\.\d+)?(?:px)?$/u.test(value)) malformed()
  const pixels = Number(value.replace(/px$/u, ''))
  if (!Number.isFinite(Math.fround(pixels)) || Math.fround(pixels) <= 0 || pixels > 268_402_689) malformed()
  return pixels
}

/**
 * Validate a UTF-8 SVG before native parsing and express explicit letter spacing as supported dx offsets.
 * @param svg - owned product SVG with positive pixel dimensions.
 * @returns canonical SVG XML; rejects malformed XML, invalid characters, or unsupported spaced text.
 */
export function prepareProductSvg(svg: Buffer): string {
  const source = new TextDecoder('utf-8', { fatal: true }).decode(svg)
  assertProductXmlCharacters(source)
  if (/<!DOCTYPE/iu.test(source)) malformed()
  const document = new DOMParser({ errorHandler: { warning: malformed, error: malformed, fatalError: malformed } })
    .parseFromString(source, 'image/svg+xml')
  checkNode(document)
  const root = document.getElementsByTagName('*').item(0)
  if (!root || root !== document.documentElement || root.tagName !== 'svg'
    || (root.namespaceURI && root.namespaceURI !== 'http://www.w3.org/2000/svg')) malformed()
  // Match sharp's existing input-pixel budget before creating the native SVG canvas.
  if (pixelDimension(root.getAttribute('width')) * pixelDimension(root.getAttribute('height')) > 268_402_689) malformed()
  for (let node = document.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === 3 && node.nodeValue?.trim()) malformed()
    if (node.nodeType === 1 && node !== root) malformed()
  }
  for (const element of Array.from(root.getElementsByTagName('*'))) {
    const spacing = element.getAttribute('letter-spacing')
    if (spacing === null || spacing === '' || spacing === 'normal' || Number(spacing) === 0) continue
    if (element.tagName !== 'text' || element.getElementsByTagName('*').length !== 0
      || !/^-?\d+(?:\.\d+)?(?:px)?$/u.test(spacing)) {
      throw new Error('product-pipeline: unsupported SVG letter spacing')
    }
    const distance = Number(spacing.replace(/px$/u, ''))
    const text = element.textContent
    const offsets = (element.getAttribute('dx') ?? '').trim().split(/[\s,]+/u).filter(Boolean).map(Number)
    if (offsets.some(offset => !Number.isFinite(offset))) malformed()
    // The first origin stays fixed; subsequent character origins keep the template's extra advance.
    element.setAttribute('dx', Array.from(text).map((_character, index) => (offsets[index] ?? 0) + (index ? distance : 0)).join(' '))
  }
  return new XMLSerializer().serializeToString(root, false, undefined, { requireWellFormed: true })
}
