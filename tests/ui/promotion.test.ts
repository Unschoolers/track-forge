// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowserStorage } from '@/infrastructure/storage/browserStorage'
import { configurePromotionHistory } from '@/infrastructure/storage/promotionHistory'
import { createPromotionModal, shouldShowPromotion, winterPromotion } from '@/ui/modals/promotion'

const owner = 'test-player'
const { startsAt, endsAt } = winterPromotion
const open = () => createPromotionModal(winterPromotion, owner, startsAt, vi.fn(), vi.fn())

describe('promotion campaign', () => {
  beforeEach(() => {
    window.localStorage.clear()
    configurePromotionHistory(new BrowserStorage())
  })

  it('checks the window and account without recording an impression', () => {
    expect(shouldShowPromotion(winterPromotion, '', startsAt)).toBe(false)
    expect(shouldShowPromotion(winterPromotion, owner, startsAt - 1)).toBe(false)
    expect(shouldShowPromotion(winterPromotion, owner, startsAt)).toBe(true)
    expect(shouldShowPromotion(winterPromotion, owner, endsAt - 1)).toBe(true)
    expect(shouldShowPromotion(winterPromotion, owner, endsAt)).toBe(false)
    expect(window.localStorage.length).toBe(0)
  })

  it('records impressions and opt-outs only in the preview when given a local preference', () => {
    const store = new BrowserStorage()
    const read = vi.spyOn(store, 'get')
    const write = vi.spyOn(store, 'set')
    configurePromotionHistory(store)
    const save = vi.fn()
    const preview = createPromotionModal(winterPromotion, { hidden: false, eligible: true, save }, startsAt, vi.fn(), vi.fn())
    document.body.append(preview)
    preview.querySelector<HTMLInputElement>('[data-action="hide-promotion"]')?.click()
    preview.remove()
    expect(save.mock.calls).toEqual([[false], [true]])
    const replay = createPromotionModal(winterPromotion, { hidden: true, eligible: false, save }, startsAt, vi.fn(), vi.fn())
    expect(replay.querySelector('input')?.checked).toBe(true)
    expect(save).toHaveBeenCalledTimes(2)
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('resets on a UTC day boundary and isolates players and campaigns', () => {
    const nextDay = new Date(startsAt)
    nextDay.setUTCDate(nextDay.getUTCDate() + 1)
    open()
    expect(shouldShowPromotion(winterPromotion, owner, nextDay.getTime() - 1)).toBe(false)
    expect(shouldShowPromotion(winterPromotion, owner, nextDay.getTime())).toBe(true)
    expect(shouldShowPromotion(winterPromotion, 'another', startsAt)).toBe(true)
    expect(shouldShowPromotion({ ...winterPromotion, id: 'spring' }, owner, startsAt)).toBe(true)
  })

  it('persists checkbox changes immediately across re-renders and native back', () => {
    document.body.replaceChildren(open())
    document.querySelector('input')?.click()
    configurePromotionHistory(new BrowserStorage())
    expect(shouldShowPromotion(winterPromotion, owner, endsAt - 1)).toBe(false)
    document.body.replaceChildren(open())
    const control = document.querySelector('input')
    expect(control?.checked).toBe(true)
    control?.click()
    document.body.replaceChildren()
    expect(shouldShowPromotion(winterPromotion, owner, startsAt)).toBe(false)
    expect(shouldShowPromotion(winterPromotion, owner, endsAt - 1)).toBe(true)
  })

  it('does not loop on Home when storage rejects writes', () => {
    const storage = new BrowserStorage()
    vi.spyOn(storage, 'set').mockReturnValue(false)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      configurePromotionHistory(storage)
      open()
      expect(shouldShowPromotion(winterPromotion, owner, startsAt)).toBe(false)
      expect(warning).toHaveBeenCalled()
    } finally {
      warning.mockRestore()
    }
  })

  it('renders arbitrary campaign art and delegates actions without granting rewards', () => {
    const close = vi.fn()
    const visit = vi.fn()
    const campaign = { ...winterPromotion, id: 'next-event', title: 'Ice circuit', artwork: 'race.webp', actionLabel: 'Race' }
    const modal = createPromotionModal(campaign, owner, endsAt - 1, close, visit)
    expect(modal.dataset.uiMaterial).toBe('glass')
    expect(modal.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Ice circuit')
    expect(modal.querySelector('[data-ui-surface="artwork"] img')?.getAttribute('src')).toBe('race.webp')
    expect(modal.textContent).toContain('1 day left')
    expect(visit).not.toHaveBeenCalled()
    modal.querySelector<HTMLButtonElement>('[data-action="open-promotion"]')?.click()
    expect(visit).toHaveBeenCalledOnce()
    expect(close).not.toHaveBeenCalled()
    modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
    expect(close).toHaveBeenCalledOnce()
  })
})
