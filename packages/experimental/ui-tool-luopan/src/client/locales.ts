/** `luopan` namespace dictionaries for the events and board list cards. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'luopan'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'row.events': '罗盘异动',
  'row.board': '罗盘榜单',
  'row.running': '正在读取罗盘榜单',
  'row.failed': '罗盘读取失败',
  'row.stopped': '罗盘读取已中止',
  'row.inspect': '查看',
  'row.empty': '这一轮没有可展示的行',
  'col.current': '本轮',
  'col.previous': '上轮',
  'col.delta': '升幅',
  'rank.none': '—',
  'delta.up': '↑{delta}',
  'delta.down': '↓{delta}',
  'delta.new': '新进',
  'delta.unchanged': '—',
  'image.alt': '{title} 主图',
  'image.missing': '无图',
  'image.open': '放大查看主图',
  'image.openNamed': '放大查看 {title} 主图',
  'lightbox.dialog': '商品主图预览',
  'lightbox.close': '关闭主图预览',
  'lightbox.prev': '上一张商品主图',
  'lightbox.next': '下一张商品主图',
} satisfies Record<string, string>

/** The luopan namespace key union. */
export type LuopanKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The luopan events and board list-card copy. */
    luopan: LuopanKey
  }
}

/** English dictionary, checked complete against the Chinese key set. */
export const en = {
  'row.events': 'Compass moves',
  'row.board': 'Compass board',
  'row.running': 'Reading Compass board',
  'row.failed': 'Compass read failed',
  'row.stopped': 'Compass read stopped',
  'row.inspect': 'Inspect',
  'row.empty': 'This round has no rows to show',
  'col.current': 'Now',
  'col.previous': 'Prev',
  'col.delta': 'Delta',
  'rank.none': '—',
  'delta.up': '↑{delta}',
  'delta.down': '↓{delta}',
  'delta.new': 'New',
  'delta.unchanged': '—',
  'image.alt': '{title} image',
  'image.missing': 'No image',
  'image.open': 'Enlarge product image',
  'image.openNamed': 'Enlarge {title} image',
  'lightbox.dialog': 'Product image preview',
  'lightbox.close': 'Close product image preview',
  'lightbox.prev': 'Previous product image',
  'lightbox.next': 'Next product image',
} satisfies Record<LuopanKey, string>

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
