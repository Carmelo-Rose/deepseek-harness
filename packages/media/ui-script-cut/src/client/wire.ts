/** Validate review HTTP data before the browser renders or navigates media. */
import { z } from 'zod'
const interval = z.tuple([z.number().nonnegative(), z.number().positive()]).refine(([start, end]) => end > start)
const media = z.string().refine(value => value.startsWith('api/script-cut?'))
/** Review response validator. */
export const viewSchema = z.object({
  id: z.uuid(), sourceName: z.string(), source: z.string(), script: z.string(),
  stage: z.string(), error: z.string(), currentVersion: z.number().int().nonnegative(), selectedVersion: z.number().int().nonnegative(),
  jobId: z.string().nullable(),
  versions: z.array(z.object({ version: z.number().int().positive(), createdAt: z.string(), review: z.string() })),
  beats: z.array(z.object({
    id: z.number().int().positive(), text: z.string(), src: interval, out: interval, core: interval.nullable(),
    speed: z.number(), action: z.string(), reason: z.string(), support: z.string(), gap: z.string(),
    alt: z.array(z.tuple([z.number(), z.number(), z.string()])),
  })),
  checks: z.array(z.object({ level: z.string(), check: z.string(), detail: z.string() })),
  media: z.object({ preview: media, source: media, reference: media, report: media, edl: media }),
})
/** Recent source menu response validator. */
export const recentSchema = z.array(z.object({
  id: z.uuid(), sourceName: z.string(), script: z.string(), currentVersion: z.number(), stage: z.string(), canReview: z.boolean(),
}))
/** Locally validated review data. */
export type View = z.infer<typeof viewSchema>
/** Locally validated recent source data. */
export type Recent = z.infer<typeof recentSchema>
