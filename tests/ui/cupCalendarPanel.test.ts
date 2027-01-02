// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { createCupSkinChoices } from '@/ui/admin/contentStudio/cupSkinChoices'
import { studioSkinId } from '@/domain/progression/vehicleSkinId'
import { requireFixture } from '../fixtures/requireFixture'
import { expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { planEarlyCupAdvance } from '@/domain/race/cupEarlyAdvance'
import { podiumOutfit } from '@/domain/progression/outfits'
import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { createCupCalendarPanel } from '@/ui/admin/cupCalendarPanel'

const week = WEEKLY_CUP_START + 14
function calendar(): AdminCupCalendar {
  return { currentWeek: week, slots: Array.from({ length: 8 }, (_, index) => {
    const snapshot = weeklyCup(week + index * 7)
    return { admission: index === 0 ? 'locked' : 'automatic',
      configuration: { schemaVersion: 1, source: index === 0 ? 'published' : 'bundled',
        revision: 'a'.repeat(64), snapshot: index === 1 ? { ...snapshot, car: weeklyCup(week).car,
          title: 'Same car Cup', reward: weeklyCup(week).reward, podiumReward: weeklyCup(week).podiumReward } : snapshot } }
  }) }
}

it('shows the locked current event, warns about repeated cars and selects an upcoming draft date', async () => {
  const select = vi.fn()
  const panel = createCupCalendarPanel(async () => calendar(), () => true, select)
  await panel.refresh()
  const cards = panel.element.querySelectorAll('.admin-calendar-slot')
  expect(cards[0]?.hasAttribute('open')).toBe(true)
  expect(cards[1]?.hasAttribute('open')).toBe(false)
  cards[1]?.querySelector('summary')?.click()
  expect(cards[1]?.hasAttribute('open')).toBe(true)
  expect(cards).toHaveLength(8)
  expect(cards[0]?.getAttribute('data-current')).toBe('true')
  expect(cards[1]?.textContent).toContain('Automatic forecast')
  expect(cards[1]?.textContent).toContain('UTC')
  expect(cards[0]?.textContent).toContain('Results locked')
  expect(cards[0]?.querySelector('button')).toBeNull()
  expect(cards[1]?.textContent).toContain('Same featured car as the previous week')
  cards[1]?.querySelector('button')?.click()
  expect(select).toHaveBeenCalledWith(new Date((week + 7) * 86400000).toISOString().slice(0, 10))
  expect(panel.element.querySelector('[data-action="admin-cup-publish"]')).toBeNull()
})

it('clears stale data and displays a failed refresh explicitly', async () => {
  const request = vi.fn(async () => calendar())
  const panel = createCupCalendarPanel(request, () => true, vi.fn())
  await panel.refresh()
  request.mockRejectedValueOnce(new Error('Calendar unavailable'))
  await panel.refresh()
  expect(panel.element.querySelectorAll('.admin-calendar-slot')).toHaveLength(0)
  expect(panel.element.textContent).toContain('Calendar unavailable')
})

it('offers a replacement draft for an unlocked current manifest, never for a legacy current Cup', async () => {
  const select = vi.fn()
  const initial = calendar()
  const request = vi.fn<() => Promise<AdminCupCalendar>>(async () => ({ ...initial, slots: initial.slots.map((slot, index) =>
    index === 0 ? { ...slot, admission: 'open' as const } : slot) }))
  const panel = createCupCalendarPanel(request, () => true, select)
  await panel.refresh()
  const current = panel.element.querySelector('.admin-calendar-slot')
  expect(current?.textContent).toContain('Prepare replacement draft')
  current?.querySelector('button')?.click()
  expect(select).toHaveBeenCalledWith(new Date(week * 86400000).toISOString().slice(0, 10))
  request.mockResolvedValueOnce({ ...initial, slots: initial.slots.map((slot, index) =>
    index === 0 ? { ...slot, admission: 'legacy' as const } : slot) })
  await panel.refresh()
  const refreshed = panel.element.querySelectorAll('.admin-calendar-slot')
  expect(refreshed).toHaveLength(8)
  expect(refreshed[0]?.textContent).toContain('Active legacy event cannot be safely replaced yet.')
  expect(refreshed[0]?.querySelector('button')).toBeNull()
  expect(refreshed[1]?.querySelector('button')).not.toBeNull()
})

it('allows cancellation of a future override only with a confirmed release policy', async () => {
  const initial = calendar()
  const releasePolicy = { github: '4031.1', play: '1250600' }
  const request = vi.fn(async () => ({ ...initial, releasePolicy, slots: initial.slots.map((slot, index) =>
    index === 1 ? { ...slot, admission: 'open' as const, cancelAvailable: true } : slot) }))
  const cancel = vi.fn()
  const confirmation = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  try {
    const panel = createCupCalendarPanel(request, () => true, vi.fn(), cancel)
    await panel.refresh()
    expect(panel.element.querySelectorAll('[data-action="admin-cup-cancel"]')).toHaveLength(1)
    const action = panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-cancel"]')
    action?.click()
    expect(cancel).not.toHaveBeenCalled()
    action?.click()
    const revision = initial.slots[1]?.configuration.revision
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledWith({ action: 'cancel-scheduled', week: week + 7, revision,
      confirmed: revision, releasePolicy, releaseVerified: true }))
  } finally { confirmation.mockRestore() }
})

function openRotationDialog(panel: HTMLElement): HTMLDialogElement {
  const dialog = requireFixture(panel.querySelector('dialog'))
  // jsdom does not implement the browser's modal top layer.
  dialog.showModal = () => dialog.setAttribute('open', '')
  dialog.close = () => dialog.removeAttribute('open')
  requireFixture(panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-initialize"]')).click()
  return dialog
}

it('initializes the exact next automatic forecast only after explicit release confirmation', async () => {
  const initial = calendar()
  const releasePolicy = { github: '4031.1', play: '1250600' }
  const mutate = vi.fn()
  const panel = createCupCalendarPanel(async () => ({ ...initial, releasePolicy }), () => true, vi.fn(), mutate)
  await panel.refresh()
  const action = requireFixture(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-initialize"]'))
  expect(action.classList.contains('button-danger')).toBe(true)
  expect(panel.element.querySelector('details.admin-calendar-operations')?.hasAttribute('open')).toBe(false)
  const dialog = openRotationDialog(panel.element)
  expect(dialog.open).toBe(true)
  expect(dialog.textContent).toContain('4031.1')
  expect(dialog.textContent).toContain('1250600')
  expect(mutate).not.toHaveBeenCalled()
  requireFixture(dialog.querySelector<HTMLButtonElement>('[data-action="admin-cup-initialize-back"]')).click()
  expect(dialog.open).toBe(false)
  expect(mutate).not.toHaveBeenCalled()
  action.click()
  const confirm = requireFixture(dialog.querySelector<HTMLButtonElement>('[data-action="admin-cup-initialize-confirm"]'))
  confirm.click()
  confirm.click()
  expect(mutate).toHaveBeenCalledTimes(1)
  expect(mutate).toHaveBeenCalledWith({ action: 'initialize-automatic', week: week + 7,
    confirmed: initial.slots[1]?.configuration.revision, releasePolicy, releaseVerified: true })
})

it('offers automatic initialization with an unreleased Play channel and rejects a stale dialog', async () => {
  const initial = calendar()
  const releasePolicy = { github: '4040.1', play: null }
  const mutate = vi.fn()
  const panel = createCupCalendarPanel(async () => ({ ...initial, releasePolicy }), () => true, vi.fn(), mutate)
  await panel.refresh()
  const stale = openRotationDialog(panel.element)
  expect(stale.textContent).toContain('Google Play not released')
  await panel.refresh()
  requireFixture(stale.querySelector<HTMLButtonElement>('[data-action="admin-cup-initialize-confirm"]')).click()
  expect(mutate).not.toHaveBeenCalled()
  const dialog = openRotationDialog(panel.element)
  requireFixture(dialog.querySelector<HTMLButtonElement>('[data-action="admin-cup-initialize-confirm"]')).click()
  expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ action: 'initialize-automatic', releasePolicy, releaseVerified: true }))
})

it('reviews the actual next Cup and confirms exactly its revisions before advancing', async () => {
  const initial = calendar(), releasePolicy = { github: '4050.1', play: null }
  const previous = requireFixture(initial.slots[0]).configuration, next = requireFixture(initial.slots[1]).configuration
  const plan = requireFixture(planEarlyCupAdvance(previous, next, previous.snapshot.startsAt + 86400000))
  const preview = { plan, previousTitle: previous.snapshot.title, nextTitle: next.snapshot.title,
    rewards: 'normal-podium', ready: true, releasePolicy }
  const advance = vi.fn(async (body?: Record<string, unknown>) => body ? plan : preview)
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  const panel = createCupCalendarPanel(async () => ({ ...initial, releasePolicy, slots: initial.slots.map((slot, i) =>
    i === 1 ? { ...slot, admission: 'open' as const } : slot) }), () => true, vi.fn(), vi.fn(), { advance })
  document.body.append(panel.element)
  try {
    await panel.refresh()
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-advance-review"]')?.click()
    await vi.waitFor(() => expect(panel.element.querySelector('[data-action="admin-cup-advance-confirm"]')).not.toBeNull())
    expect(panel.element.textContent).toContain('retains its original end')
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-advance-confirm"]')?.click()
    await vi.waitFor(() => expect(advance).toHaveBeenCalledWith({ action: 'advance', confirmed: true, week,
      previousRevision: plan.previous.revision, nextRevision: plan.next.revision, releasePolicy, releaseVerified: true }))
    await vi.waitFor(() => expect(panel.element.textContent).toContain('is active'))
  } finally { panel.element.remove(); confirm.mockRestore() }
})

it('allows a title correction even when published results are locked', async () => {
  const initial = calendar()
  const slot = requireFixture(initial.slots[0])
  const apply = vi.fn()
  const confirmation = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  try {
    const panel = createCupCalendarPanel(async () => initial, () => true, vi.fn(), apply)
    await panel.refresh()
    const card = requireFixture(panel.element.querySelector('.admin-calendar-slot'))
    const input = requireFixture(card.querySelector('input'))
    const save = requireFixture(card.querySelector<HTMLButtonElement>('[data-action="admin-cup-rename"]'))
    expect(save.disabled).toBe(true)
    input.value = 'Corrected Cup'
    input.dispatchEvent(new Event('input'))
    expect(save.disabled).toBe(false)
    save.click()
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith({ action: 'rename-published', week, revision: slot.configuration.revision,
      expectedTitle: slot.configuration.snapshot.title, title: 'Corrected Cup' }))
  } finally { confirmation.mockRestore() }
})

it('offers the already advanced active Cup a new end date without another cancellation', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const initial = calendar()
  const active = requireFixture(initial.slots[0]).configuration
  const start = active.snapshot.startsAt - 3 * 86400000
  vi.setSystemTime(start + 1000)
  const releasePolicy = { github: '4060.1', play: null }
  const next = requireFixture(initial.slots[1])
  const request = vi.fn(async () => ({ week, revision: active.revision, endsAt: active.snapshot.startsAt }))
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  try {
    const panel = createCupCalendarPanel(async () => ({ ...initial, endEditAvailable: true, endEditPolicy: releasePolicy,
      slots: [{ admission: 'locked', configuration: { ...active, effectiveWindow: { startsAt: start, endsAt: active.snapshot.endsAt } } },
        { ...next, admission: 'open', configuration: { ...next.configuration, source: 'published' } }, ...initial.slots.slice(2)] }), () => true, vi.fn(), vi.fn(), { advance: request })
    await panel.refresh()
    const save = requireFixture(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-edit-end"]'))
    expect(save.disabled).toBe(false)
    save.click()
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ action: 'edit-end-date', confirmed: true, week, revision: active.revision,
      expectedEnd: active.snapshot.endsAt, endsAt: active.snapshot.startsAt, releasePolicy, releaseVerified: true }))
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Future calendar shifted.'))
  } finally { confirm.mockRestore(); vi.useRealTimers() }
})

it('marks unpublished forecasts without exposing automatic initialization, rename or advance', async () => {
  const initial = calendar()
  const select = vi.fn(), mutate = vi.fn(), advance = vi.fn()
  const panel = createCupCalendarPanel(async () => ({ ...initial, releasePolicy: { github: '4060.1', play: null },
    slots: initial.slots.map((slot, index) => index ? { ...slot, admission: 'unpublished' as const } : slot) }),
    () => true, select, mutate, { advance })
  await panel.refresh()
  const next = requireFixture(panel.element.querySelectorAll('.admin-calendar-slot')[1])
  expect(next.textContent).toContain('Awaiting publication')
  expect(next.textContent).toContain('Forecast only')
  expect(next.textContent).toContain('Auto-scheduling starts five minutes before the Cup')
  expect(next.textContent).toContain('three Classic or Curated tracks, the featured car and standard rewards')
  expect(next.querySelector('[data-action="admin-cup-rename"]')).toBeNull()
  expect(panel.element.querySelector('[data-action="admin-cup-initialize"]')).toBeNull()
  expect(panel.element.querySelector('[data-action="admin-cup-advance-review"]')).toBeNull()
  next.querySelector<HTMLButtonElement>('[data-action="admin-cup-calendar-draft"]')?.click()
  expect(select).toHaveBeenCalledWith(new Date((week + 7) * 86400000).toISOString().slice(0, 10))
  expect(mutate).not.toHaveBeenCalled()
})

it('keeps the current unpublished Cup distinct from future scheduling forecasts', async () => {
  const initial = calendar()
  const panel = createCupCalendarPanel(async () => ({ ...initial,
    slots: initial.slots.map(slot => ({ ...slot, admission: 'unpublished' as const })) }), () => true, vi.fn())
  await panel.refresh()
  const current = requireFixture(panel.element.querySelector('.admin-calendar-slot'))
  expect(current.textContent).toContain('Awaiting publication')
  expect(current.textContent).toContain('Forecast only. Competition is not published.')
  expect(current.textContent).not.toContain('Auto-scheduling')
  expect(current.querySelector('[data-action="admin-cup-calendar-draft"]')).toBeNull()
})

it('edits a scheduled prize only after confirmation and preserves the revision', async () => {
  const initial = calendar()
  const next = requireFixture(initial.slots[1])
  const snapshot = { ...next.configuration.snapshot, car: 'green' as const, reward: 'green:world-cup-racer', podiumReward: podiumOutfit('green'), extraReward: undefined }
  const configuration = { ...next.configuration, source: 'published' as const, snapshot }
  const mutate = vi.fn()
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  try {
    const panel = createCupCalendarPanel(async () => ({ ...initial, slots: initial.slots.map((slot, index) =>
      index === 1 ? { ...slot, configuration, admission: 'open' as const, rewardEditAvailable: true } : slot) }), () => true, vi.fn(), mutate)
    await panel.refresh()
    const skin = requireFixture(panel.element.querySelector<HTMLSelectElement>('[aria-label="Optional extra vehicle skin"]'))
    const save = requireFixture(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-edit-reward"]'))
    expect(save.disabled).toBe(true)
    skin.value = 'green:monster-truck'
    skin.dispatchEvent(new Event('change'))
    save.click()
    expect(mutate).not.toHaveBeenCalled()
    save.click()
    await vi.waitFor(() => expect(mutate).toHaveBeenCalledWith({ action: 'edit-podium-reward', week: snapshot.week, revision: configuration.revision,
      expectedReward: null, reward: { skinId: 'green:monster-truck', topRank: 3 }, confirmed: true }))
  } finally { confirm.mockRestore() }
})

it('edits the racer only for an eligible future Cup with a confirmed revision', async () => {
  const initial = calendar(), revision = 'b'.repeat(64)
  const racer = { definition: { id: 'nova', label: 'Nova', avatar: { car: 'blue' as const, rarity: 'Common' as const }, cards: { Common: { id: 'card', revision } } }, revision, state: 'published' as const, updatedAt: 1 }
  const request = async () => ({ ...initial, slots: initial.slots.map((slot, index) => index === 1 ? { ...slot, admission: 'open' as const, racerEditAvailable: true, racerReward: { id: 'other', label: 'Other', revision, avatar: { car: 'red' as const, rarity: 'Common' as const } } } : slot) })
  const apply = vi.fn()
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  try {
    const panel = createCupCalendarPanel(request, () => true, vi.fn(), apply, { racerClient: { listRacers: async () => [racer] } })
    await panel.refresh()
    expect(panel.element.textContent).toContain('Other racer cards')
    panel.element.querySelector<HTMLElement>('.admin-calendar-racer-editor > summary')?.click()
    const select = panel.element.querySelector<HTMLSelectElement>('.admin-calendar-racer-editor select')
    if (!select) throw new Error('Missing racer selector')
    await vi.waitFor(() => expect(select.options).toHaveLength(3))
    select.value = `nova:${revision}`
    select.dispatchEvent(new Event('change'))
    const save = requireFixture(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-edit-racer"]'))
    await vi.waitFor(() => expect(save.disabled).toBe(false))
    save.click()
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith({ action: 'edit-racer-reward', week: week + 7, revision: 'a'.repeat(64), confirmed: true, expectedRacer: { id: 'other', label: 'Other', revision, avatar: { car: 'red', rarity: 'Common' } },
      racerReward: { id: 'nova', label: 'Nova', avatar: racer.definition.avatar, revision } }))
  } finally { confirm.mockRestore() }
})

it('changes a scheduled Red Cup to the selected published skin revision', async () => {
  const initial = calendar()
  const next = requireFixture(initial.slots[1])
  const snapshot = { ...next.configuration.snapshot, car: 'red' as const, reward: 'red:world-cup-racer', podiumReward: podiumOutfit('red'), extraReward: undefined }
  const configuration = { ...next.configuration, source: 'published' as const, snapshot }
  const firebird = { id: 'red:firebird', kind: 'vehicle-skin', car: 'red', updatedAt: 1, label: 'Firebird', rarity: 'Legendary', state: 'published', publishedAt: 2, revision: 'c'.repeat(64) } as const
  const skins = createCupSkinChoices({ listAssets: async () => [firebird] })
  await skins.refresh()
  const apply = vi.fn()
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  try {
    const panel = createCupCalendarPanel(async () => ({ ...initial, slots: initial.slots.map((slot, index) =>
      index === 1 ? { ...slot, configuration, admission: 'open' as const, rewardEditAvailable: true } : slot) }), () => true, vi.fn(), apply, { skins })
    await panel.refresh()
    const skin = requireFixture(panel.element.querySelector<HTMLSelectElement>('[aria-label="Optional extra vehicle skin"]'))
    const skinId = studioSkinId(firebird.id, firebird.revision)
    skin.value = skinId
    skin.dispatchEvent(new Event('change'))
    requireFixture(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-edit-reward"]')).click()
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith(expect.objectContaining({ expectedReward: null, reward: { skinId, topRank: 3 } })))
  } finally { confirm.mockRestore() }
})

it('shows the pinned driver, effective local dates and stable season week before expanding a Cup', async () => {
  const currentWeek = 20815
  const shift = 7 * 86400000
  const slots = Array.from({ length: 8 }, (_, index) => {
    const snapshot = weeklyCup(currentWeek + index * 7)
    const effectiveWindow = { startsAt: snapshot.startsAt - shift, endsAt: snapshot.endsAt - shift }
    const racerReward = { id: 'precision', label: 'Precision Driver', revision: 'e'.repeat(64), avatar: { car: 'red', rarity: 'Common' } }
    return { admission: index === 0 ? 'locked' : index === 1 ? 'open' : 'unpublished',
      ...(index === 1 ? { racerReward } : {}),
      configuration: { snapshot, schemaVersion: 1, source: index < 2 ? 'published' : 'bundled',
        revision: 'f'.repeat(64), displayTitle: index === 1 ? 'Midnight Run' : snapshot.title,
        effectiveWindow, calendarAdjusted: true } }
  })
  const panel = createCupCalendarPanel(async () => ({ currentWeek, slots }), () => true, vi.fn())
  await panel.refresh()
  const cards = panel.element.querySelectorAll<HTMLDetailsElement>('.admin-calendar-slot')
  const next = requireFixture(cards[1])
  const heading = requireFixture(next.querySelector('summary'))
  expect(next.open).toBe(false)
  expect(heading.textContent).toContain('Winter Legends · Week 2 of 4')
  expect(heading.textContent).toContain('Midnight Run')
  expect(heading.textContent).toContain('Scheduled')
  expect(heading.textContent).toContain('Precision Driver')
  expect(heading.querySelector('.admin-schedule-portrait img')?.getAttribute('alt')).toContain('Precision Driver')
  const { startsAt, endsAt } = requireFixture(slots[1]).configuration.effectiveWindow
  const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
  expect(heading.textContent).toContain(`${dates.format(startsAt)} – ${dates.format(endsAt)}`)
  expect(cards[0]?.querySelector('summary')?.textContent).toContain('Week 1 of 4')
  expect(cards[2]?.querySelector('summary')?.textContent).toContain('Unpublished')
  expect(cards[4]?.querySelector('summary')?.textContent).toContain('No season assigned')
  expect(panel.element.querySelector('h2')?.textContent).toBe('1 live · 1 scheduled · 6 forecasts')
})

it('focuses one Cup, retains the selected week on refresh and supports the full schedule', async () => {
  const panel = createCupCalendarPanel(async () => calendar(), () => true, vi.fn())
  await panel.refresh()
  const visible = () => panel.element.querySelectorAll<HTMLDetailsElement>('.admin-calendar-slot:not([hidden])')
  expect(visible()).toHaveLength(1)
  const controls = panel.element.querySelectorAll<HTMLButtonElement>('[data-action="admin-cup-week"]')
  expect(controls).toHaveLength(8)
  requireFixture(controls[1]).click()
  expect(visible()[0]?.open).toBe(true)
  expect(visible()[0]?.textContent).toContain('Same car Cup')
  await panel.refresh()
  expect(visible()[0]?.dataset.week).toBe(String(week + 7))
  requireFixture(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-all-weeks"]')).click()
  expect(visible()).toHaveLength(8)
  const target = requireFixture(visible()[3])
  target.scrollIntoView = vi.fn()
  panel.revealWeek(week + 21)
  expect(Array.from(visible())).toEqual([target])
  expect(target.open).toBe(true)
})
