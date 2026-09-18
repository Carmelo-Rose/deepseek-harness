/**
 * Compilation of one Image2 submission: the reference occurrences of the
 * draft decide both the prompt the vendor receives and the image list that
 * accompanies it, so the two are planned together here and nowhere else.
 *
 * Ordinary rail attachments come first, in rail order; `@subject` chips
 * follow in the order they appear in the text. A subject whose picture is
 * already on the rail (or already appended by an earlier chip) reuses that
 * slot instead of sending the same image twice, so `参考图N` always names the
 * position the vendor actually sees. Template base images precede
 * these planned slots; each vendor call sees one leading master, and that
 * position counts toward subject numbering, the six-image cap, and the
 * numbering note.
 */
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type {
  ComposerSubmitReference, DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IMAGE2_MAX_IMAGES, IMAGE2_SUBJECT_SOURCE } from './constants.ts'
import type { Image2Subject } from './subjects.ts'

/** One image slot of the planned request, in send order. */
export type Image2ImageSlot =
  | { readonly kind: 'draft'; readonly draftId: DraftAttachmentId }
  | { readonly kind: 'attachment'; readonly ref: ImageAttachmentRef }

/** A submission that may be sent. */
export interface Image2PlannedSubmission {
  readonly ok: true
  /** Prompt actually sent: subject chips compiled to `参考图N（name）` plus the numbering note. */
  readonly generationPrompt: string
  /** Reference images in send order; the rail first, subject-only pictures after. */
  readonly slots: readonly Image2ImageSlot[]
  /** How many of the slots came from `@subject` chips rather than the rail. */
  readonly subjectSlots: number
}

/** A submission that must be refused, with the reason the composer reports. */
export interface Image2RejectedSubmission {
  readonly ok: false
  /** `subject-missing`: a chip outlived its subject. `too-many-images`: over the six-image cap. */
  readonly reason: 'subject-missing' | 'too-many-images'
  /** Merged image count for the cap message; the plan is not sendable either way. */
  readonly count: number
}

/** Everything the planner needs that it cannot derive from the draft alone. */
export interface Image2PlanInput {
  /** The composer's clipboard projection; `references` offsets index this string. */
  readonly draftText: string
  /** Reference occurrences in document order. */
  readonly references: readonly ComposerSubmitReference[]
  /** Rail draft images in composer order. */
  readonly imageIds: readonly DraftAttachmentId[]
  /** Resolve one subject chip's reference id against the live library. */
  readonly subjectOf: (ref: string) => Image2Subject | undefined
  /** Render one compiled subject mention, e.g. `参考图2（红色帽子）`. */
  readonly mention: (position: number, name: string) => string
  /** Render the trailing numbering note for a prompt that mentions subjects. */
  readonly note: (count: number) => string
  /**
   * Template images preceding the planned slots, counted in subject positions
   * and against the six-image cap. Each vendor call sees one leading master.
   */
  readonly leadingSlotCount?: number
}

/** Result of planning one submission. */
export type Image2PlanResult = Image2PlannedSubmission | Image2RejectedSubmission

/**
 * Plan one Image2 submission from the composer's own view of the attempt.
 * @param input - draft projection, occurrences, rail images, and the copy.
 * @returns the compiled prompt and merged image list, or the refusal.
 */
export function planImage2Submission(input: Image2PlanInput): Image2PlanResult {
  const leading = input.leadingSlotCount ?? 0
  const slots: Image2ImageSlot[] = input.imageIds.map(draftId => ({ kind: 'draft', draftId }))
  const positionOf = new Map<string, number>()
  input.imageIds.forEach((draftId, index) => { positionOf.set(`draft:${String(draftId)}`, index) })
  const railSlots = slots.length

  let out = ''
  let cursor = 0
  let mentions = 0
  for (const reference of input.references) {
    out += input.draftText.slice(cursor, reference.offset)
    cursor = reference.offset + reference.length
    if (reference.source !== IMAGE2_SUBJECT_SOURCE) {
      out += reference.serializedText
      continue
    }
    const subject = input.subjectOf(reference.ref)
    if (subject === undefined) return { ok: false, reason: 'subject-missing', count: slots.length }
    const key = subject.image.kind === 'draft'
      ? `draft:${String(subject.image.draftId)}`
      : `attachment:${String(subject.image.ref.attachmentId)}`
    let position = positionOf.get(key)
    if (position === undefined) {
      position = slots.length
      positionOf.set(key, position)
      slots.push(subject.image.kind === 'draft'
        ? { kind: 'draft', draftId: subject.image.draftId }
        : { kind: 'attachment', ref: subject.image.ref })
    }
    mentions += 1
    out += input.mention(leading + position + 1, subject.name)
  }
  out += input.draftText.slice(cursor)

  if (slots.length + leading > IMAGE2_MAX_IMAGES) {
    return { ok: false, reason: 'too-many-images', count: slots.length + leading }
  }
  const generationPrompt = mentions === 0
    ? out.trim()
    : `${out.trim()}\n\n${input.note(slots.length + leading)}`
  return {
    ok: true,
    generationPrompt,
    slots,
    subjectSlots: slots.length - railSlots,
  }
}
