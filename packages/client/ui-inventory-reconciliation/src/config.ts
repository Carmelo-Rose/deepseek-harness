/** Configurable workbook budgets for the inventory reconciliation plugin. */
import z from '@deepseek-ai/schemastery'

/** Boot document property carrying the validated Host limits. */
export const INVENTORY_CONFIG_GLOBAL = '__DSH_INVENTORY_RECONCILIATION_CONFIG__'

/** Limits applied to each run in the browser. */
export interface Config {
  /** Maximum compressed workbook size in bytes. */
  maxFileBytes: number
  /** Maximum combined expanded size reported by the XLSX archive directory. */
  maxExpandedBytes: number
  /** Maximum rows per inventory sheet, including its header. */
  maxRowsPerSheet: number
  /** Maximum Worker lifetime in milliseconds. */
  timeoutMs: number
  /** Maximum workbooks accepted in one send. */
  maxWorkbooks: number
}

/** Deployment limits validated when the plugin loads. */
export const Config: z<Partial<Config>, Config> = z.object({
  maxFileBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(12 * 1024 * 1024),
  maxExpandedBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(64 * 1024 * 1024),
  maxRowsPerSheet: z.natural().min(1).max(100_000).default(25_000),
  timeoutMs: z.natural().min(1).max(2_147_483_647).default(30_000),
  maxWorkbooks: z.natural().min(1).max(100).default(10),
})
