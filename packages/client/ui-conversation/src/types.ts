/** Conversation plugin configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'
import type { BusyEnterBehavior } from './submission-settings.ts'

/** Ambient visual effect mounted around the standalone blank-home composer card. */
export type HeroComposerEffect = 'none' | 'snow'

/** Live preferences; the browser receives every field through its synced Config. */
export interface ConversationConfig {
  /** Composer shortcut ids shown before More. */
  pinnedToolIds: Volatile<string[]>
  /** Durable image reads allowed in flight at once. */
  maxConcurrentImageReads: Volatile<number>
  /** Retained full-resolution image bytes before eviction. */
  originalImageBudgetBytes: Volatile<number>
  /** Enter key behavior while a turn is running. */
  busyEnter: Volatile<BusyEnterBehavior>
  /** Maximum generic-file uploads allowed to run concurrently in browser Workers. */
  maxConcurrentFileUploads: Volatile<number>
  /** Ambient effect displayed around the standalone blank-home composer card. */
  heroComposerEffect: Volatile<HeroComposerEffect>
  /** Hide the blank-home workspace switcher chip above the composer; sidebar remains the workspace entry. */
  hideHeroWorkspace: Volatile<boolean>
}
