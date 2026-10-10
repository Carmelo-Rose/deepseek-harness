/** Validate review HTTP data before the browser renders or navigates media. */
import { z } from 'zod'
const interval = z.tuple([z.number().nonnegative(), z.number().positive()]).refine(
  ([start, end]) => end > start,
)
const media = z.string().refine(value => value.startsWith('api/script-cut?'))
const optionalMedia = z.string().refine(value => value === '' || value.startsWith('api/script-cut?'))
const removal = z.object({
  from: z.number().nonnegative(), to: z.number().positive(), reason: z.string(),
}).refine(value => value.to > value.from)
const trim = z.object({
  duration: z.number().nonnegative(), transcriptionAvailable: z.boolean(), retake: z.enum(['both', 'later', 'earlier', 'off']),
  retakes: z.array(z.object({ earlier: interval, later: interval, similarity: z.number(), auto: z.boolean() })),
  variants: z.array(z.object({
    id: z.string(), label: z.string(), keep: z.enum(['later', 'earlier', 'off']),
    video: media, download: media, checkImage: optionalMedia,
    segments: z.array(interval), cuts: z.array(removal),
    length: z.number().nonnegative(), rendered: z.number().nonnegative(),
  })),
})
/** Review response validator. */
export const viewSchema = z.object({
  id: z.uuid(), sourceName: z.string(), source: z.string(), script: z.string(),
  mode: z.enum(['pick', 'trim']), trim: trim.nullable(),
  stage: z.string(), error: z.string(), currentVersion: z.number().int().nonnegative(), selectedVersion: z.number().int().nonnegative(),
  jobId: z.string().nullable(),
  versions: z.array(z.object({ version: z.number().int().positive(), createdAt: z.string(), review: z.string() })),
  beats: z.array(z.object({
    id: z.number().int().positive(), text: z.string(), src: interval, out: interval, vo: interval, core: interval.nullable(),
    speed: z.number(), action: z.string(), reason: z.string(), support: z.string(), gap: z.string(),
    alt: z.array(z.tuple([z.number(), z.number(), z.string()])),
    sync: z.array(z.object({ word: z.string(), delta: z.number(), must: z.boolean() })),
  })),
  checks: z.array(z.object({ level: z.string(), check: z.string(), detail: z.string() })),
  media: z.object({
    cut: optionalMedia, voice: optionalMedia, sample: optionalMedia, source: media,
    reference: optionalMedia, report: media, edl: optionalMedia,
  }),
}).superRefine((view, context) => {
  if (view.mode === 'trim' && view.selectedVersion > 0 && !view.trim?.variants.some(variant => variant.id === '去停顿')) {
    context.addIssue({ code: 'custom', path: ['trim', 'variants'], message: 'published trim requires its main variant' })
  }
  if (view.mode === 'pick' || view.selectedVersion > 0) {
    for (const field of ['cut', 'reference'] as const) {
      if (view.media[field] === '') context.addIssue({ code: 'custom', path: ['media', field], message: 'published media route is required' })
    }
  }
})
/** Locally validated review data. */
export type View = z.infer<typeof viewSchema>
