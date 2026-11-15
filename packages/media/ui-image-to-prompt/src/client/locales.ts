/** `imageToPrompt` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'chip.label': '图片反推',
  'chip.draft': '反推这张图片，生成可复用的 AI 生图提示词。',
  'chip.open.aria': '打开图片反推',
  'chip.close.aria': '退出图片反推',
  'chip.switch.aria': '切换到其他工具',
  'chip.compact': '图反推',
  'chip.upload': '上传图片',
  'chip.needImage': '先上传一张图片',
} satisfies Record<string, string>

/** The image-to-prompt namespace key union. */
export type ImageToPromptKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The image-to-prompt composer copy. */
    imageToPrompt: ImageToPromptKey
  }
}

/** English dictionary, checked complete against the Chinese key set. */
export const en = {
  'chip.label': 'Reverse prompt',
  'chip.draft': 'Reverse-engineer this image into a reusable AI image prompt.',
  'chip.open.aria': 'Open reverse prompt',
  'chip.close.aria': 'Exit reverse prompt',
  'chip.switch.aria': 'Switch to another tool',
  'chip.compact': 'From image',
  'chip.upload': 'Upload image',
  'chip.needImage': 'Upload an image first',
} satisfies Record<ImageToPromptKey, string>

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
