/** `productPipeline` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'range.aria': '选择生成范围',
  'range.main-sku': '主图＋SKU',
  'range.images': '仅 images',
  'range.all': '整套',
  'range.unsupported': '{label}（该模板不提供）',
  'template.aria': '选择详情模板',
  'template.choose': '选模板',
  'template.group': '模板——{brand}{category}',
  'template.language': 'zh',
  'template.refresh': '刷新模板',
  'template.count': '{paid}张付费生成＋{information}张信息页',
  'template.loading': '正在加载模板…',
  'template.failed': '模板加载失败：{reason}',
  'template.empty': '暂无可用模板',
  'prompt.range': '生成范围：{label}（range={range}）',
  'prompt.template': '详情模板：{name}（workflowId={workflowId}）',
  'chip.label': '商品套图',
  'chip.open.aria': '打开商品套图',
  'chip.close.aria': '退出商品套图',
  'chip.switch.aria': '切换到其他工具',
  'picker.aria': '选择待生成货号',
  'picker.choose': '选货号',
  'picker.search.placeholder': '输入货号筛选…',
  'picker.search.aria': '筛选货号',
  'picker.loading': '正在加载货号列表…',
  'picker.failed': '加载货号列表失败：{reason}',
  'picker.empty': '未找到包含「原图」的货号文件夹。',
  'picker.noMatch': '没有匹配「{query}」的货号。',
  'picker.status.output': '已有输出',
  'picker.status.pending': '待生成',
  'picker.refresh': '刷新列表',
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
  'range.aria': 'Select deliverables',
  'range.main-sku': 'Main + SKU',
  'range.images': 'Images only',
  'range.all': 'Complete set',
  'range.unsupported': '{label} (not offered by this template)',
  'template.aria': 'Select detail template',
  'template.choose': 'Pick a template',
  'template.group': 'Template — {brand} {category}',
  'template.language': 'en',
  'template.refresh': 'Refresh templates',
  'template.count': '{paid} paid images + {information} information pages',
  'template.loading': 'Loading templates…',
  'template.failed': 'Could not load templates: {reason}',
  'template.empty': 'No templates available',
  'prompt.range': 'Deliverables: {label} (range={range})',
  'prompt.template': 'Detail template: {name} (workflowId={workflowId})',
  'chip.label': 'Product set',
  'chip.open.aria': 'Open product set',
  'chip.close.aria': 'Exit product set',
  'chip.switch.aria': 'Switch to another tool',
  'picker.aria': 'Select a product code to generate',
  'picker.choose': 'Pick a code',
  'picker.search.placeholder': 'Filter product codes…',
  'picker.search.aria': 'Filter product codes',
  'picker.loading': 'Loading product codes…',
  'picker.failed': 'Could not load product codes: {reason}',
  'picker.empty': 'No product-code folder containing "原图".',
  'picker.noMatch': 'No product code matching "{query}".',
  'picker.status.output': 'Has output',
  'picker.status.pending': 'Pending',
  'picker.refresh': 'Refresh',
} satisfies Record<ProductPipelineKey, string>
