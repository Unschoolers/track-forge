// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { BillingResult, BillingView } from '../../src/application/progression/billingClient'
import { type BillingPanel, createBillingOffers } from '../../src/ui/components/billingOffers'

const pack = { kind: 'coins', id: 'small', coins: 250, price: '€1.99' } as const
const large = { kind: 'coins', id: 'large', coins: 500, price: '€3.99' } as const

function mount(client: BillingPanel['client']) {
  const updated = vi.fn()
  const group = createBillingOffers({ client, updated })
  document.body.append(group)
  const control = (name: string) => group.querySelector<HTMLButtonElement>(`[data-action="billing-${name}"]`)
  return { group, updated, control }
}

afterEach(() => { document.body.replaceChildren() })

it('checks a pending payment without charging again and updates after the account refresh', async () => {
  const view = vi.fn<(checking?: boolean) => Promise<BillingView>>()
    .mockResolvedValueOnce({ offers: [pack, large], outstanding: [] })
    .mockResolvedValueOnce({ offers: [pack, large], outstanding: [], refreshed: true })
  const buy = vi.fn<() => Promise<BillingResult>>().mockResolvedValue('pending')
  const { group, control, updated } = mount({ view, buy, offers: vi.fn() })
  await vi.waitFor(() => expect(control('buy')?.textContent).toContain('250 coins'))

  control('buy')?.click()
  await vi.waitFor(() => expect(group.querySelector('[role="status"]')?.textContent).toBe('Payment pending.'))
  expect(control('buy')?.textContent).toContain('500 coins')
  expect(updated).not.toHaveBeenCalled()
  control('check')?.click()

  await vi.waitFor(() => expect(updated).toHaveBeenCalledOnce())
  expect(view).toHaveBeenLastCalledWith(true)
  expect(buy).toHaveBeenCalledOnce()
  expect(control('check')?.hidden).toBe(true)
})

it('keeps cancellations silent and restores the original checkout control', async () => {
  const buy = vi.fn<() => Promise<BillingResult>>().mockResolvedValue('cancelled')
  const { group, control, updated } = mount({ buy, offers: async () => [pack] })
  await vi.waitFor(() => expect(control('buy')).not.toBeNull())
  control('buy')?.click()
  await vi.waitFor(() => expect(control('buy')?.disabled).toBe(false))

  expect(group.querySelector('[role="status"]')?.textContent).toBe('')
  expect(control('check')?.hidden).toBe(true)
  expect(updated).not.toHaveBeenCalled()
})

it('shows a review reference for a withdrawn product without hiding another coin pack', async () => {
  const reference = 'ABCDEF012345'
  const { group, control } = mount({ offers: vi.fn(), buy: vi.fn(), view: async () => ({
    offers: [large],
    outstanding: [{ ...pack, status: 'review', reference }],
  }) })

  await vi.waitFor(() => expect(group.querySelector('[role="status"]')?.textContent).toContain(reference))
  expect(control('buy')?.textContent).toContain('500 coins')
  expect(control('check')?.textContent).toBe('Check status')
})

it('offers an inventory refresh when the payment is already credited', async () => {
  const buy = vi.fn<() => Promise<BillingResult>>().mockResolvedValue({ status: 'credited-refresh' })
  const { group, control, updated } = mount({ buy, offers: async () => [pack] })
  await vi.waitFor(() => expect(control('buy')).not.toBeNull())
  control('buy')?.click()

  await vi.waitFor(() => expect(control('check')?.textContent).toBe('Refresh inventory'))
  expect(group.querySelector('[role="status"]')?.textContent).toContain('Purchase credited')
  expect(control('buy')).toBeNull()
  expect(updated).not.toHaveBeenCalled()
})

it('shows outstanding Season Premium in the wallet and resumes Stripe without starting another purchase', async () => {
  const premium = { id: 'premium', kind: 'premium', seasonId: 'season-one' } as const
  const pending = { ...premium, status: 'pending', resumable: true } as const
  const buy = vi.fn()
  const resume = vi.fn<() => Promise<BillingResult>>().mockResolvedValue('redirected')
  const { group, control } = mount({ offers: vi.fn(), buy, resume, view: async () => ({
    offers: [pack, { ...premium, price: '€4.99' }], outstanding: [pending],
  }) })
  await vi.waitFor(() => expect(control('resume')?.textContent).toBe('Resume Premium checkout'))
  expect(group.querySelector('[role="status"]')?.textContent).toBe('Season Premium · Payment pending.')
  expect(group.querySelectorAll('[data-action="billing-buy"]')).toHaveLength(1)

  control('resume')?.click()

  await vi.waitFor(() => expect(resume).toHaveBeenCalledExactlyOnceWith(pending))
  expect(buy).not.toHaveBeenCalled()
})
