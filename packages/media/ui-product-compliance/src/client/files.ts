/** Composer attachment paths and pre-upload limits for one material product. */

import type { ComplianceLimits } from '@deepseek-ai/dsh-product-compliance/types'

/** Input problem that must keep the complete draft available for retry. */
export type ComplianceFileProblem = 'duplicate' | 'files' | 'size'

/**
 * Preserve folder paths and give loose images separate paths even when their names match.
 * @param file - browser-owned composer file.
 * @param index - zero-based position in the submitted selection.
 * @param image - whether this is a composer image rather than an ordinary file.
 * @param occupied - paths already reserved by ordinary files, folders, or earlier images.
 * @returns source-relative path sent beside the upload credential.
 */
export function complianceFilePath(file: File, index: number, image = false, occupied?: ReadonlySet<string>): string {
  if (file.webkitRelativePath) return file.webkitRelativePath
  if (!image) return file.name || `material-${String(index + 1)}`
  let sequence = index + 1
  let path = `material-${String(sequence)}/${file.name || 'image.png'}`
  while (occupied?.has(path)) {
    sequence += 1
    path = `material-${String(sequence)}/${file.name || 'image.png'}`
  }
  return path
}

/**
 * Check limits that are knowable before any image upload begins.
 * @param files - complete composer selection for this product.
 * @param limits - Host-advertised intake limits.
 * @returns the first actionable input problem, if any.
 */
export function complianceFileProblem(
  files: readonly { readonly file: File; readonly relativePath: string }[],
  limits: ComplianceLimits,
): ComplianceFileProblem | undefined {
  if (files.length > limits.maxFiles) return 'files'
  const paths = new Set<string>()
  let bytes = 0
  for (const item of files) {
    if (paths.has(item.relativePath)) return 'duplicate'
    paths.add(item.relativePath)
    bytes += item.file.size
    if (item.file.size > limits.maxFileBytes || bytes > limits.maxTotalBytes) return 'size'
  }
  return undefined
}
