/** `videoToPrompt` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'chip.label': '视频反推',
  'chip.draft.file': '反推这个视频，生成逐镜头拉片和可复用的 AI 视频生成提示词。',
  'chip.draft.link': '反推这个视频，生成逐镜头拉片和可复用的 AI 视频生成提示词。视频链接：{url}',
  'chip.open.aria': '打开视频反推',
  'chip.close.aria': '退出视频反推',
  'chip.switch.aria': '切换到其他工具',
  'source.label': '选择来源',
  'source.aria': '选择视频来源',
  'source.link': '粘贴分享链接',
  'source.file': '选择本地文件',
  'source.link.placeholder': '粘贴分享文案或视频直链',
  'source.link.aria': '视频分享链接',
  'source.link.confirm': '用这个链接',
  'source.chosen.link': '链接',
  'source.chosen.file': '文件',
  'view.label': '反推视角',
  'view.aria': '选择反推视角',
  'view.general': '通用',
  'view.commerce': '带货口播',
  'view.showcase': '纯展示',
  'view.narrative': '剧情叙事',
  'view.tutorial': '教程演示',
  'view.sentence.commerce': '这条视频以带货口播为主，请以带货口播视角反推。',
  'view.sentence.showcase': '这条视频以纯展示为主，请以纯展示视角反推。',
  'view.sentence.narrative': '这条视频以剧情叙事为主，请以剧情叙事视角反推。',
  'view.sentence.tutorial': '这条视频以教程演示为主，请以教程演示视角反推。',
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
  'chip.draft.file': 'Reverse-engineer this video into a shot breakdown and a reusable AI video prompt.',
  'chip.draft.link': 'Reverse-engineer this video into a shot breakdown and a reusable AI video prompt. Video link: {url}',
  'chip.open.aria': 'Open reverse video',
  'chip.close.aria': 'Exit reverse video',
  'chip.switch.aria': 'Switch to another tool',
  'source.label': 'Source',
  'source.aria': 'Choose the video source',
  'source.link': 'Paste a share link',
  'source.file': 'Choose a local file',
  'source.link.placeholder': 'Paste share text or a direct video link',
  'source.link.aria': 'Video share link',
  'source.link.confirm': 'Use this link',
  'source.chosen.link': 'Link',
  'source.chosen.file': 'File',
  'view.label': 'Viewpoint',
  'view.aria': 'Choose the reverse-engineering viewpoint',
  'view.general': 'General',
  'view.commerce': 'Commerce voiceover',
  'view.showcase': 'Product showcase',
  'view.narrative': 'Narrative',
  'view.tutorial': 'Tutorial',
  'view.sentence.commerce': 'This is mainly a commerce voiceover video; reverse-engineer it from that viewpoint.',
  'view.sentence.showcase': 'This is mainly a product showcase video; reverse-engineer it from that viewpoint.',
  'view.sentence.narrative': 'This is mainly a narrative video; reverse-engineer it from that viewpoint.',
  'view.sentence.tutorial': 'This is mainly a tutorial video; reverse-engineer it from that viewpoint.',
} satisfies Record<VideoToPromptKey, string>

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
