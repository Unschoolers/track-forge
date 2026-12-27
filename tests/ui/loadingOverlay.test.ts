// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { setLoadingOverlay } from '@/ui/components/loadingOverlay'
import { requireFixture } from '../fixtures/requireFixture'

it('owns one status outside the layout, updates in place, and removes it when settled', () => {
  const host = document.createElement('div')
  const body = document.createElement('main')
  host.append(body)
  setLoadingOverlay(host, 'Loading…')
  const status = requireFixture(host.querySelector('.loading-overlay'))
  expect(status.parentElement).toBe(host)
  expect(status.getAttribute('role')).toBe('status')
  expect(status.getAttribute('aria-live')).toBe('polite')
  expect(status.querySelector('[aria-hidden="true"]')?.textContent).toBe('Loading…')
  expect(status.querySelector('.visually-hidden')?.textContent).toBe('Loading…')
  setLoadingOverlay(host, 'Refreshing…')
  expect(host.querySelectorAll('.loading-overlay')).toHaveLength(1)
  expect(host.querySelector('.loading-overlay')).toBe(status)
  expect(status.querySelector('.visually-hidden')?.textContent).toBe('Refreshing…')
  setLoadingOverlay(host, undefined)
  expect([...host.children]).toEqual([body])
})
