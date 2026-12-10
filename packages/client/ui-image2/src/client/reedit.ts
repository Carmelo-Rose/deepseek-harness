/**
 * Fill the Image2 composer from one history row: the prompt the reader wrote,
 * reference images, and the generation settings. Edit again on a job card and
 * Reuse settings in history both call this, and neither sends a new job.
 */

import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { Image2HistoryItem, Image2InspirationUse, Image2JobId } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_MINISO_LOGO_TEMPLATE_ID, isImage2LogoOperation } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_SUBJECT_SOURCE, IMAGE2_TOOL_ID, IMAGE2_VARIANT_COUNTS } from './constants.ts'
import type { Image2ModeState } from './stores.ts'

/** Composer facts that count as unsent work. */
export interface Image2ComposerOccupancy {
  /** Plain draft text, including whitespace the reader has not sent. */
  readonly draft: string
  /** Browser-owned attachment ids currently on the rail. */
  readonly attachmentIds: readonly string[]
  /** Composer tool focus; null is the ordinary composer, not another tool. */
  readonly toolFocus: string | null
}

/** Settings {@link Image2ModeState} restores from one history row. */
export type Image2RefillSettings = Pick<
  Image2ModeState,
  'templateId' | 'logoOperation' | 'model' | 'includeReferenceModels' | 'referenceModels' | 'aspectRatio' | 'variants'
>

/** Notice the caller shows above the composer. */
export type Image2RefillNotice =
  | { readonly kind: 'missing' }
  | { readonly kind: 'skipped'; readonly count: number }
  | { readonly kind: 'subjects'; readonly count: number }

/**
 * One `@subject` chip restored into the draft. The text at `offset` stays
 * `@name`, which is the chip's clipboard form.
 */
export interface Image2RefillChip {
  readonly source: typeof IMAGE2_SUBJECT_SOURCE
  readonly ref: string
  readonly offset: number
  readonly length: number
  readonly label: string
  readonly clipboardText: string
  readonly thumbnailUrl: string
}

/** Draft written when the prompt still contains live `@subject` chips. */
export interface Image2RefillDraft {
  readonly text: string
  readonly references: readonly Image2RefillChip[]
}

/** A subject the current session library can still turn back into a chip. */
export interface Image2RefillSubject {
  readonly id: string
  readonly name: string
  readonly thumbnailUrl: string
}

/** What one refill did to the composer. */
export type Image2RefillResult =
  | { readonly kind: 'needs-confirm' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'filled'; readonly skippedReferences: number }

/**
 * Result of the injected edit-again verb, including a list failure the refill
 * itself does not produce.
 */
export type Image2ReeditResult =
  | Image2RefillResult
  | { readonly kind: 'failed'; readonly message: string }

/** Writers and readers one refill needs. The function does not send. */
export interface Image2RefillDeps {
  /** History row for the job, or undefined when that row is gone. */
  loadItem: (jobId: Image2JobId) => Image2HistoryItem | undefined | Promise<Image2HistoryItem | undefined>
  /** Current draft, rail, and tool focus. */
  readComposer: () => Image2ComposerOccupancy
  /** Drop the draft and every rail attachment. Used only when the reader confirms a replacement. */
  clearComposer: () => void
  /**
   * Replace the draft. A string is a chip-free prompt. A draft carries
   * `@subject` chips at the offsets of the original prompt.
   */
  setDraft: (draft: string | Image2RefillDraft) => void
  /** Write model, ratio, count, reference models, and template id. */
  restore: (next: Image2RefillSettings) => void
  /**
   * Stage one reference at full resolution.
   * Reject when the attachment cannot be read; the refill skips that image.
   */
  attachReference: (ref: ImageAttachmentRef) => Promise<void>
  /** Switch the composer to Image2 and focus it. */
  focus: () => void
  /** Whether this build can still apply the recorded inspiration template. */
  templateAvailable: (use: Image2InspirationUse) => boolean | Promise<boolean>
  /**
   * The live subject with this name, if the session library still has it.
   * Absent means the mention stays ordinary text.
   */
  subjectNamed: (name: string) => Image2RefillSubject | undefined
  /** Report a missing row, skipped references, or subjects rewritten as text. */
  notify: (notice: Image2RefillNotice) => void
}

/** One compiled subject mention aligned back onto the reader's prompt. */
interface SubjectMention {
  readonly name: string
  /** 1-based image number written into the compiled prompt. */
  readonly mentionIndex: number
  readonly offset: number
  readonly length: number
}

/**
 * Read one compiled subject mention starting at `index`.
 * Chinese and English are the two forms this client writes.
 * @param text - compiled prompt.
 * @param index - index to test.
 * @returns the mention, or undefined when `index` is ordinary text.
 */
function mentionAt(text: string, index: number): { name: string; mentionIndex: number; length: number } | undefined {
  const slice = text.slice(index)
  const zh = /^参考图(\d+)（([^）]+)）/u.exec(slice)
  const match = zh ?? /^reference image (\d+) \(([^)]+)\)/u.exec(slice)
  if (match === null) return undefined
  const indexText = match[1]
  const name = match[2]
  /* v8 ignore next -- exec of these patterns fills both groups */
  if (indexText === undefined || name === undefined) return undefined
  return { name, mentionIndex: Number(indexText), length: match[0].length }
}

/**
 * Align `@name` in the reader's prompt with `参考图N（name）` in the compiled prompt.
 * The two strings share every other character, so a divergence is one subject.
 * @param prompt - prompt the reader wrote, chips already shown as `@name`.
 * @param generationPrompt - prompt sent to the vendor.
 * @returns the mentions in prompt order.
 */
function subjectMentions(prompt: string, generationPrompt: string): readonly SubjectMention[] {
  const mentions: SubjectMention[] = []
  let promptAt = 0
  let compiledAt = 0
  while (promptAt < prompt.length && compiledAt < generationPrompt.length) {
    if (prompt[promptAt] === generationPrompt[compiledAt]) {
      promptAt += 1
      compiledAt += 1
      continue
    }
    const mention = mentionAt(generationPrompt, compiledAt)
    if (mention === undefined || !prompt.startsWith(`@${mention.name}`, promptAt)) break
    const token = `@${mention.name}`
    mentions.push({
      name: mention.name,
      mentionIndex: mention.mentionIndex,
      offset: promptAt,
      length: token.length,
    })
    promptAt += token.length
    compiledAt += mention.length
  }
  return mentions
}

/**
 * Index of a compiled mention in the history row's reference list.
 * One leading template master is already included in the mention number.
 * A per-slot master set is a longer prefix that the mention number does not repeat.
 * @param mentionIndex - 1-based number from the compiled prompt.
 * @param slotMasterCount - per-slot master prefix, when this row recorded one.
 * @returns the reference index, which may fall outside the list.
 */
function referenceIndexOf(mentionIndex: number, slotMasterCount: number | undefined): number {
  const masters = slotMasterCount ?? 0
  return masters > 1 ? masters + mentionIndex - 2 : mentionIndex - 1
}

/**
 * Whether the composer holds unsent work that a refill would replace.
 * Another tool's focus counts; the ordinary composer and Image2 do not, by themselves.
 * @param composer - draft, rail, and tool focus.
 * @returns true when the reader must confirm before the refill replaces that work.
 */
export function image2ComposerOccupied(composer: Image2ComposerOccupancy): boolean {
  return composer.draft.trim() !== ''
    || composer.attachmentIds.length > 0
    || (composer.toolFocus !== null && composer.toolFocus !== IMAGE2_TOOL_ID)
}

/**
 * Refill the composer from one history row, or ask first when it is occupied.
 * A missing row leaves the composer unchanged. Reference images that cannot be
 * read are skipped; the prompt and settings still land. This never calls generate.
 * @param jobId - history row to load.
 * @param deps - readers and writers for that session's composer.
 * @param options - `replace` clears occupied content and refills; omit it to refuse an occupied composer.
 * @returns whether the composer was filled, the row is gone, or the reader must confirm.
 */
export async function refillImage2Composer(
  jobId: Image2JobId,
  deps: Image2RefillDeps,
  options?: { readonly replace?: boolean },
): Promise<Image2RefillResult> {
  const item = await deps.loadItem(jobId)
  if (item === undefined) {
    deps.notify({ kind: 'missing' })
    return { kind: 'missing' }
  }
  const composer = deps.readComposer()
  if (options?.replace !== true && image2ComposerOccupied(composer)) {
    return { kind: 'needs-confirm' }
  }
  if (options?.replace === true) deps.clearComposer()
  const inspiration = item.inspiration
  const templateId = inspiration !== undefined && await deps.templateAvailable(inspiration)
    ? inspiration.id
    : null
  deps.restore({
    templateId,
    ...(templateId === IMAGE2_MINISO_LOGO_TEMPLATE_ID && isImage2LogoOperation(item.snapshot.model)
      ? { logoOperation: item.snapshot.model } : {}),
    model: item.model,
    includeReferenceModels: item.includeReferenceModels === true,
    referenceModels: item.referenceModels ?? null,
    aspectRatio: item.aspectRatio,
    // An each-image row ran one slot per source image; resending those images
    // repeats that, so the count menu goes back to its first choice.
    variants: item.eachImage === true
      ? IMAGE2_VARIANT_COUNTS[0]
      : IMAGE2_VARIANT_COUNTS.find(count => count === item.variants) ?? IMAGE2_VARIANT_COUNTS[0],
  })
  const claimed = new Set<number>()
  const chips: Image2RefillChip[] = []
  let missingSubjects = 0
  for (const mention of subjectMentions(item.prompt, item.generationPrompt)) {
    const subject = deps.subjectNamed(mention.name)
    const index = referenceIndexOf(mention.mentionIndex, item.slotMasterCount)
    if (subject === undefined) {
      missingSubjects += 1
      continue
    }
    if (index < item.references.length) claimed.add(index)
    chips.push({
      source: IMAGE2_SUBJECT_SOURCE,
      ref: subject.id,
      offset: mention.offset,
      length: mention.length,
      label: subject.name,
      clipboardText: `@${subject.name}`,
      thumbnailUrl: subject.thumbnailUrl,
    })
  }
  deps.setDraft(chips.length === 0 ? item.prompt : { text: item.prompt, references: chips })
  let skipped = 0
  for (const [index, ref] of item.references.entries()) {
    if (claimed.has(index)) continue
    try {
      await deps.attachReference(ref)
    } catch (error: unknown) {
      // The attachment was deleted or its original bytes could not be read.
      skipped += 1
      void error
    }
  }
  deps.focus()
  if (skipped > 0) deps.notify({ kind: 'skipped', count: skipped })
  if (missingSubjects > 0) deps.notify({ kind: 'subjects', count: missingSubjects })
  return { kind: 'filled', skippedReferences: skipped }
}
