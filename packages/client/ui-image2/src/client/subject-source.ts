/**
 * The `@subject` input-trigger source. It offers the Session's subject
 * library, the reference images that could still become subjects, and the
 * row that opens the creation panel — but only while the Image2 chip says
 * subjects are live, so `@` in an ordinary conversation is untouched.
 *
 * Serialization is the refusal point. A chip left in the draft after Image2
 * lost the composer (or under a structured template) cannot be sent: its
 * picture would silently disappear and the model would receive a bare
 * `@name`. The codec rejects instead, which fails the attempt and restores
 * the draft with the chip intact.
 */
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerImageAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {
  ClientSessionContext, InputTriggerCandidate, InputTriggerSource, PickOutcome,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { IMAGE2_SUBJECT_SOURCE } from './constants.ts'
import type { Image2Key } from './locales.ts'
import { image2AttachmentOrigin, image2DraftOrigin } from './subjects.ts'
import type { Image2Subject, Image2SubjectRegistry } from './subjects.ts'

/** Cross-session subject supplied by an optional external media library. */
export interface Image2LibrarySubject {
  readonly id: string
  readonly name: string
  readonly thumbnailUrl: string
  readonly ref: ImageAttachmentRef
  readonly frequent?: boolean
}

/** Opaque pick payload of one subject candidate. */
type SubjectCandidateValue =
  | { readonly kind: 'subject'; readonly id: string }
  | { readonly kind: 'library-subject'; readonly id: string }
  | { readonly kind: 'attachment'; readonly draftId: string }
  | { readonly kind: 'create' }

/** Everything the source needs from the composer plugin around it. */
export interface Image2SubjectSourceDeps {
  /** The live registry of one Session, or undefined before its scope exists. */
  registryOf: (sessionId: SessionId) => Image2SubjectRegistry | undefined
  /** The Session composer's draft images in rail order. */
  attachmentsOf: (sessionId: SessionId) => readonly ComposerImageAttachment[]
  /** Optional cross-session subjects from the unified media library. */
  librarySubjects?: () => readonly Image2LibrarySubject[]
  /** Find one subject by reference id across every live Session registry. */
  resolve: (ref: string) => Image2Subject | undefined
  /** Why a subject-carrying submit must be refused right now, if it must. */
  blockOf: (ref: string) => 'inactive' | 'structured' | 'missing' | undefined
  /**
   * Mark one subject as being compiled by a send. Called from `serialize`,
   * which the send runs before it clears the composer rail, so the chip's
   * rail-clear teardown skips a subject the send still needs.
   */
  beginSend: (ref: string) => void
  /** Open the subject creation panel for one Session. */
  openCreatePanel: (sessionId: SessionId) => void
  /** The `image2` dictionary. */
  t: (key: Image2Key, params?: Record<string, unknown>) => string
}

/** True when the candidate name matches the live query, case-insensitively. */
function matches(name: string, query: string): boolean {
  return query === '' || name.toLowerCase().includes(query.toLowerCase())
}

/**
 * Build the `@subject` trigger source.
 * @param deps - registry resolution, rail access, the panel verb, and the copy.
 * @returns the source, ready for `inputTriggers.registerSource`.
 */
export function createImage2SubjectSource(deps: Image2SubjectSourceDeps): InputTriggerSource {
  const value = (payload: SubjectCandidateValue): string => JSON.stringify(payload)

  const insertOf = (subject: Image2Subject): PickOutcome => ({
    insert: {
      source: IMAGE2_SUBJECT_SOURCE,
      ref: subject.id,
      label: subject.name,
      thumbnailUrl: subject.thumbnailUrl,
      clipboardText: `@${subject.name}`,
    },
  })

  return {
    trigger: '@',
    name: IMAGE2_SUBJECT_SOURCE,
    // Rows carry their own section headings (library / references), so the
    // source-title row would only repeat them.
    showGroupTitle: false,
    order: -10,
    candidates(session: ClientSessionContext, { query }): Promise<readonly InputTriggerCandidate[]> {
      const registry = deps.registryOf(session.sessionId)
      if (registry === undefined || !registry.isActive()) return Promise.resolve([])
      const subjects = registry.getSnapshot()
      const claimed = new Set(subjects.map(subject => subject.originKey))
      const rows: InputTriggerCandidate[] = []
      for (const subject of subjects) {
        if (!matches(subject.name, query)) continue
        rows.push({
          name: subject.name,
          thumbnailUrl: subject.thumbnailUrl,
          section: deps.t('subject.section.library'),
          value: value({ kind: 'subject', id: subject.id }),
        })
      }
      const frequentRows: InputTriggerCandidate[] = []
      const recentRows: InputTriggerCandidate[] = []
      const hasQuery = query.trim().length > 0
      for (const item of deps.librarySubjects?.() ?? []) {
        const origin = image2AttachmentOrigin(item.ref)
        if (claimed.has(origin)) continue
        claimed.add(origin)
        if (!matches(item.name, query)) continue
        if (item.frequent === true) {
          frequentRows.push({
            name: item.name,
            thumbnailUrl: item.thumbnailUrl,
            section: deps.t('subject.section.frequent'),
            value: value({ kind: 'library-subject', id: item.id }),
          })
        } else if (hasQuery || recentRows.length < 6) {
          recentRows.push({
            name: item.name,
            thumbnailUrl: item.thumbnailUrl,
            section: deps.t('subject.section.recent'),
            value: value({ kind: 'library-subject', id: item.id }),
          })
        }
      }
      rows.push(...frequentRows, ...recentRows)
      for (const attachment of deps.attachmentsOf(session.sessionId)) {
        if (claimed.has(image2DraftOrigin(attachment.id))) continue
        if (!matches(attachment.file.name, query)) continue
        rows.push({
          name: attachment.file.name,
          thumbnailUrl: attachment.previewUrl,
          section: deps.t('subject.section.references'),
          value: value({ kind: 'attachment', draftId: String(attachment.id) }),
        })
      }
      rows.push({
        name: deps.t('subject.create'),
        description: deps.t('subject.create.description'),
        section: deps.t('subject.section.library'),
        value: value({ kind: 'create' }),
      })
      return Promise.resolve(rows)
    },
    onPick({ candidate, session }): PickOutcome {
      const registry = deps.registryOf(session.sessionId)
      if (registry === undefined || candidate.value === undefined) return undefined
      const payload = JSON.parse(candidate.value) as SubjectCandidateValue
      if (payload.kind === 'create') {
        deps.openCreatePanel(session.sessionId)
        return 'handled'
      }
      if (payload.kind === 'subject') {
        const subject = registry.get(payload.id)
        return subject === undefined ? undefined : insertOf(subject)
      }
      if (payload.kind === 'library-subject') {
        const item = (deps.librarySubjects?.() ?? []).find(entry => entry.id === payload.id)
        if (item === undefined) return undefined
        return insertOf(registry.create({
          name: item.name,
          fallbackName: item.name,
          thumbnailUrl: item.thumbnailUrl,
          image: { kind: 'attachment', ref: item.ref },
          originKey: image2AttachmentOrigin(item.ref),
          owned: false,
        }))
      }
      const attachment = deps.attachmentsOf(session.sessionId)
        .find(item => String(item.id) === payload.draftId)
      if (attachment === undefined) return undefined
      // A rail image adopted as a subject stays owned by the rail: removing it
      // from the rail is what deletes the subject, so `owned` is false here.
      return insertOf(registry.create({
        name: '',
        fallbackName: attachment.file.name,
        thumbnailUrl: attachment.previewUrl,
        image: { kind: 'draft', draftId: attachment.id },
        originKey: image2DraftOrigin(attachment.id),
        owned: false,
      }))
    },
    codec: {
      clipboardText: (ref) => {
        const subject = deps.resolve(ref)
        return subject === undefined ? '@' : `@${subject.name}`
      },
      serialize: (ref) => {
        const block = deps.blockOf(ref)
        if (block === 'missing') return Promise.reject(/* plain-error: createImage2SubjectSource constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(deps.t('submit.error.subjectMissing')))
        if (block === 'structured') return Promise.reject(/* plain-error: createImage2SubjectSource constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(deps.t('submit.error.subjectStructured')))
        if (block === 'inactive') return Promise.reject(/* plain-error: createImage2SubjectSource constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(deps.t('submit.error.subjectInactive')))
        // The send is committed to this subject now; hold it against the
        // rail-clear teardown that fires before the interceptor compiles it.
        deps.beginSend(ref)
        // Image2's own submit interceptor recompiles this occurrence into
        // `参考图N（name）` from the request's reference spans; the value here
        // is only what a reader of the untouched draft would see.
        const subject = deps.resolve(ref)
        /* v8 ignore next -- blockOf already answered `missing` for an absent subject */
        return Promise.resolve(subject === undefined ? '@' : `@${subject.name}`)
      },
    },
  }
}
