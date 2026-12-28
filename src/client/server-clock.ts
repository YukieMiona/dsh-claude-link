/** The clock of the Host as this page knows it.
 *
 *  A running time is counted from a moment that the Host recorded. A device
 *  whose clock is minutes off then shows minutes too many, or none at all.
 *  Every answer of the Host carries its time in the `Date` header. */

/** The header counts whole seconds and is older by the time of the answer. */
const TOLERANCE_MS = 2_000

let offset = 0

/** An answer that this page reads long after it was sent tells an old time:
 *  the device can sleep between the two. */
const LATE_MS = 5_000

/** `sentAt`: when this page sent the request. */
export function noteServerDate(header: string | null | undefined, sentAt: number): void {
  const now = Date.now()
  if (now - sentAt > LATE_MS) return
  const server = header === null || header === undefined ? Number.NaN : Date.parse(header)
  if (Number.isNaN(server)) return
  const difference = server - now
  offset = Math.abs(difference) <= TOLERANCE_MS ? 0 : difference
}

/** Now, on the clock of the Host. */
export function serverNow(): number {
  return Date.now() + offset
}
