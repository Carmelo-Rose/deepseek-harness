/** Bounded immutable snapshots of operator-approved Logo images. */
import { createReadStream } from 'node:fs'
import sharp from 'sharp'
import type { Config } from './config.ts'
import type { ComplianceDetectorOptions } from './detector.ts'
import type { ComplianceMaterialIO } from './materials.ts'
import { prepareLogoReference } from './logo-compare.ts'

/**
 * Load configured standards and retain their exact image bytes as immutable evidence.
 * @param config - Validated paths and image comparison limits.
 * @param io - Attachment writer used for audit evidence.
 * @param signal - Service lifetime cancellation.
 * @returns prepared references; an empty configured list returns an empty array.
 */
export async function loadLogoStandards(
  config: Config, io: ComplianceMaterialIO, signal: AbortSignal,
): Promise<NonNullable<ComplianceDetectorOptions['logoComparison']>['references']> {
  const references: Array<NonNullable<ComplianceDetectorOptions['logoComparison']>['references'][number]> = []
  let total = 0
  for (const standard of config.logoReferences) {
    signal.throwIfAborted()
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of createReadStream(standard.path, { signal }) as AsyncIterable<Buffer>) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      total += bytes.length
      if (size > config.limits.maxFileBytes || total > config.limits.maxTotalBytes) throw /* plain-error: loadLogoStandards throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: Logo standards exceed image byte limits')
      chunks.push(bytes)
    }
    const data = await sharp(Buffer.concat(chunks), { limitInputPixels: config.limits.maxImagePixels }).rotate().png().toBuffer()
    if (data.length > config.limits.maxFileBytes) throw /* plain-error: loadLogoStandards throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: normalized Logo standard exceeds the image byte limit')
    const template = await prepareLogoReference(standard.id, data, config.logoComparison, config.limits.maxImagePixels)
    const file = await io.saveFile(data, `logo-standard-${standard.id}.png`)
    references.push({ file, template })
  }
  return references
}
