/** Simplified Chinese dictionary (key-set source of truth). */
export const zh = {
  'title': '生成视频',
  'running': '生成中',
  'waiting': '视频通常需要 4–12 分钟生成。你可以继续聊天，完成后会显示在这里。',
  'ready': '已生成',
  'stopped': '已停止',
  'error': '生成失败',
  'stoppedHint': '本次生成已停止。你可以调整描述后重新发送。',
  'errorHint': '未能完成本次生成，请检查描述或稍后重试。',
  'inspect': '检查',
  'details': '查看完整提示词',
  'download': '下载 MP4',
  'playbackError': '视频暂时无法播放，你仍可尝试下载文件。',
  'meta': '{duration} 秒 · {resolution} · {orientation}',
  'landscape': '横屏',
  'portrait': '竖屏',
} satisfies Record<string, string>

/** Locale key union owned by this package. */
export type GenerateVideoKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Generate-video result card copy. */
    generateVideo: GenerateVideoKey
  }
}

/** English dictionary, checked against the Chinese key set. */
export const en: Record<GenerateVideoKey, string> = {
  'title': 'Generate video',
  'running': 'Generating',
  'waiting': 'Video generation usually takes 4–12 minutes. You can keep chatting; the result will appear here.',
  'ready': 'Generated',
  'stopped': 'Stopped',
  'error': 'Generation failed',
  'stoppedHint': 'Generation stopped. Adjust your prompt and send it again when ready.',
  'errorHint': 'Generation could not finish. Check the description or try again later.',
  'inspect': 'Inspect',
  'details': 'View full prompt',
  'download': 'Download MP4',
  'playbackError': 'The video cannot be played right now. You can still try downloading the file.',
  'meta': '{duration}s · {resolution} · {orientation}',
  'landscape': 'Landscape',
  'portrait': 'Portrait',
}
