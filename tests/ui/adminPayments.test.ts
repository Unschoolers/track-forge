// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createDataAnalytics } from '@/ui/admin/dataAnalytics'
import { renderPayments } from '@/ui/admin/payments'
import { requireFixture } from '../fixtures/requireFixture'

const order = { userId: '123', reference: `order:play:${'a'.repeat(64)}`, productId: 'pack', provider: 'play',
  status: 'retryable', attempts: 2, failure: 'provider-unavailable', updatedAt: 200, retryable: true, overdue: true }
const report = {
  enabled: true, mode: 'test', more: false, billingAt: 200, economyAt: 100, orders: [order],
  trend: [{ date: '2026-12-27', coins: 400, earned: 32, spent: 90, passes: 2,
    sales: [
      { productId: 'coin', provider: 'stripe', currency: 'CAD', amountMinor: 299, count: 1 },
      { productId: 'pass', provider: 'play', currency: 'JPY', amountMinor: 300, count: 1 },
      { productId: 'pass', provider: 'play', currency: null, amountMinor: 0, count: 1 },
    ],
  }],
  conversion: { seasons: [{ seasonId: 'Season', buyers: 2, enrolled: 8 }], asOf: 100 },
}

function action(panel: HTMLElement, name: string) {
  return requireFixture(panel.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))
}

it('renders separate gross amounts, marks missing amounts and labels the sandbox', async () => {
  const read = vi.fn().mockResolvedValue(report)
  const root = createDataAnalytics(read, () => true, undefined, 'payments')
  await vi.waitFor(() => expect(root.textContent).toContain('Sandbox'))
  expect(read).toHaveBeenCalledWith(expect.stringMatching(/^billing\?.*days=7/))
  const text = root.textContent?.replace(/\s/g, '')
  expect(text).toContain('CAD2.99')
  expect(text).toContain('JPY300')
  expect(text).toContain('1unpriced')
  expect(text).toContain('25%')
  expect(text).toContain('Deliveryoverdue')
})

it('submits only the selected order reference once and removes retry after delivery', async () => {
  const send = vi.fn().mockResolvedValue({ ...order, status: 'delivered', retryable: false, credited: true, overdue: false })
  const root = renderPayments(report, () => true, send)
  const button = action(root, 'billing-retry')
  button.click()
  button.click()
  expect(send).toHaveBeenCalledExactlyOnceWith({ userId: '123', reference: order.reference, action: 'retry' })
  await vi.waitFor(() => expect(root.textContent).toContain('Credited'))
  expect(root.querySelector('[data-action=billing-retry]')).toBeNull()
})

it('protects the order list from stale player history responses after navigation', async () => {
  const send = vi.fn().mockResolvedValue({ orders: [], more: false })
  const root = renderPayments(report, () => true, send)
  const input = requireFixture(root.querySelector('input'))
  input.value = '123'
  action(root, 'billing-history').click()
  action(root, 'billing-open').click()
  await Promise.resolve()
  expect(send).toHaveBeenCalledWith({ userId: '123', action: 'history' })
  expect(root.textContent).toContain('Delivery overdue')
})

it('uses a support reference only for lookup, never as a redelivery identity', async () => {
  const send = vi.fn().mockResolvedValue({ orders: [], more: false })
  const root = renderPayments(report, () => true, send)
  requireFixture(root.querySelector('input')).value = '#ABCDEF012345'
  action(root, 'billing-history').click()
  expect(send).toHaveBeenCalledExactlyOnceWith({ action: 'lookup', reference: 'ABCDEF012345' })
  await vi.waitFor(() => expect(root.textContent).toContain('Reference matches'))
})
