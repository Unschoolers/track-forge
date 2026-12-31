// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { studioSkinId } from '@/domain/progression/vehicleSkinId'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'
import { createCupDraftPanel } from '@/ui/admin/cupDraftPanel'
import { requireFixture } from '../fixtures/requireFixture'
import { RACE_FILE_INPUT, useRaceCalibrationWorker } from '../fixtures/cupCalibrationWorker'

useRaceCalibrationWorker()

const firebird = {
  kind: 'vehicle-skin', car: 'red', label: 'Firebird', rarity: 'Legendary', id: 'red:firebird',
  revision: 'a'.repeat(64), state: 'published', updatedAt: 1, publishedAt: 2,
} as const

it('loads all pages and pins only published revisions of the featured car in the Cup draft', async () => {
  const second = { ...firebird, revision: 'b'.repeat(64) }
  const client = createRacerClient(async (_, route) => {
    if (route === 'racers') return { items: [] }
    if (route === 'content-studio?kind=vehicle-skin&cursor=more') return { items: [second] }
    if (route !== 'content-studio?kind=vehicle-skin') throw new Error('Unexpected route')
    return { items: [firebird, { ...firebird, state: 'draft', revision: 'c'.repeat(64) }], nextCursor: 'more' }
  })
  const request = vi.fn().mockResolvedValue({ items: [] })
  const panel = createCupDraftPanel(request, () => true, undefined, undefined, { racerClient: client })
  await panel.refresh()
  const skin = requireFixture(panel.element.querySelector<HTMLSelectElement>('[aria-label="Optional extra vehicle skin"]'))
  const car = requireFixture(panel.element.querySelector('select'))
  car.value = 'red'
  car.dispatchEvent(new Event('change'))
  expect([...skin.options].map(item => item.text)).toEqual(['No extra vehicle skin', 'Firebird · aaaaaaaa', 'Firebird · bbbbbbbb'])
  skin.value = studioSkinId(second.id, second.revision)
  skin.dispatchEvent(new Event('change'))
  await panel.refresh()
  expect(skin.value).toBe(studioSkinId(second.id, second.revision))
  for (const field of panel.element.querySelectorAll(RACE_FILE_INPUT)) {
    Object.defineProperty(field, 'files', { value: [{ size: 2, text: async () => '{}' }] })
  }
  panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-preview"]')?.click()
  await vi.waitFor(() => expect(request).toHaveBeenCalledWith({
    action: 'preview', draft: expect.objectContaining({ extraReward: { skinId: skin.value, topRank: 1 } }),
  }))
  car.value = 'green'
  car.dispatchEvent(new Event('change'))
  expect(skin.value).toBe('')
  expect(skin.textContent).not.toContain('Firebird')
  expect(skin.textContent).toContain('Monster Truck')
  expect(skin.textContent).not.toContain('Sleigh')
})
