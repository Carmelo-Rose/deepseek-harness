/** `productPipeline` namespace dictionaries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'parameters.title': '产品参数',
  'parameters.copy': '复用其他货号',
  'parameters.history': '历史版本',
  'parameters.optional': '产品参数（可选）',
  'parameters.edit': '编辑参数',
  'parameters.enabled': '本次生成参数页',
  'parameters.included': '含参数页',
  'parameters.excluded': '不含参数页',
  'parameters.disabled.hint': '本次不生成参数页，填写内容保留。',
  'parameters.required.hint': '五项标签始终保留，未填写的值留空；全部留空也会生成参数页。',
  'parameters.included.empty': '空白参数页仍会生成。',
  'parameters.back.settings': '返回生成设置',
  'parameters.back.edit': '返回参数编辑',
  'parameters.scope': '历史范围：{folder}',
  'parameters.scope.root': '当前商品根目录',
  'parameters.template.required': '请先选择支持参数页的详情模板',
  'parameters.restore': '恢复到表单',
  'parameters.search': '搜索历史商品',
  'parameters.hint': '未填写的项目不展示；全部留空则不生成参数页。确认后保存历史记录。',
  'parameters.field.code': '商品编号',
  'parameters.field.brand': '商品品牌',
  'parameters.field.name': '商品名称',
  'parameters.field.material': '商品材质',
  'parameters.field.size': '商品尺寸',
  'parameters.history.empty': '暂无可用历史记录',
  'parameters.blank': '未填写',
  'parameters.load.failed': '参数历史加载失败，请重试',
  'parameters.save.failed': '参数未能保存，请重试；填写内容已保留',
  'parameters.retry': '重试',
  'parameters.loading': '加载参数历史',
  'parameters.pending': '请等待参数历史加载完成，加载失败时请重试',
  'parameters.saving': '正在保存参数',
  'parameters.overflow': '「{field}」内容超出参数页容量，请缩短填写内容',
  'prompt.parameters': '产品参数（parameters）：{parameters}',

  // The chip: an idle summary that opens the panel, and the focused summary
  // that reopens it. The visible text is the confirmed selection, never a
  // pending edit.
  'chip.label': '商品套图',
  'chip.beta': '实验',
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
  'panel.views': '套图设置区域',
  'panel.settings': '生成设置',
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
  'range.main': '仅主图',
  'range.sku': '仅SKU',
  'range.images': '详情图',
  'range.all': '整套',
  'range.main-sku.hint': '仅主图、SKU 图',
  'range.main.hint': '单独制作主图',
  'range.sku.hint': '本地制作，也用于只补 SKU',
  'range.images.hint': '仅详情图',
  'range.all.hint': '主图＋SKU＋详情图',
  'range.reset': '模板已清空，请为「{label}」重新选择。',

  // Detail template catalog, shelved by brand and category.
  'template.aria': '详情模板',
  'template.choose': '未选择',
  'template.group': '{brand}-{category}',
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
  'template.preview.prev': '上一张',
  'template.preview.next': '下一张',
  'template.preview.position': '第 {n} / 共 {total} 张',
  'template.preview.thumb': '第 {n} 张',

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
  'picker.searchAll.loading': '正在搜索全部文件夹…',
  'picker.searchAll.action': '在全部文件夹中搜索',
  'picker.status.output': '已有输出',
  'picker.status.pending': '待生成',
  'picker.refresh': '刷新货号列表',
  'picker.download': '下载成品',
  'picker.download.aria': '下载 {code} 的成品压缩包',

  // Upload Hosts: originals arrive from the browser instead of the shared drive.
  'upload.title': '上传原图',
  'upload.hint': '填写货号并选择原图（JPG/PNG，最多 {max} 张）；同一货号再次上传会整套替换原图。',
  'upload.code': '货号',
  'upload.code.placeholder': '例如 62604171',
  'upload.files': '选择图片',
  'upload.folder': '选择文件夹',
  'upload.selected': '已选 {count} 张',
  'upload.submit': '上传',
  'upload.progress': '正在上传 {done}/{total}',
  'upload.done': '已上传 {count} 张原图',
  'upload.failed': '上传失败：{reason}',
  'upload.missing.code': '请先填写货号',
  'upload.missing.files': '请选择至少一张 JPG/PNG 图片',
  'upload.tooMany': '一次最多上传 {max} 张',
  'upload.tooLarge': '「{name}」超过单张 {mb} MB 上限',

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
  'parameters.title': 'Product parameters',
  'parameters.copy': 'Copy from history',
  'parameters.history': 'View history',
  'parameters.optional': 'Product parameters (optional)',
  'parameters.edit': 'Edit parameters',
  'parameters.enabled': 'Include the parameter page in this run',
  'parameters.included': 'Includes parameter page',
  'parameters.excluded': 'No parameter page',
  'parameters.disabled.hint': 'This run omits the parameter page. Your entries are retained.',
  'parameters.required.hint': 'All five labels stay visible. Missing values stay blank, and the page is included even when every field is blank.',
  'parameters.included.empty': 'The blank parameter page will be included.',
  'parameters.back.settings': 'Back to generation settings',
  'parameters.back.edit': 'Back to parameter editor',
  'parameters.scope': 'History folder: {folder}',
  'parameters.scope.root': 'Current product root',
  'parameters.template.required': 'Choose a detail template with a parameter page first',
  'parameters.restore': 'Restore to form',
  'parameters.search': 'Search past products',
  'parameters.hint': 'Blank fields are hidden; leave every field blank to omit the parameter page. Confirming saves history.',
  'parameters.field.code': 'Product code',
  'parameters.field.brand': 'Brand',
  'parameters.field.name': 'Product name',
  'parameters.field.material': 'Material',
  'parameters.field.size': 'Size',
  'parameters.history.empty': 'No history available',
  'parameters.blank': 'Not filled',
  'parameters.load.failed': 'Could not load parameter history. Try again.',
  'parameters.save.failed': 'Could not save parameters. Your edits are retained; try again.',
  'parameters.retry': 'Retry',
  'parameters.loading': 'Loading parameter history',
  'parameters.pending': 'Wait for parameter history to load, or retry if it failed.',
  'parameters.saving': 'Saving parameters',
  'parameters.overflow': '"{field}" exceeds the parameter page capacity. Shorten the text.',
  'prompt.parameters': 'Product parameters (parameters): {parameters}',

  'chip.label': 'Product set',
  'chip.beta': 'Beta',
  'chip.open.aria': 'Open product-set settings',
  'chip.edit.aria': 'Edit product-set settings',
  'chip.close.aria': 'Exit product set',
  'chip.switch.aria': 'Switch to another tool',
  'chip.summary.selection': '{code} · {range}',
  'chip.summary.unset': 'Not configured',
  'chip.summary.aria': 'Current selection: {summary}',

  'panel.aria': 'Product-set settings',
  'panel.title': 'Product set',
  'panel.views': 'Product-set settings views',
  'panel.settings': 'Generation settings',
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
  'range.main': 'Main only',
  'range.sku': 'SKU only',
  'range.images': 'Detail pages',
  'range.all': 'Complete set',
  'range.main-sku.hint': 'Main & SKU images only',
  'range.main.hint': 'Generate main images only',
  'range.sku.hint': 'Local SKU, including SKU-only retries',
  'range.images.hint': 'Detail pages only',
  'range.all.hint': 'Main, SKU & detail',
  'range.reset': 'Template cleared — pick one for "{label}".',


  'template.aria': 'Detail template',
  'template.choose': 'None selected',
  'template.group': '{brand} {category}',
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
  'template.preview.prev': 'Previous image',
  'template.preview.next': 'Next image',
  'template.preview.position': 'Image {n} of {total}',
  'template.preview.thumb': 'Image {n}',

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
  'picker.searchAll.loading': 'Searching all folders…',
  'picker.searchAll.action': 'Search all folders',
  'picker.status.output': 'Has output',
  'picker.status.pending': 'Pending',
  'picker.refresh': 'Refresh the product-code list',
  'picker.download': 'Download',
  'picker.download.aria': 'Download the finished set of {code} as a ZIP',

  'upload.title': 'Upload originals',
  'upload.hint': 'Enter the product code and choose originals (JPG/PNG, up to {max}). Uploading the same code again replaces its originals.',
  'upload.code': 'Product code',
  'upload.code.placeholder': 'e.g. 62604171',
  'upload.files': 'Choose images',
  'upload.folder': 'Choose a folder',
  'upload.selected': '{count} selected',
  'upload.submit': 'Upload',
  'upload.progress': 'Uploading {done}/{total}',
  'upload.done': 'Uploaded {count} originals',
  'upload.failed': 'Upload failed: {reason}',
  'upload.missing.code': 'Enter a product code first',
  'upload.missing.files': 'Choose at least one JPG/PNG image',
  'upload.tooMany': 'Upload at most {max} images at once',
  'upload.tooLarge': '"{name}" exceeds the {mb} MB per-image limit',

  'prompt.range': 'Deliverables: {label} (range={range})',
  'prompt.template': 'Detail template: {name} (workflowId={workflowId})',
} satisfies Record<ProductPipelineKey, string>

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
