/**
 * Session-scoped Image2 subject library. A subject is a named picture the
 * user can drop into the prompt as `@name`; the library is Session-local by
 * design (Mono's semantics), so nothing here outlives the Session scope that
 * created it and no subject is ever persisted.
 *
 * The registry owns three facts the rest of the surface reads: which subjects
 * exist, whether `@subject` may be offered at all right now (the chip pushes
 * that down — focus and template are its truth, not the registry's), and why
 * a submit carrying subject chips must be refused when it may not.
 */
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ComposerAttachment, DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IMAGE2_SUBJECT_NAME_MAX } from './constants.ts'

/** What a subject sends: one composer draft image, or one admitted attachment. */
export type Image2SubjectImage =
  | { readonly kind: 'draft'; readonly draftId: DraftAttachmentId }
  | { readonly kind: 'attachment'; readonly ref: ImageAttachmentRef }

/** One named picture usable as `@name` inside an Image2 prompt. */
export interface Image2Subject {
  /** Registry-local identity; also the trigger source's reference id. */
  readonly id: string
  /** Display name, `@`-free and whitespace-collapsed. */
  readonly name: string
  /** Browser-resolvable preview shown in the menu row and the inline chip. */
  readonly thumbnailUrl: string
  /** The picture this subject stands for. */
  readonly image: Image2SubjectImage
  /**
   * Identity of the picture behind the subject. Two creations from the same
   * source image converge on one subject, and deleting that source deletes
   * exactly the subjects derived from it.
   */
  readonly originKey: string
  /** True when the registry minted the draft image and must release it at teardown. */
  readonly owned: boolean
}

/** One creation request; `name` may be blank and falls back in order. */
export interface Image2SubjectDraft {
  /** User-typed name; blank falls back to `fallbackName`, then a numbered name. */
  readonly name: string
  /** Name to use when the user typed nothing (a file name or a prompt digest). */
  readonly fallbackName?: string
  readonly thumbnailUrl: string
  readonly image: Image2SubjectImage
  readonly originKey: string
  readonly owned: boolean
}

/** Why a submit carrying subject chips must be refused, or undefined when it may proceed. */
export type Image2SubjectBlock = 'inactive' | 'structured' | undefined

/**
 * Dedupe key of one draft image.
 * @param draftId - browser-owned draft image id.
 * @returns the source identity a subject derived from it carries.
 */
export function image2DraftOrigin(draftId: DraftAttachmentId): string {
  return `draft:${String(draftId)}`
}

/**
 * Dedupe key of one admitted attachment.
 * @param ref - durable image reference.
 * @returns the source identity a subject derived from it carries.
 */
export function image2AttachmentOrigin(ref: ImageAttachmentRef): string {
  return `attachment:${String(ref.attachmentId)}`
}

/**
 * Normalize a subject name: strip `@`, collapse whitespace, and clamp to
 * {@link IMAGE2_SUBJECT_NAME_MAX}. A name that empties out is the caller's to
 * replace with a fallback.
 * @param raw - the typed or derived name.
 * @returns the normalized name, possibly empty.
 */
export function normalizeImage2SubjectName(raw: string): string {
  return raw.replace(/@/g, '').replace(/\s+/g, ' ').trim().slice(0, IMAGE2_SUBJECT_NAME_MAX)
}

/** Draft-image releases the registry does not own itself. */
export interface Image2SubjectRegistryDeps {
  /** Release one registry-minted draft image (and its preview URL). */
  releaseDraftImage: (id: DraftAttachmentId) => void
  /** Numbered fallback name for an unnamed subject, e.g. `主体3`. */
  fallbackName: (ordinal: number) => string
  /**
   * Mint one globally unique subject id. Chip serialization is session-less
   * (the codec sees only the reference id), so ids must not collide across
   * the Sessions that are alive at the same time.
   */
  mintId: () => string
}

/** Live, Session-scoped subject library. */
export class Image2SubjectRegistry {
  /**
   * Whether the creation panel is showing. It lives here rather than in the
   * mode store because the `@` menu opens it from outside React, and a second
   * store instance would fork the persisted mode settings.
   */
  readonly panel: { subscribe: (fn: () => void) => () => void; getSnapshot: () => boolean } = {
    subscribe: fn => this.subscribe(fn),
    getSnapshot: () => this.panelOpen,
  }

  private items: readonly Image2Subject[] = []
  private readonly listeners = new Set<() => void>()
  private block: Image2SubjectBlock = 'inactive'
  private panelOpen = false
  private seq = 0
  private disposed = false

  /** @param deps - draft-image release verb and the numbered-name fallback. */
  constructor(private readonly deps: Image2SubjectRegistryDeps) {}

  /**
   * Every subject in creation order.
   * @returns the current library.
   */
  getSnapshot(): readonly Image2Subject[] {
    return this.items
  }

  /**
   * Subscribe to library and availability changes.
   * @param listener - change callback.
   * @returns unsubscribe.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Publish why subjects may not be used right now. The Image2 chip owns this
   * fact: `undefined` while Image2 holds the composer focus on a
   * non-structured template, `structured` on a dual-slot template, `inactive`
   * otherwise.
   * @param block - the refusal reason, or undefined when subjects are live.
   */
  setBlock(block: Image2SubjectBlock): void {
    if (this.block === block) return
    this.block = block
    this.notify()
  }

  /**
   * Open or close the subject creation panel.
   * @param open - next visibility.
   */
  setPanelOpen(open: boolean): void {
    if (this.panelOpen === open) return
    this.panelOpen = open
    this.notify()
  }

  /**
   * Why a subject-carrying submit must be refused.
   * @returns the reason, or undefined when subjects may be sent.
   */
  blockedBecause(): Image2SubjectBlock {
    return this.block
  }

  /**
   * Whether `@subject` candidates may be offered right now.
   * @returns true while Image2 owns the composer on a free-form template.
   */
  isActive(): boolean {
    return this.block === undefined
  }

  /**
   * Create one subject, or return the existing subject of the same source
   * image. A repeat creation never mints a second entry, so releasing an
   * upload the registry declined to adopt stays the caller's business.
   * @param draft - name, preview, backing image, and source identity.
   * @returns the new or already-existing subject.
   */
  create(draft: Image2SubjectDraft): Image2Subject {
    const existing = this.items.find(item => item.originKey === draft.originKey)
    if (existing !== undefined) return existing
    this.seq += 1
    const typed = normalizeImage2SubjectName(draft.name)
    const fallback = normalizeImage2SubjectName(draft.fallbackName ?? '')
    let name: string
    if (typed !== '') name = typed
    else if (fallback !== '') name = fallback
    else name = this.deps.fallbackName(this.seq)
    const subject: Image2Subject = {
      id: this.deps.mintId(),
      name,
      thumbnailUrl: draft.thumbnailUrl,
      image: draft.image,
      originKey: draft.originKey,
      owned: draft.owned,
    }
    this.items = [...this.items, subject]
    this.notify()
    return subject
  }

  /**
   * Resolve one subject by its reference id.
   * @param id - the chip's reference id.
   * @returns the subject, or undefined once it was removed.
   */
  get(id: string): Image2Subject | undefined {
    return this.items.find(item => item.id === id)
  }

  /**
   * Drop every subject derived from one source image. The caller removes the
   * matching chips; a registry-owned draft image is released here.
   * @param originKey - the source identity.
   * @returns the removed subjects.
   */
  removeByOrigin(originKey: string): readonly Image2Subject[] {
    const removed = this.items.filter(item => item.originKey === originKey)
    if (removed.length === 0) return removed
    this.items = this.items.filter(item => item.originKey !== originKey)
    for (const subject of removed) this.release(subject)
    this.notify()
    return removed
  }

  /**
   * Release every subject and its owned draft images. Called by the Session
   * scope disposer: uploads and their previews die with the Session.
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const subject of this.items) this.release(subject)
    this.items = []
    this.listeners.clear()
  }

  private release(subject: Image2Subject): void {
    if (!subject.owned || subject.image.kind !== 'draft') return
    this.deps.releaseDraftImage(subject.image.draftId)
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

/**
 * Reference images the rail carries that no subject stands for yet: the
 * virtual candidates the `@` menu offers beside the real library.
 * @param attachments - the composer's draft images, in rail order.
 * @param subjects - the existing library.
 * @returns the draft images with no subject of their own.
 */
export function image2UnclaimedAttachments(
  attachments: readonly ComposerAttachment[],
  subjects: readonly Image2Subject[],
): readonly ComposerAttachment[] {
  const claimed = new Set(subjects.map(subject => subject.originKey))
  return attachments.filter(attachment => !claimed.has(image2DraftOrigin(attachment.id)))
}
