/** Private HTTP entry point for source-scoped pick deliveries. */

import type { Context } from '@deepseek-ai/cordis'
import { readBoundedBody } from '@deepseek-ai/dsh-host-webserver'
import type { DeliveryReply } from './daily-session.ts'
import { DeliveryError, sendJson } from './http-util.ts'
import { parsePickDelivery, type PickDeliveryInput, type PickDeliverySource } from './pick-deliveries.ts'

/** Internal path for a configured source to submit an original or a correction. */
export const PICK_DELIVERIES_PATH = '/__luopan/internal/pick-deliveries'
/** Credential header for one configured source. */
export const PICK_DELIVERY_TOKEN_HEADER = 'x-dsh-pick-token'

const MAX_BODY_BYTES = 1_048_576

interface PickDeliveryReply extends DeliveryReply {
  batchId: string
  revision: number
  rowCount: number
}

/**
 * Register the source-scoped submission route. A success confirms both the stored
 * revision and its daily card. Unconfirmed requests can retry the same key.
 * @param ctx - host of the route and its effects.
 * @param authorize - resolve the configured source from its credential.
 * @param submit - persist the revision and publish its card.
 */
export function registerPickDeliveries(
  ctx: Context,
  authorize: (token: string) => PickDeliverySource | undefined,
  submit: (source: PickDeliverySource, input: PickDeliveryInput) => Promise<PickDeliveryReply>,
): void {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PICK_DELIVERIES_PATH,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST' })
        res.end()
        return
      }
      const presented = req.headers[PICK_DELIVERY_TOKEN_HEADER]
      const source = typeof presented === 'string' ? authorize(presented) : undefined
      if (source === undefined) {
        sendJson(res, 401, { error: 'unauthorized' })
        return
      }
      const raw = Number(req.headers['content-length']) > MAX_BODY_BYTES
        ? null
        : await readBoundedBody(req, MAX_BODY_BYTES)
      if (raw === null) {
        sendJson(res, 413, { error: 'pick delivery exceeds 1 MiB' })
        return
      }
      const input = parsePickDelivery(raw)
      if (input === undefined) {
        sendJson(res, 400, { error: 'expected a version 2 pick delivery with idempotencyKey, date, category, fileName and csv' })
        return
      }
      try {
        sendJson(res, 200, { ...await submit(source, input), idempotencyKey: input.idempotencyKey })
      } catch (error) {
        if (error instanceof DeliveryError) {
          sendJson(res, error.status, { error: error.message })
          return
        }
        ctx.logger.error('luopan-report: pick delivery for %s could not be confirmed: %s', source.sourceId, String(error))
        sendJson(res, 500, { error: 'pick delivery could not be confirmed; retry with the same idempotencyKey' })
      }
    },
  }), `luopan-report: POST ${PICK_DELIVERIES_PATH}`)
}
