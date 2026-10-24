/** Browser-only product assignments over the original upload paths. */
import type { ComposerAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ComplianceMaterialGroup } from '@deepseek-ai/dsh-product-compliance/types'
import { complianceFilePath } from './files.ts'

/** One captured attachment; its path is reused by the organizer and upload. */
export interface ComplianceMaterial {
  readonly attachment: ComposerAttachment
  readonly relativePath: string
}

/** Confirmed products and their captured browser materials. */
export interface ComplianceSelection {
  readonly materials: readonly ComplianceMaterial[]
  readonly groups: readonly ComplianceMaterialGroup[]
}

/**
 * Reserve upload paths once, preserving folder paths and separating loose names.
 * @param attachments - complete captured composer selection.
 * @returns ordered material references for review and submission.
 */
export function complianceMaterials(attachments: readonly ComposerAttachment[]): ComplianceMaterial[] {
  const occupied = new Set(attachments.flatMap((attachment, index) => attachment.kind !== 'image' || attachment.file.webkitRelativePath
    ? [complianceFilePath(attachment.file, index)] : []))
  const assigned = new Set<string>()
  return attachments.map((attachment, index) => {
    const relativePath = complianceFilePath(attachment.file, index,
      attachment.kind === 'image' || assigned.has(attachment.file.name), occupied)
    occupied.add(relativePath)
    assigned.add(relativePath)
    return { attachment, relativePath }
  })
}

/**
 * Suggest visible product groups from selection structure, with copy assigned once.
 * @param materials - captured files with stable upload paths.
 * @param text - copied product text without the activation sentence.
 * @param textName - localized name of a separate copy-only product.
 * @returns folder groups and one group per loose file or ZIP, followed by copied text.
 */
export function suggestedComplianceGroups(
  materials: readonly ComplianceMaterial[], text: string | undefined, textName: string,
): ComplianceMaterialGroup[] {
  const groups = new Map<string, ComplianceMaterialGroup>()
  for (const material of materials) {
    const folder = (material.attachment.file.webkitRelativePath || '').split('/')[0]
    const key = folder ? `folder:${folder}` : material.relativePath
    const previous = groups.get(key)
    groups.set(key, { name: previous?.name ?? (folder || material.attachment.file.name),
      paths: [...(previous?.paths ?? []), material.relativePath] })
  }
  return [...groups.values(), ...(text === undefined ? [] : [{ name: textName, paths: [], text }])]
}
