// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createHistoryPanel } from '@/ui/admin/historyPanel'
import { requireFixture } from '../fixtures/requireFixture'

it('searches and pages the current selection, ignoring a superseded request', async () => {
  const at = 1770000000000
  let resolve: (value: unknown) => void = () => undefined
  const pending = new Promise<unknown>(finish => { resolve = finish })
  const send = vi.fn().mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ items: [{ action: 'gift-issued', at }], cursor: 'next' })
    .mockResolvedValueOnce({ items: [{ action: 'gift-revoked', at: at - 1 }] })
    .mockResolvedValueOnce({ items: [{ action: 'gift-issued', at }], cursor: 'next' })
  const panel = createHistoryPanel(send, () => true)
  requireFixture(panel.querySelector('select')).value = 'Gift'
  requireFixture(panel.querySelector('input')).value = 'gift'
  requireFixture(panel.querySelector<HTMLButtonElement>('[data-action="admin-history-search"]')).click()
  resolve({ items: [{ action: 'track-hidden', at }] })
  await vi.waitFor(() => expect(panel.textContent).toContain('Issued gift'))
  expect(panel.textContent).not.toContain('Hid marketplace track')
  expect(send).toHaveBeenLastCalledWith({ category: 'Gift', search: 'gift' })
  requireFixture(panel.querySelector<HTMLButtonElement>('[data-action="admin-history-next"]')).click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Revoked gift'))
  expect(send).toHaveBeenLastCalledWith({ category: 'Gift', search: 'gift', cursor: 'next' })
  requireFixture(panel.querySelector<HTMLButtonElement>('[data-action="admin-history-prev"]')).click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Issued gift'))
  expect(send).toHaveBeenLastCalledWith({ category: 'Gift', search: 'gift' })
})
