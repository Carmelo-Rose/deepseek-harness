/** `productPipeline` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'chip.label': '商品套图',
  'chip.open.aria': '打开商品套图货号选择',
  'chip.close.aria': '关闭商品套图货号选择',
  'dock.panel.aria': '商品套图货号选择',
  'dock.title': '选择待生成货号',
  'dock.badge': '商品套图',
  'dock.search.placeholder': '输入货号筛选…',
  'dock.search.aria': '筛选货号',
  'dock.loading': '正在加载货号列表…',
  'dock.empty': '未找到包含「原图」的货号文件夹。',
  'dock.noMatch': '没有匹配「{query}」的货号。',
  'dock.list.aria': '待生成货号列表',
  'dock.select.aria': '选择货号 {path}',
  'dock.status.output': '已有输出',
  'dock.status.pending': '待生成',
  'dock.refresh': '刷新列表',
  'dock.close': '关闭',
} satisfies Record<string, string>

/** The productPipeline namespace key union. */
export type ProductPipelineKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The product-pipeline surface copy. */
    productPipeline: ProductPipelineKey
  }
}

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'chip.label': 'Product set',
  'chip.open.aria': 'Open product-set code picker',
  'chip.close.aria': 'Close product-set code picker',
  'dock.panel.aria': 'Product-set code picker',
  'dock.title': 'Select product codes to generate',
  'dock.badge': 'Product set',
  'dock.search.placeholder': 'Filter product codes…',
  'dock.search.aria': 'Filter product codes',
  'dock.loading': 'Loading product codes…',
  'dock.empty': 'No product-code folder containing "原图".',
  'dock.noMatch': 'No product code matching "{query}".',
  'dock.list.aria': 'Product-code list to generate',
  'dock.select.aria': 'Select product code {path}',
  'dock.status.output': 'Has output',
  'dock.status.pending': 'Pending',
  'dock.refresh': 'Refresh',
  'dock.close': 'Close',
} satisfies Record<ProductPipelineKey, string>
