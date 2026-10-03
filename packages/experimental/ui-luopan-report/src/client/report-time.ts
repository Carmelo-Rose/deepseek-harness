/** Beijing-time display of collector batch instants, independent of the browser timezone. */
const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

/**
 * Format a collector batch instant as Beijing `YYYY-MM-DD HH:mm`.
 * @param instant - ISO timestamp, including collector microsecond precision.
 * @returns Beijing date and clock time; an invalid timestamp raises RangeError.
 */
export function beijingTimestamp(instant: string): string {
  return formatter.format(new Date(instant.replace(/(\.\d{3})\d+/, '$1')))
}
