/** Browser-local toggle for the standalone blank-home composer ambient effect. */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'

/** LocalStorage key for the user's homepage composer ambient-effect preference. */
export const HERO_EFFECT_STORAGE_KEY = 'dsh.conversation.heroComposerEffectEnabled'

/**
 * Create the persisted browser-local store tracking whether the user keeps the homepage composer effect visible.
 * @returns reactive boolean store defaulting to enabled.
 */
export function createHeroEffectPreference(): SnapshotStore<boolean> {
  return createSnapshotStore<boolean>(true, { persist: { name: HERO_EFFECT_STORAGE_KEY } })
}
