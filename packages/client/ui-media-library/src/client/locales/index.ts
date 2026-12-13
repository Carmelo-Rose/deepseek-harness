import { en } from './en.ts'
import { zh, type MediaLibraryMessageKey } from './zh.ts'

export type { MediaLibraryMessageKey }

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Media library panel and picker copy. */
    'media-library': MediaLibraryMessageKey
  }
}

/** Locale dictionaries for all 8 supported client languages. */
export const mediaLibraryLocales = {
  zh,
  en,
  ja: en,
  es: en,
  fr: en,
  de: en,
  ru: en,
  pt: en,
} as const
