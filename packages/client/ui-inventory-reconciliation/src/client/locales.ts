/** Composer shortcut and inventory reconciliation dialog dictionaries. */

/** Simplified Chinese inventory reconciliation copy. */
export const zh = {
  title: '库存往来核对',
  description: '选择一份包含「进货表」和「出库表」的 Excel 文件。文件在本机处理。',
  select: '选择文件',
  replace: '更换文件',
  calculate: '开始计算',
  download: '下载结果',
  close: '关闭',
  running: '正在计算',
  'summary.debts': '往来 {count} 笔，共 {quantity} 件',
  'summary.shortage': '待核差额 {quantity} 件',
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
    /** Inventory reconciliation chip and dialog copy. */
    inventoryReconciliation: Key
  }
}

/** English and fallback inventory reconciliation copy. */
export const en = {
  title: 'Inventory reconciliation',
  description: 'Choose an Excel file containing the 进货表 and 出库表 sheets. Your file is processed on this device.',
  select: 'Choose file',
  replace: 'Change file',
  calculate: 'Calculate',
  download: 'Download result',
  close: 'Close',
  running: 'Calculating',
  'summary.debts': 'Transfers: {count} · Units: {quantity}',
  'summary.shortage': 'Units to review: {quantity}',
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
