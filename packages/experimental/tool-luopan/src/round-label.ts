/** Beijing-time round labels shared by the event board and the recommendation queries. */

/** Beijing is UTC+8 with no daylight saving; the collector writes `run_id` in UTC. */
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1_000

/**
 * Render a collector `run_id` as a Beijing-time round label, matching the
 * label the luopan Feishu sync wrote.
 * @param runId - ISO-8601 timestamp; a value without a zone is read as UTC.
 * @returns `YYYY-MM-DD HH:MM` in Beijing time, or the raw `run_id` prefix when it does not parse.
 */
export function roundLabel(runId: string): string {
  const parsed = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(runId) ? runId : `${runId}Z`)
  if (Number.isNaN(parsed)) return runId.slice(0, 16)
  return new Date(parsed + BEIJING_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ')
}
