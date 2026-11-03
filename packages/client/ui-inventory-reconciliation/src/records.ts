/** Store inventory task metadata in the receiving session. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import type { InventoryRecord, InventoryRunId } from './types.ts'

const common = {
  id: z.uuid(),
  filename: z.string().min(1).max(1024),
  prompt: z.string().max(20_000),
}
const recordSchema = z.discriminatedUnion('status', [
  z.object({ ...common, status: z.literal('running') }),
  z.object({ ...common, status: z.literal('cancelled') }),
  z.object({ ...common, status: z.literal('ready'),
    debtCount: z.number().int().nonnegative(),
    debtQuantity: z.number().int().nonnegative(),
    shortageQuantity: z.number().int().nonnegative(),
  }),
  z.object({ ...common, status: z.literal('failed'),
    code: z.enum([
      'invalidWorkbook', 'missingSheet', 'invalidHeader', 'missingBarcode', 'invalidBarcode',
      'invalidQuantity', 'conflictingStyle', 'unsupportedWorkbook', 'tooLarge', 'overflow',
      'timeout', 'invalidExtension', 'unavailable',
    ]),
    sheet: z.string().max(1024).optional(), cell: z.string().max(64).optional(),
  }),
])

/** Session-scoped recording of metadata from browser-local calculations. */
export class InventoryRecords extends TypertRemoteService {
  static inject = ['typert']

  /** @param ctx - Host context used by the session-scoped Remote. */
  constructor(ctx: Context) {
    super(ctx, 'inventoryRecords')
  }

  /**
   * Record a calculation checkpoint without transferring workbook bytes.
   * @param agent - Agent receiving the submission.
   * @param record - Metadata and status from the browser calculation.
   */
  @Remote('record')
  // oxlint-disable-next-line typescript/require-await -- async keeps an invalid record a rejection, as Remote callers expect.
  async record(agent: Agent, record: InventoryRecord): Promise<void> {
    const value = recordSchema.parse(record)
    if (value.status === 'failed') {
      agent.session.append('inventory/reconciliation', {
        id: value.id as InventoryRunId, filename: value.filename, prompt: value.prompt,
        status: 'failed', code: value.code,
        ...(value.sheet === undefined ? {} : { sheet: value.sheet }),
        ...(value.cell === undefined ? {} : { cell: value.cell }),
      })
      return
    }
    agent.session.append('inventory/reconciliation', { ...value, id: value.id as InventoryRunId })
  }
}
