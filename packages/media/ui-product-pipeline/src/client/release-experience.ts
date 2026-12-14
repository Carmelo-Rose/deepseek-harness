/** A publisher supplied action for opening the product-set experience. */
export type ReleaseExperience =
  | { readonly kind: 'open' }
  | { readonly kind: 'template'; readonly templateId: string }
  | {
    readonly kind: 'example'
    readonly templateId: string
    readonly imageUrl: string
    readonly parameters: Readonly<Record<string, string>>
  }

/** Optional Web entry point used by release announcements. */
export interface ProductReleaseExperience {
  /**
   * Whether this entry is active and the installed template is known, when the catalog is cached.
   * @param action - publisher entry the announcement links to.
   * @returns whether the entry can be offered from the cached catalog.
   */
  available(action: ReleaseExperience): boolean
  /**
   * Resolve whether a publisher action names an installed detail template.
   * @param action - publisher entry the announcement links to.
   * @returns whether the template the action names is installed.
   */
  resolveAvailable(action: ReleaseExperience): Promise<boolean>
  /**
   * Open the picker or prepare a reviewable draft without submitting it.
   * @param action - publisher entry choosing the picker, a template, or a prefilled example.
   * @param signal - aborts the example-image fetch and the remaining preparation steps.
   */
  launch(action: ReleaseExperience, signal?: AbortSignal): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Optional product-set release entry contributed by `ui-product-pipeline`. */
    productReleaseExperience: ProductReleaseExperience
  }
}

/** Detail-inclusive panel selection prepared from a release action. */
export type ProductPipelineReleaseRequest =
  | { readonly kind: 'open' }
  | { readonly kind: 'template'; readonly templateId: string; readonly range: 'images' | 'all' }
  | {
    readonly kind: 'example'
    readonly templateId: string
    readonly range: 'images' | 'all'
    readonly parameters: Readonly<Record<string, string>>
  }
