/** Browser-safe parsing of folder origins retained in inspection user messages. */
import { z } from 'zod'
import type { ComplianceSubmittedFolder } from '@deepseek-ai/dsh-product-compliance/types'

const folderSource = z.object({
  kind: z.literal('user'), toolFeature: z.literal('product-compliance'),
  folders: z.array(z.object({
    name: z.string().min(1), bytes: z.number().int().nonnegative(),
    materials: z.array(z.object({
      contentIndex: z.number().int().nonnegative(),
      attachmentId: z.string().min(1).transform(value => value as ComplianceSubmittedFolder['materials'][number]['attachmentId']),
      relativePath: z.string().min(1),
    })).min(1),
  })).min(1),
}).refine((source) => {
  const occurrences = source.folders.flatMap(folder => folder.materials.map(material => material.contentIndex))
  return new Set(occurrences).size === occurrences.length
})

/**
 * Read original folder membership from a durable user-message source.
 * @param source - source supplied by the generic transcript renderer.
 * @returns validated folder origins, or undefined for legacy or malformed sources.
 */
export function readComplianceSubmissionFolders(source: unknown): readonly ComplianceSubmittedFolder[] | undefined {
  const result = folderSource.safeParse(source)
  return result.success ? result.data.folders : undefined
}
