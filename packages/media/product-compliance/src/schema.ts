/** Wire and storage validation for untrusted inspection inputs. */
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { FileUploadReceiptId } from '@deepseek-ai/dsh-client-file-upload/types'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceAssetId, ComplianceProductId, ComplianceReportId, ComplianceReport, ComplianceSource, ComplianceStartRequest } from './types.ts'

const part = z.enum(['title', 'main', 'sku', 'detail', 'unclassified'])
const file = z.object({
  attachmentId: z.string().min(1).transform(value => value as AttachmentId),
  name: z.string(), bytes: z.number().int().nonnegative(),
}).strict()
const source: z.ZodType<ComplianceSource> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('links'), urls: z.array(z.string().min(1)).min(1) }).strict(),
  z.object({ kind: z.literal('report'), reportId: z.uuid().transform(value => value as ComplianceReportId) }).strict(),
  z.object({
    kind: z.literal('materials'),
    files: z.array(z.object({
      receiptId: z.string().min(1).transform(value => value as FileUploadReceiptId), relativePath: z.string().min(1), part: part.optional(),
    }).strict()),
    text: z.string().optional(), name: z.string().optional(), grouping: z.enum(['single', 'subfolders']),
    groups: z.array(z.object({ name: z.string().trim().min(1), paths: z.array(z.string().min(1)), text: z.string().optional() }).strict()
      .refine(group => group.paths.length > 0 || (group.text?.trim().length ?? 0) > 0, 'Product group is empty')).min(1).optional(),
  }).strict().refine(value => value.groups === undefined || value.grouping === 'single' && value.text === undefined && value.name === undefined,
    'Explicit groups require single grouping and group-owned names and text'),
  z.object({
    kind: z.literal('session'), attachmentIds: z.array(z.string().min(1).transform(value => value as AttachmentId)),
    text: z.string().optional(), name: z.string().optional(), grouping: z.enum(['single', 'subfolders']),
  }).strict(),
  z.object({ kind: z.literal('drive'), rootId: z.string().min(1), relativePath: z.string(), grouping: z.enum(['single', 'subfolders']) }).strict(),
])

/** Wire validator shared by preview, UI submission, and the model-facing executor. */
export const complianceStartSchema: z.ZodType<ComplianceStartRequest> = z.object({
  source, partOverrides: z.array(z.object({ relativePath: z.string().min(1), part }).strict()).optional(),
  userText: z.string().optional(),
  folderOrigins: z.array(z.object({ name: z.string().trim().min(1), paths: z.array(z.string().min(1)).min(1) }).strict()).min(1).optional(),
}).strict().refine(value => value.source.kind !== 'report' || value.partOverrides === undefined,
  'An existing report retains its saved material sections').superRefine((value, context) => {
  if (value.folderOrigins === undefined) return
  if (value.source.kind !== 'materials') {
    context.addIssue({ code: 'custom', path: ['folderOrigins'], message: 'Folder origins require uploaded materials' })
    return
  }
  const paths = new Set(value.source.files.map(file => file.relativePath))
  const assigned = new Set<string>()
  for (const [index, folder] of value.folderOrigins.entries()) {
    for (const path of folder.paths) {
      if (!paths.has(path) || assigned.has(path)) {
        context.addIssue({ code: 'custom', path: ['folderOrigins', index, 'paths'], message: 'Each folder material must name one distinct uploaded path' })
      }
      assigned.add(path)
    }
  }
})
/** Report selectors never accept tenant or Host filesystem identities. */
export const complianceQuerySchema = z.object({
  reportId: z.uuid().transform(value => value as ComplianceReportId),
  productId: z.string().optional().transform(value => value as ComplianceProductId | undefined),
  ruleId: z.string().optional(),
}).strict()
/** Durable assets retain relative paths and immutable attachment references. */
export const complianceAssetSchema = z.object({
  id: z.string().min(1).transform(value => value as ComplianceAssetId), relativePath: z.string(), part,
  kind: z.enum(['image', 'text', 'unsupported']), file: file.optional(), mediaType: z.string().optional(), sourceUrl: z.string().optional(),
  texts: z.array(z.object({ text: z.string(), location: z.string() }).strict()).optional(),
  width: z.number().int().positive().optional(), height: z.number().int().positive().optional(), unavailableReason: z.string().optional(),
}).strict()
/** Durable report validator; corrupt persisted records fail visibly instead of becoming clean reports. */
export const complianceReportSchema: z.ZodType<ComplianceReport> = z.object({
  version: z.literal(1), id: z.uuid().transform(value => value as ComplianceReportId),
  owner: z.string().min(1).transform(value => value as SessionId),
  createdAt: z.number(), updatedAt: z.number(), rulesVersion: z.string(), model: z.string(),
  state: z.enum(['running', 'awaiting-user', 'completed', 'cancelled', 'interrupted', 'failed']), error: z.string().optional(),
  products: z.array(z.object({
    id: z.string().min(1).transform(value => value as ComplianceProductId), name: z.string(), sourceUrl: z.string().optional(),
    state: z.enum(['queued', 'running', 'awaiting-user', 'completed', 'failed', 'cancelled']),
    assets: z.array(complianceAssetSchema),
    coverage: z.array(z.object({ part: z.enum(['title', 'main', 'sku', 'detail']), status: z.enum(['complete', 'partial', 'missing']), reason: z.string().optional() }).strict()),
    findings: z.array(z.object({
      id: z.string(), ruleId: z.string(), status: z.enum(['issue', 'suspected', 'needs-evidence', 'unchecked']), summary: z.string(), suggestion: z.string(),
      evidence: z.object({
        assetId: z.string().transform(value => value as ComplianceAssetId).optional(), quote: z.string(), location: z.string(),
        box: z.object({ x: z.number().nonnegative(), y: z.number().nonnegative(),
          width: z.number().positive(), height: z.number().positive() }).strict().optional(),
        related: z.array(z.object({
          assetId: z.string().transform(value => value as ComplianceAssetId), quote: z.string(), location: z.string(),
        }).strict()).optional(),
      }).strict(),
    }).strict()), error: z.string().optional(), retryable: z.boolean().optional(),
    masterVersion: z.string().regex(/^[a-f0-9]{64}$/u).optional(), masterSelectedRow: z.number().int().positive().optional(),
    masterRecord: z.object({ sheet: z.string(), row: z.number().int().positive(), code: z.string(), name: z.string(),
      composition: z.string(), size: z.string(), sizeDefaultUnit: z.enum(['mm', 'cm', 'm']).optional(),
      approval: z.enum(['checked', 'unchecked', 'unknown']) }).strict().optional(),
    recognition: z.array(z.object({
      key: z.string(), assetId: z.string().transform(value => value as ComplianceAssetId), text: z.string(), uncertain: z.boolean(),
      observations: z.array(z.object({ kind: z.enum(['brand', 'logo', 'person', 'layout', 'text', 'other']),
        scope: z.enum(['product', 'shop', 'platform', 'uncertain']), description: z.string(),
        box: z.object({
          x: z.number().nonnegative(), y: z.number().nonnegative(), width: z.number().positive(), height: z.number().positive(),
        }).strict().optional(),
      }).strict()),
    }).strict()).optional(),
  }).strict()),
}).strict()

/** Report storage is private to the tenant Host and each row is additionally Session-owned. */
export const complianceDomain = defineDomain({
  name: 'product_compliance', version: 1,
  tables: { reports: domainTable(complianceReportSchema) },
})
