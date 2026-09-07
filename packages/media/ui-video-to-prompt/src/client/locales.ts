/** `videoToPrompt` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'chip.label': '视频反推',
  'chip.draft': '反推这个视频，生成逐镜头拉片和可复用的 AI 视频生成提示词。也可以直接粘贴公开视频直链。',
  'chip.open.aria': '打开视频反推',
  'chip.close.aria': '退出视频反推',
  'chip.switch.aria': '切换到其他工具',
} satisfies Record<string, string>

/** The video-to-prompt namespace key union. */
export type VideoToPromptKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The video-to-prompt composer copy. */
    videoToPrompt: VideoToPromptKey
  }
}

/** English dictionary, checked complete against the Chinese key set. */
export const en = {
  'chip.label': 'Reverse video',
  'chip.draft': 'Reverse-engineer this video into a shot breakdown and a reusable AI video prompt. A public direct video link works too.',
  'chip.open.aria': 'Open reverse video',
  'chip.close.aria': 'Exit reverse video',
  'chip.switch.aria': 'Switch to another tool',
} satisfies Record<VideoToPromptKey, string>
