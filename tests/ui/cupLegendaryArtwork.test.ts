// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { StudioRecord, StudioSummary } from '@/domain/contentStudio/catalog'
import type { AssetRef, RacerRecord, RacerRef } from '@/domain/contentStudio/racers'
import type { AdminCupCalendar, AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { createCupCalendarPanel } from '@/ui/admin/cupCalendarPanel'
import { createCupDraftPanel } from '@/ui/admin/cupDraftPanel'
import { requireFixture } from '../fixtures/requireFixture'

const week = WEEKLY_CUP_START + 14
const revision = 'a'.repeat(64)
const racer: RacerRef = { id: 'champion', label: 'Champion', avatar: { starterId: 'starter:champion' }, revision: 'b'.repeat(64) }
const current: AssetRef = { id: 'racer-card:champion-legendary', revision: 'c'.repeat(64) }
const replacement: AssetRef = { id: 'racer-card:blue-santa', revision: 'd'.repeat(64) }
const candidate: StudioSummary = { ...replacement, label: 'Blue Santa', kind: 'racer-card', car: 'blue', rarity: 'Legendary', state: 'draft', updatedAt: 1 }
const assigned: RacerRecord = { definition: { ...racer, cards: { Common: { car: 'blue', rarity: 'Common' }, Legendary: current } },
  revision: racer.revision, state: 'published', updatedAt: 1 }
const source: RacerRecord = { definition: { ...assigned.definition, cards: { ...assigned.definition.cards, Legendary: replacement } },
  revision: 'e'.repeat(64), state: 'draft', updatedAt: 2 }

function slot(cupWeek: number, eligible: boolean): AdminCupCalendarSlot {
  return { admission: 'locked', configuration: { schemaVersion: 1, source: 'published', revision, snapshot: weeklyCup(cupWeek) },
    racerReward: racer, legendaryArtworkEditAvailable: eligible, rewardEditAvailable: true, racerEditAvailable: true }
}

function calendar(active: AdminCupCalendarSlot = slot(week, true), previousSlot?: AdminCupCalendarSlot): AdminCupCalendar {
  return { currentWeek: week, slots: [active, ...Array.from({ length: 7 }, (_, index) => ({
    admission: 'automatic' as const, configuration: { schemaVersion: 1 as const, source: 'bundled' as const, revision,
      snapshot: weeklyCup(week + (index + 1) * 7) },
  }))], ...(previousSlot ? { previousSlot } : {}) }
}

function artworkClient() {
  const relatedCurrent: StudioSummary = { ...candidate, ...current, label: 'Current Champion' }
  const other = { ...candidate, id: 'racer-card:other-legendary', label: 'Different racer' }
  const common = { ...candidate, id: current.id, rarity: 'Common' as const, revision: 'f'.repeat(64), label: 'Common artwork' }
  return {
    listAssets: vi.fn(async () => [relatedCurrent, candidate, other, common]),
    listRacers: vi.fn(async () => [source]),
    readRacer: vi.fn(async () => assigned),
    readAsset: vi.fn(async (ref: AssetRef): Promise<StudioRecord> => {
      const summary = ref.id === current.id ? relatedCurrent : candidate
      return { content: { ...summary, artwork: { type: 'upload', dataUrl: 'data:image/png;base64,AA==', width: 1, height: 1 } },
        revision: ref.revision, state: 'draft', updatedAt: 1 }
    }),
  }
}

function openEditor(panel: HTMLElement) {
  const dialog = requireFixture(panel.querySelector<HTMLDialogElement>('.admin-legendary-dialog'))
  dialog.showModal = () => dialog.setAttribute('open', '')
  dialog.close = () => dialog.removeAttribute('open')
  requireFixture(panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-replace-legendary"]:enabled')).click()
  const select = requireFixture(dialog.querySelector('select'))
  const confirm = requireFixture(dialog.querySelector<HTMLButtonElement>('[data-action="admin-cup-artwork-confirm"]'))
  return { dialog, select, confirm }
}

function choose(select: HTMLSelectElement) {
  select.value = `${replacement.id}@${replacement.revision}`
  select.dispatchEvent(new Event('change'))
}

it('previews the actual assigned revision and requires confirmation of a saved Legendary revision for the same racer', async () => {
  const artwork = artworkClient()
  const apply = vi.fn()
  const panel = createCupCalendarPanel(async () => calendar(), () => true, vi.fn(), apply, { artworkClient: artwork, racerClient: artwork })
  await panel.refresh()
  expect(artwork.readAsset).not.toHaveBeenCalled()
  const { dialog, select, confirm } = openEditor(panel.element)
  expect(confirm.disabled).toBe(true)
  await vi.waitFor(() => expect(select.options).toHaveLength(2))
  expect(dialog.querySelector('img[alt="Current Champion"]')).not.toBeNull()
  expect(select.options[1]?.textContent).toContain('Blue Santa')
  expect(dialog.textContent).toContain('reward ownership and standings stay the same')
  choose(select)
  await vi.waitFor(() => expect(confirm.disabled).toBe(false))
  expect(dialog.querySelector('img[alt="Blue Santa"]')).not.toBeNull()
  expect(apply).not.toHaveBeenCalled()
  confirm.click()
  expect(apply).toHaveBeenCalledExactlyOnceWith({ action: 'replace-legendary-artwork', confirmed: true,
    week, revision, expectedRacer: racer, artwork: replacement, sourceRacerRevision: source.revision })
  expect(panel.element.querySelector('[data-action="admin-cup-edit-racer"]')).toBeNull()
  expect(panel.element.querySelector('[data-action="admin-cup-edit-reward"]')).toBeNull()
})

it('explains the distribution lock on the previous Cup without opening its editor or loading artwork', async () => {
  const artwork = artworkClient()
  const previous = { ...slot(week - 7, false), admission: 'closed' as const,
    legendaryArtworkEditUnavailableReason: 'Legendary artwork is locked because rewards were distributed.' }
  const panel = createCupCalendarPanel(async () => calendar(slot(week, false), previous), () => true, vi.fn(), vi.fn(),
    { artworkClient: artwork })
  await panel.refresh()
  const area = requireFixture(panel.element.querySelector('.admin-calendar-previous'))
  const action = requireFixture(area.querySelector<HTMLButtonElement>('[data-action="admin-cup-replace-legendary"]'))
  expect(action.disabled).toBe(true)
  expect(area.textContent).toContain('rewards were distributed')
  expect(area.querySelector('dialog')).toBeNull()
  expect(artwork.listAssets).not.toHaveBeenCalled()
})

it('rejects an unrelated server acknowledgement and refreshes the calendar for another review', async () => {
  const request = vi.fn(async (body?: Record<string, unknown>) => body
    ? { week, revision, racerReward: { ...racer, id: 'other', revision: source.revision } }
    : { items: [] })
  const readCalendar = vi.fn(async () => calendar())
  const panel = createCupDraftPanel(request, () => true, readCalendar, undefined, { racerClient: artworkClient() })
  await panel.refresh()
  const { select, confirm } = openEditor(panel.element)
  await vi.waitFor(() => expect(select.options).toHaveLength(2))
  choose(select)
  await vi.waitFor(() => expect(confirm.disabled).toBe(false))
  confirm.click()
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Legendary artwork update could not be verified'))
  expect(readCalendar).toHaveBeenCalledTimes(2)
})
