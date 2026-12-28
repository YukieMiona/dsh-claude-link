import { afterEach, describe, expect, it, vi } from 'vitest'
import { noteServerDate, serverNow } from '../src/client/server-clock.ts'

const now = Date.parse('2026-01-01T10:00:00Z')

describe('the clock of the Host on the page', () => {
  afterEach(() => {
    vi.useRealTimers()
    noteServerDate(new Date().toUTCString())
  })

  it('corrects a device whose clock is minutes off, in both directions', () => {
    vi.useFakeTimers({ now })
    noteServerDate('Thu, 01 Jan 2026 09:54:30 GMT')
    expect(serverNow()).toBe(now - 330_000)
    vi.advanceTimersByTime(1_000)
    expect(serverNow()).toBe(now - 329_000)
    vi.setSystemTime(now)
    noteServerDate('Thu, 01 Jan 2026 10:05:00 GMT')
    expect(serverNow()).toBe(now + 300_000)
  })

  it('takes a difference of the header itself for none, and keeps the last answer without a usable header', () => {
    vi.useFakeTimers({ now })
    noteServerDate('Thu, 01 Jan 2026 09:59:59 GMT')
    expect(serverNow()).toBe(now)
    noteServerDate('Thu, 01 Jan 2026 09:50:00 GMT')
    for (const header of [null, undefined, 'soon']) noteServerDate(header)
    expect(serverNow()).toBe(now - 600_000)
  })
})
