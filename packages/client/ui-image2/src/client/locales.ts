/** `image2` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'row.title': '生成图片',
  'row.summary': '已生成 {succeeded}/{variants} 张 · {ratio}',
  'row.running': '生成中',
  'row.failed': '全部失败',
  'row.partial': '部分失败',
  'gallery.open': '查看原图',
  'gallery.openNamed': '查看原图：{name}',
  'gallery.loading': '加载中',
  'gallery.loadFailed': '加载失败，点击重试',
  'gallery.image': '生成图片',
  'gallery.download': '下载',
  'gallery.downloadNamed': '下载：{name}',
  'failure.title': '失败槽位',
  'failure.slot': '第 {index} 张',
  'lightbox.dialog': '原图预览',
  'lightbox.close': '关闭原图预览',
} satisfies Record<string, string>

/** The image2 namespace key union. */
export type Image2Key = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The Image2 surface copy. */
    image2: Image2Key
  }
}

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'row.title': 'Generate image',
  'row.summary': '{succeeded}/{variants} generated · {ratio}',
  'row.running': 'Generating',
  'row.failed': 'All failed',
  'row.partial': 'Partially failed',
  'gallery.open': 'Open original',
  'gallery.openNamed': 'Open original: {name}',
  'gallery.loading': 'Loading',
  'gallery.loadFailed': 'Load failed — click to retry',
  'gallery.image': 'Generated image',
  'gallery.download': 'Download',
  'gallery.downloadNamed': 'Download: {name}',
  'failure.title': 'Failed slots',
  'failure.slot': 'Slot {index}',
  'lightbox.dialog': 'Original preview',
  'lightbox.close': 'Close original preview',
} satisfies Record<typeof zh extends Record<infer K, string> ? K : never, string>
