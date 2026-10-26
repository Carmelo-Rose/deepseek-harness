/**
 * Boot-marker copy. zh owns the key set; en must match it. The inline
 * document and {@link bootLabels} both read these dictionaries.
 * @module @deepseek-ai/dsh-client-web/src/locales/boot
 */

/** Chinese boot status copy. */
export const zh = {
  'boot.wordmark': 'Baoluo',
  'boot.preparing': '正在准备',
  'boot.loading': '正在加载',
  'boot.failed': '失败',
} as const

/** English boot status copy. */
export const en = {
  'boot.wordmark': 'Baoluo',
  'boot.preparing': 'Preparing',
  'boot.loading': 'Loading',
  'boot.failed': 'Failed',
} as const satisfies Record<keyof typeof zh, string>

/** Resolved boot-marker strings for one language. */
export interface BootLabels {
  /** Centered product name. */
  readonly wordmark: string
  /** Status while the host is not ready yet. */
  readonly preparing: string
  /** Status while the page and plugins load. */
  readonly loading: string
  /** Status after boot fails. */
  readonly failed: string
}

/**
 * Pick boot copy from a language tag.
 * @param language - BCP 47 tag; tags that start with `zh` use Chinese.
 * @returns The dictionary entries for that language.
 */
export function bootLabels(language: string): BootLabels {
  const copy = language.toLowerCase().startsWith('zh') ? zh : en
  return {
    wordmark: copy['boot.wordmark'],
    preparing: copy['boot.preparing'],
    loading: copy['boot.loading'],
    failed: copy['boot.failed'],
  }
}

/** English fallback for Japanese until a translation lands. */
export const ja = { ...en }

/** English fallback for Spanish until a translation lands. */
export const es = { ...en }

/** English fallback for French until a translation lands. */
export const fr = { ...en }

/** English fallback for German until a translation lands. */
export const de = { ...en }

/** English fallback for Russian until a translation lands. */
export const ru = { ...en }

/** English fallback for Portuguese until a translation lands. */
export const pt = { ...en }
