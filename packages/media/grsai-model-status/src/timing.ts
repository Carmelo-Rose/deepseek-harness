/** Daily checks follow the configured wall clock independently of the browser timezone. */
import { Temporal } from '@js-temporal/polyfill'

/**
 * Find the next configured local check after an instant.
 * @param now - current Unix millisecond timestamp.
 * @param timeZone - validated IANA timezone.
 * @param dailyTimes - validated, nonempty HH:mm values.
 * @returns the earliest strictly future check in Unix milliseconds.
 */
export function nextGrsaiCheck(now: number, timeZone: string, dailyTimes: readonly string[]): number {
  const today = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(timeZone).toPlainDate()
  const candidates = [today, today.add({ days: 1 })].flatMap(day => dailyTimes.map(time =>
    day.toZonedDateTime({ timeZone, plainTime: Temporal.PlainTime.from(time) }).epochMilliseconds))
  return Math.min(...candidates.filter(candidate => candidate > now))
}
