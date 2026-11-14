/**
 * Whether video reverse can start on the conversation's selected model.
 * The browser catalog has no video input type. A disclosed list that omits
 * image is the text-only case the chip grays out. A missing row or missing
 * list stays available.
 */

/** The directory fields this check reads. */
export interface VideoModelSnapshot {
  readonly current: { readonly provider: string; readonly model: string } | null
  readonly groups: readonly {
    readonly id: string
    readonly models: readonly {
      readonly id: string
      readonly inputModalities?: readonly string[]
    }[]
  }[]
}

/**
 * @param state - the session model directory snapshot.
 * @returns false when the selected model has disclosed text-only input.
 */
export function videoReverseAvailable(state: VideoModelSnapshot): boolean {
  const current = state.current
  if (current === null) return true
  const group = state.groups.find(item => item.id === current.provider)
  const model = group?.models.find(item => item.id === current.model)
  const modalities = model?.inputModalities
  if (modalities === undefined) return true
  return modalities.includes('image')
}
