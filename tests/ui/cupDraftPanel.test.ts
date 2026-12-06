// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createCupDraftPanel } from '@/ui/admin/cupDraftPanel'

it('starts private and never exposes a publish action; rejects deletion without confirmation', async () => {
  const id = 'a'.repeat(64)
  const row = { id, definition: { title: 'Winter Cup', id: 'winter', date: '2027-01-04', car: 'green' },
    tracks: ['one', 'two', 'three'].map(name => ({ name, revision: id })) }
  const request = vi.fn(async () => ({ items: [row] }))
  const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(false)
  try {
    const panel = createCupDraftPanel(request, () => true)
    await panel.refresh()
    expect(panel.element.textContent).toContain('Winter Cup')
    expect(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-save"]')?.hidden).toBe(true)
    expect(panel.element.querySelector('[data-action="admin-cup-publish"]')).toBeNull()
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-delete"]')?.click()
    expect(confirmation).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledOnce()
  } finally { confirmation.mockRestore() }
})
