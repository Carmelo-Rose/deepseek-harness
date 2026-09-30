/** `productPipeline` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  // The chip: an idle summary that opens the panel, and the focused summary
  // that reopens it. The visible text is the confirmed selection, never a
  // pending edit.
  'chip.label': '商品套图',
  'chip.open.aria': '打开商品套图设置',
  'chip.edit.aria': '编辑商品套图设置',
  'chip.close.aria': '退出商品套图',
  'chip.switch.aria': '切换到其他工具',
  'chip.summary.selection': '{code} · {range}',
  'chip.summary.unset': '未配置',
  'chip.summary.aria': '当前选择：{summary}',

  // The configuration panel: one surface for the product code, the deliverable
  // range, and the detail template, confirmed as a whole.
  'panel.aria': '商品套图设置',
  'panel.title': '商品套图',
  'panel.close': '关闭设置面板',
  'panel.cancel': '取消',
  'panel.fill': '填入输入框',
  'panel.section.code': '货号',
  'panel.section.range': '范围',
  'panel.section.template': '详情模板',
  'panel.missing.code': '请选择货号',
  'panel.missing.template': '请选择详情模板',
  'panel.missing.both': '请选择货号和详情模板',
  'panel.replace.title': '替换现有草稿',
  'panel.replace.body': '输入框已有内容，继续会替换现有草稿。',
  'panel.replace.accept': '替换草稿',

  // Deliverable range. The ids are the Host contract and never change; the
  // labels and hints are what the operator reads.
  'range.aria': '生成范围',
  'range.main-sku': '主图＋SKU',
  'range.images': '详情图',
  'range.all': '整套',
  'range.main-sku.hint': '仅主图、SKU 图',
  'range.images.hint': '仅详情图',
  'range.all.hint': '主图＋SKU＋详情图',
  'range.reset': '模板已清空，请为「{label}」重新选择。',

  // Detail template catalog, shelved by brand and category.
  'template.aria': '详情模板',
  'template.choose': '未选择',
  'template.group': '模板——{brand}-{category}',
  'template.language': 'zh',
  'template.refresh': '刷新模板',
  'template.retry': '重试',
  'template.loading': '正在加载模板…',
  'template.failed': '模板加载失败：{reason}',
  'template.empty': '暂无可用模板',
  'template.beta': 'Beta 实验模板（{count}）',
  'template.disabled': '不适用于「{label}」',
  // The guide that holds the template section's place for `main-sku`, so the
  // panel keeps its shape instead of growing a section mid-conversation.
  'template.guide.title': '无需选择模板',
  'template.preview.aria': '放大预览：{name}',
  'template.preview.dialog': '模板预览',
  'template.preview.close': '关闭预览',

  // Product-code list.
  'picker.aria': '待生成货号',
  'picker.folders.aria': '选择目录',
  'picker.back': '返回上一级',
  'picker.choose': '未选择',
  'picker.search.placeholder': '筛选文件夹或货号…',
  'picker.search.aria': '筛选文件夹或货号',
  'picker.retry': '重试',
  'picker.loading': '正在加载货号列表…',
  'picker.failed': '加载货号列表失败：{reason}',
  'picker.empty': '此目录下没有包含「原图」的货号文件夹。',
  'picker.noFolderMatch': '没有匹配「{query}」的文件夹。',
  'picker.noMatch': '没有匹配「{query}」的货号。',
  'picker.status.output': '已有输出',
  'picker.status.pending': '待生成',
  'picker.refresh': '刷新货号列表',

  // The composer draft this panel writes. Stable: the agent reads these
  // parameters, so the copy and the `range=` / `workflowId=` spellings are a
  // contract with the product-pipeline tool.
  'prompt.range': '生成范围：{label}（range={range}）',
  'prompt.template': '详情模板：{name}（workflowId={workflowId}）',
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
  'chip.open.aria': 'Open product-set settings',
  'chip.edit.aria': 'Edit product-set settings',
  'chip.close.aria': 'Exit product set',
  'chip.switch.aria': 'Switch to another tool',
  'chip.summary.selection': '{code} · {range}',
  'chip.summary.unset': 'Not configured',
  'chip.summary.aria': 'Current selection: {summary}',

  'panel.aria': 'Product-set settings',
  'panel.title': 'Product set',
  'panel.close': 'Close the settings panel',
  'panel.cancel': 'Cancel',
  'panel.fill': 'Fill the composer',
  'panel.section.code': 'Product code',
  'panel.section.range': 'Deliverables',
  'panel.section.template': 'Detail template',
  'panel.missing.code': 'Pick a product code',
  'panel.missing.template': 'Pick a detail template',
  'panel.missing.both': 'Pick a product code and a detail template',
  'panel.replace.title': 'Replace the current draft',
  'panel.replace.body': 'The composer already has content. Continuing replaces it.',
  'panel.replace.accept': 'Replace draft',

  'range.aria': 'Deliverables',
  'range.main-sku': 'Main + SKU',
  'range.images': 'Detail pages',
  'range.all': 'Complete set',
  'range.main-sku.hint': 'Main & SKU images only',
  'range.images.hint': 'Detail pages only',
  'range.all.hint': 'Main, SKU & detail',
  'range.reset': 'Template cleared — pick one for "{label}".',

  'template.aria': 'Detail template',
  'template.choose': 'None selected',
  'template.group': 'Template — {brand} {category}',
  'template.language': 'en',
  'template.refresh': 'Refresh templates',
  'template.retry': 'Retry',
  'template.loading': 'Loading templates…',
  'template.failed': 'Could not load templates: {reason}',
  'template.empty': 'No templates available',
  'template.beta': 'Beta templates ({count})',
  'template.disabled': 'Does not serve "{label}"',
  'template.guide.title': 'No detail template needed',
  'template.preview.aria': 'Enlarge preview: {name}',
  'template.preview.dialog': 'Template preview',
  'template.preview.close': 'Close the preview',

  'picker.aria': 'Product code to generate',
  'picker.folders.aria': 'Choose a folder',
  'picker.back': 'Go up one folder',
  'picker.choose': 'None selected',
  'picker.search.placeholder': 'Filter folders or product codes…',
  'picker.search.aria': 'Filter folders or product codes',
  'picker.retry': 'Retry',
  'picker.loading': 'Loading product codes…',
  'picker.failed': 'Could not load product codes: {reason}',
  'picker.empty': 'No product-code folder containing "原图" in this folder.',
  'picker.noFolderMatch': 'No folder matching "{query}".',
  'picker.noMatch': 'No product code matching "{query}".',
  'picker.status.output': 'Has output',
  'picker.status.pending': 'Pending',
  'picker.refresh': 'Refresh the product-code list',

  'prompt.range': 'Deliverables: {label} (range={range})',
  'prompt.template': 'Detail template: {name} (workflowId={workflowId})',
} satisfies Record<ProductPipelineKey, string>
