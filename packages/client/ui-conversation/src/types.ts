/** Conversation plugin configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'
import type { BusyEnterBehavior } from './submission-settings.ts'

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
}
