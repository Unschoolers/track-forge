// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { adminTime } from '@/ui/admin/adminTime'

it('shows local time and exposes the precise UTC instant on tap', () => {
  const time = Date.parse('2026-12-17T23:05:12.123Z')
  const result = adminTime(time) as HTMLDetailsElement
  expect(result.tagName).toBe('DETAILS')
  expect(result.open).toBe(false)
  result.querySelector('summary')?.click()
  expect(result.open).toBe(true)
  expect(result.querySelector('time')?.dateTime).toBe('2026-12-17T23:05:12.123Z')
  expect(result.querySelector('summary')?.textContent).toBeTruthy()
})

it('handles invalid dates without throwing', () => {
  expect(adminTime(Number.NaN).textContent).toBe('Time unavailable')
  expect(adminTime(1e20).textContent).toBe('Time unavailable')
})
