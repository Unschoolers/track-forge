import { describe, expect, it } from 'vitest'
import { formatRaceTime } from '@/ui/format'

describe('race time formatting', () => {
  it.each([
    [0, '00:00.000'],
    [1.999, '00:01.999'],
    [1.9999999999999978, '00:02.000'],
    [59.99999999999999, '01:00.000'],
    [65.432, '01:05.432'],
    [65.4329, '01:05.432'],
    [6000, '100:00.000'],
    [-1, '--:--.---'],
    [Number.NaN, '--:--.---'],
    [Number.POSITIVE_INFINITY, '--:--.---'],
  ])('formats %s as %s', (seconds, expected) => {
    expect(formatRaceTime(seconds)).toBe(expected)
  })

  it('keeps fixed-step race timestamps normalized through a full minute', () => {
    let elapsed = 0
    for (let tick = 1; tick <= 60 * 61; tick++) {
      elapsed += 1 / 60
      const formatted = formatRaceTime(elapsed)
      expect(formatted).toMatch(/^\d{2}:\d{2}\.\d{3}$/)
      const milliseconds = Number(formatted.slice(0, 2)) * 60_000
        + Number(formatted.slice(3, 5)) * 1000 + Number(formatted.slice(6))
      expect(milliseconds).toBe(Math.floor(tick * 1000 / 60))
    }
  })
})
