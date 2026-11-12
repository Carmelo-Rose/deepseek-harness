/** One user-visible sentence in a release note. */
export interface ReleaseNoteItem {
  /** Simplified Chinese sentence. */
  readonly zh: string
  /** English sentence. Display uses Chinese when this is absent. */
  readonly en?: string
}

/** Change group shown under one heading. */
export type ReleaseNoteGroup = 'features' | 'improvements' | 'fixes'

/** One dated release entry shipped with the client. */
export interface ReleaseNote {
  /** Release date written in the notes file, `YYYY-MM-DD`. */
  readonly id: string
  /** Whether this entry may be shown. */
  readonly confirmed: boolean
  /**
   * Optional one-line title for this date.
   * The changelog shows the date alone when this is absent.
   */
  readonly headline?: ReleaseNoteItem
  /** New capabilities. */
  readonly features: readonly ReleaseNoteItem[]
  /** Changes to existing behavior. */
  readonly improvements: readonly ReleaseNoteItem[]
  /** Corrected behavior. */
  readonly fixes: readonly ReleaseNoteItem[]
}

/** Where the seen version id is stored for this page. */
export type ReleaseNoteScope =
  | { readonly kind: 'browser' }
  | { readonly kind: 'account'; readonly name: string }
