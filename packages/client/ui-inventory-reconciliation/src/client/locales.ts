/** Composer shortcut and inventory activity card dictionaries. */

/** Simplified Chinese inventory reconciliation copy. */
export const zh = {
  title: '库存往来核对',
  select: '选择库存工作簿',
  replace: '重新选择文件',
  retry: '重试',
  download: '下载结果',
  keepResult: '请下载留存',
  dismiss: '关闭卡片',
  cancel: '取消计算',
  cancelled: '已取消',
  running: '正在计算',
  'summary.complete': '核对完成，共 {count} 笔、{quantity} 件，无待核差额。',
  'summary.withShortage': '核对完成，共 {count} 笔、{quantity} 件，待核差额 {shortage} 件。',
  'error.invalidExtension': '请选择 .xlsx 格式的文件',
  'error.invalidWorkbook': '无法读取工作簿，请在 Excel 中打开并另存为 .xlsx 后重试',
  'error.missingSheet': '缺少工作表，请补齐后重试',
  'error.invalidHeader': '表头与模板不符，请核对列名和顺序',
  'error.missingBarcode': '缺少商品编码，请补齐后重试',
  'error.invalidBarcode': '商品编码格式有误，请核对编码',
  'error.invalidQuantity': '数量须为空白或非负整数，请核对这一格',
  'error.conflictingStyle': '同一商品编码对应了不同款式编码，请核对这一行',
  'error.unsupportedWorkbook': '工作簿含当前不支持的格式，请用库存模板重新保存',
  'error.tooLarge': '工作簿超出处理上限，请核对数据范围',
  'error.overflow': '汇总数量过大，请核对源数据',
  'error.timeout': '计算超时，请缩小数据范围后重试',
  'error.unavailable': '无法完成计算，请重试或刷新页面',
  'error.download': '无法开始下载，请重试',
  'error.atSheet': '「{sheet}」：{issue}',
  'error.atCell': '「{sheet}」{cell}：{issue}',
}

type Key = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Inventory reconciliation chip and activity card copy. */
    inventoryReconciliation: Key
  }
}

/** English and fallback inventory reconciliation copy. */
export const en = {
  title: 'Inventory reconciliation',
  select: 'Choose inventory workbook',
  replace: 'Choose another file',
  retry: 'Retry',
  download: 'Download result',
  keepResult: 'Download to keep this result',
  dismiss: 'Dismiss card',
  cancel: 'Cancel calculation',
  cancelled: 'Cancelled',
  running: 'Calculating',
  'summary.complete': 'Reconciliation complete. Transfers: {count} · Units: {quantity} · No units to review.',
  'summary.withShortage': 'Reconciliation complete. Transfers: {count} · Units: {quantity} · Units to review: {shortage}.',
  'error.invalidExtension': 'Choose a file in .xlsx format.',
  'error.invalidWorkbook': 'Could not read the workbook. Save it as .xlsx in Excel and try again.',
  'error.missingSheet': 'Add the missing worksheet and try again.',
  'error.invalidHeader': 'Check the column names and order against the template.',
  'error.missingBarcode': 'Enter the missing product code and try again.',
  'error.invalidBarcode': 'Check the product code format.',
  'error.invalidQuantity': 'Enter a nonnegative whole number or leave this cell blank.',
  'error.conflictingStyle': 'This product code refers to different style codes. Check this row.',
  'error.unsupportedWorkbook': 'This workbook uses unsupported formatting. Save the data in the inventory template.',
  'error.tooLarge': 'The workbook exceeds the processing limit. Check its data range.',
  'error.overflow': 'The total quantity is too large. Check the source data.',
  'error.timeout': 'Calculation timed out. Reduce the data range and try again.',
  'error.unavailable': 'Could not complete the calculation. Try again or reload the page.',
  'error.download': 'Could not start the download. Try again.',
  'error.atSheet': 'Sheet “{sheet}” · {issue}',
  'error.atCell': 'Sheet “{sheet}”, cell {cell} · {issue}',
} satisfies Record<Key, string>
