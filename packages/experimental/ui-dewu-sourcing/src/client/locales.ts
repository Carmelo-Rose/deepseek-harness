/** `dewuSourcing` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'chip.label': '得物筛款',
  'chip.open.aria': '打开得物筛款',
  'chip.close.aria': '退出得物筛款',
  'placeholder': '粘贴 1688 目录页或商品链接，每行一条',
  'summary.empty': '粘贴链接',
  'summary.counts': '{catalogs} 个目录 · {products} 个商品',
  'summary.aria': '查看已识别的 1688 来源',
  'summary.catalog': '目录：{url}',
  'summary.product': '商品 {offerId}',
  'summary.invalid': '不支持：{url}',
  'summary.duplicates': '已忽略 {count} 个重复链接',
  'limit.aria': '设置每个目录的筛选数量',
  'limit.default': '目录默认',
  'limit.value': '每目录 {count} 款',
  'limit.menu.default': '使用服务端默认值',
  'prompt.default': '请进行得物筛款。每个目录使用服务端默认数量，商品详情链接全部筛选：',
  'prompt.limit': '请进行得物筛款。每个目录最多筛选 {count} 款，商品详情链接全部筛选：',
  'submit.noSources': '请先粘贴至少一个 1688 目录页或商品详情链接。',
  'submit.invalidUrls': '草稿里包含不支持的链接，请删除后再发送。',
  'submit.attachments': '得物筛款只接受 1688 链接，请移除附件。',
  'submit.tooMany': '本批次预计超过 200 个商品，请减少链接或每目录数量。',
} satisfies Record<string, string>

/** The dewuSourcing namespace key union. */
export type DewuSourcingKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Dewu sourcing composer copy. */
    dewuSourcing: DewuSourcingKey
  }
}

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'chip.label': 'Dewu sourcing',
  'chip.open.aria': 'Open Dewu sourcing',
  'chip.close.aria': 'Exit Dewu sourcing',
  'placeholder': 'Paste 1688 catalog or product URLs, one per line',
  'summary.empty': 'Paste links',
  'summary.counts': '{catalogs} catalogs · {products} products',
  'summary.aria': 'Review recognized 1688 sources',
  'summary.catalog': 'Catalog: {url}',
  'summary.product': 'Product {offerId}',
  'summary.invalid': 'Unsupported: {url}',
  'summary.duplicates': 'Ignored {count} duplicate links',
  'limit.aria': 'Set the product limit for each catalog',
  'limit.default': 'Catalog default',
  'limit.value': '{count} per catalog',
  'limit.menu.default': 'Use the server default',
  'prompt.default': 'Run Dewu sourcing. Use the server default for each catalog and screen every direct product URL:',
  'prompt.limit': 'Run Dewu sourcing. Screen up to {count} products from each catalog and every direct product URL:',
  'submit.noSources': 'Paste at least one 1688 catalog or product detail URL first.',
  'submit.invalidUrls': 'Remove unsupported URLs from the draft before sending.',
  'submit.attachments': 'Dewu sourcing accepts 1688 links only. Remove the attachments.',
  'submit.tooMany': 'This batch may exceed 200 products. Reduce the links or per-catalog limit.',
} satisfies Record<DewuSourcingKey, string>
