/** `dewuSourcing` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'chip.label': '1688 筛款',
  'chip.beta': '实验',
  'chip.open.aria': '打开 1688 筛款',
  'chip.close.aria': '退出 1688 筛款',
  'placeholder': '粘贴 1688 店铺、目录或商品链接，每行一条',
  'summary.empty': '粘贴 1688 链接',
  'summary.catalogs': '已识别 {count} 个店铺',
  'summary.products': '已识别 {count} 个商品',
  'summary.mixed': '已识别 {catalogs} 个店铺 · {products} 个商品',
  'summary.aria': '查看已识别的 1688 链接',
  'summary.catalog': '店铺或目录：{url}',
  'summary.product': '商品详情：{offerId}',
  'summary.invalid': '不支持：{url}',
  'summary.duplicates': '已忽略 {count} 个重复链接',
  'prompt.catalogs': '筛选这些 1688 店铺：先读取可选品类。',
  'prompt.products': '筛选这些 1688 商品：',
  'prompt.mixed': '筛选这些 1688 店铺和商品：店铺先读取可选品类。',
  'submit.noSources': '请先粘贴至少一个 1688 店铺、目录或商品详情链接。',
  'submit.invalidUrls': '草稿里包含不支持的链接，请删除后再发送。',
  'submit.attachments': '1688 筛款只接受 1688 链接，请移除附件。',
  'card.title': '1688 店铺筛款',
  'card.reading': '正在读取店铺品类',
  'card.failed': '读取店铺品类失败',
  'card.ready': '已读取 {count} 个可选品类',
  'card.chooseCategory': '选择要筛选的品类',
  'card.categoryCount': '{count} 款',
  'card.empty': '未读取到可选品类',
  'card.selected': '已选：{category}',
  'card.chooseLimit': '选择筛选数量',
  'card.limitValue': '{count} 款',
  'card.start': '开始筛款',
  'card.startDraft': '开始 1688 店铺筛款。\n店铺链接：{url}\n筛选品类：{category}\n筛选数量：{count} 款\n请同时筛选上一条消息中的所有 1688 商品详情链接。',
  'result.reading': '正在读取筛款结果',
  'result.runningOther': '运行中…',
  'result.fallback.empty': '没有可显示的筛款结果',
  'result.elapsed': '耗时',
  'result.summary.ok': '✅ 无同款',
  'result.summary.dup': '⚠️ 有同款',
  'result.summary.error': '❌ 异常',
  'result.section.ok': '无同款',
  'result.section.dup': '有同款',
  'result.section.error': '筛选异常',
  'result.badge.dup': '有同款',
  'result.badge.error': '异常',
  'result.open': '打开',
  'result.thumb.missing': '无图',
  'result.thumb.open': '查看大图',
  'result.thumb.openNamed': '查看大图：{title}',
  'result.lightbox.dialog': '商品主图预览',
  'result.lightbox.close': '关闭',
} satisfies Record<string, string>

/** The dewuSourcing namespace key union. */
export type DewuSourcingKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Dewu sourcing composer copy. */
    dewuSourcing: DewuSourcingKey
  }
}

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'chip.label': '1688 sourcing',
  'chip.beta': 'Beta',
  'chip.open.aria': 'Open 1688 sourcing',
  'chip.close.aria': 'Exit 1688 sourcing',
  'placeholder': 'Paste 1688 shop, catalog, or product URLs, one per line',
  'summary.empty': 'Paste 1688 links',
  'summary.catalogs': 'Recognized {count} shop links',
  'summary.products': 'Recognized {count} products',
  'summary.mixed': 'Recognized {catalogs} shop links · {products} products',
  'summary.aria': 'Review recognized 1688 links',
  'summary.catalog': 'Shop or catalog: {url}',
  'summary.product': 'Product detail: {offerId}',
  'summary.invalid': 'Unsupported: {url}',
  'summary.duplicates': 'Ignored {count} duplicate links',
  'prompt.catalogs': 'Screen these 1688 shops. Read the available categories first.',
  'prompt.products': 'Screen these 1688 products:',
  'prompt.mixed': 'Screen these 1688 shops and products. Read the available shop categories first.',
  'submit.noSources': 'Paste at least one 1688 shop, catalog, or product detail URL first.',
  'submit.invalidUrls': 'Remove unsupported URLs from the draft before sending.',
  'submit.attachments': '1688 sourcing accepts 1688 links only. Remove the attachments.',
  'card.title': '1688 shop sourcing',
  'card.reading': 'Reading shop categories',
  'card.failed': 'Could not read shop categories',
  'card.ready': '{count} categories ready to choose',
  'card.chooseCategory': 'Choose a category to screen',
  'card.categoryCount': '{count} items',
  'card.empty': 'No selectable categories were found',
  'card.selected': 'Selected: {category}',
  'card.chooseLimit': 'Choose how many products to screen',
  'card.limitValue': '{count} products',
  'card.start': 'Start sourcing',
  'card.startDraft': 'Start 1688 shop sourcing.\nShop URL: {url}\nCategory: {category}\nScreen: {count} products\nAlso screen every 1688 product detail URL in the previous message.',
  'result.reading': 'Reading sourcing results',
  'result.runningOther': 'Running…',
  'result.fallback.empty': 'No sourcing result to display',
  'result.elapsed': 'Elapsed',
  'result.summary.ok': '✅ No match',
  'result.summary.dup': '⚠️ Matched',
  'result.summary.error': '❌ Error',
  'result.section.ok': 'No match',
  'result.section.dup': 'Matched',
  'result.section.error': 'Filter errors',
  'result.badge.dup': 'Matched',
  'result.badge.error': 'Error',
  'result.open': 'Open',
  'result.thumb.missing': 'No image',
  'result.thumb.open': 'View image',
  'result.thumb.openNamed': 'View image: {title}',
  'result.lightbox.dialog': 'Product image preview',
  'result.lightbox.close': 'Close',
} satisfies Record<DewuSourcingKey, string>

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
