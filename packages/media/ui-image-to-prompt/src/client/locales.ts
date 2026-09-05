/** `imageToPrompt` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'chip.label': '图片反推',
  'chip.draft': '反推这张图片，生成可复用的 AI 生图提示词。',
  'chip.open.aria': '打开图片反推',
  'chip.close.aria': '退出图片反推',
  'chip.switch.aria': '切换到其他工具',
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
} satisfies Record<ImageToPromptKey, string>
