// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { expect, it, vi } from 'vitest'
import type { StudioRecord } from '@/domain/contentStudio/catalog'
import { racerRef, type AssetRef, type RacerRecord, type RacerRef } from '@/domain/contentStudio/racers'
import { decodeAdminCupCalendar, type AdminCupCalendar, type AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { createCupCalendarPanel } from '@/ui/admin/cupCalendarPanel'
import { createCupDraftPanel } from '@/ui/admin/cupDraftPanel'
import { requireFixture } from '../fixtures/requireFixture'

const week = WEEKLY_CUP_START + 14
const revision = 'a'.repeat(64)
const pinned: RacerRef = { id: 'champion', label: 'Champion', revision: 'b'.repeat(64), avatar: { starterId: 'starter:champion' } }
const blue: AssetRef = { id: 'racer-card:champion-blue', revision: 'c'.repeat(64) }
const original: AssetRef = { id: 'racer-card:champion-original', revision: 'd'.repeat(64) }
const latest: RacerRecord = { definition: { id: 'champion', label: 'Champion', avatar: { car: 'blue', rarity: 'Common' },
  avatarVariants: { Legendary: { car: 'blue', rarity: 'Legendary' } }, cards: { Common: { car: 'blue', rarity: 'Common' }, Legendary: blue } },
revision: 'e'.repeat(64), state: 'published', updatedAt: 2 }
const old: RacerRecord = { definition: { ...latest.definition, avatar: pinned.avatar, cards: { ...latest.definition.cards, Legendary: original } },
  revision: 'f'.repeat(64), state: 'published', updatedAt: 1 }
const catalog = [latest, old]

function slot(cupWeek = week, extra: Partial<AdminCupCalendarSlot> = {}): AdminCupCalendarSlot {
  return { admission: cupWeek === week ? 'locked' : 'closed',
    configuration: { schemaVersion: 1, source: 'published', revision, snapshot: weeklyCup(cupWeek) },
    racerEditAvailable: true, ...extra }
}

function calendar(active = slot(), previousSlot?: AdminCupCalendarSlot): AdminCupCalendar {
  return { currentWeek: week, slots: [active, ...Array.from({ length: 7 }, (_, index) => ({
    admission: 'automatic' as const, configuration: { schemaVersion: 1 as const, source: 'bundled' as const,
      revision, snapshot: weeklyCup(week + (index + 1) * 7) },
  }))], ...(previousSlot ? { previousSlot } : {}) }
}

function asset(ref: AssetRef): StudioRecord {
  return { content: { id: ref.id, kind: 'racer-card', rarity: 'Legendary', car: 'blue', label: ref.id === blue.id ? 'Blue Santa' : 'Original',
    artwork: { type: 'upload', dataUrl: 'data:image/png;base64,AA==', width: 1, height: 1 } }, revision: ref.revision, state: 'draft', updatedAt: 1 }
}

function client() {
  return { listRacers: vi.fn(async () => catalog), readRacer: vi.fn(async () => ({ ...old, revision: pinned.revision })),
    readAsset: vi.fn(async (ref: AssetRef) => asset(ref)) }
}

async function openEditor(card: HTMLElement) {
  const editor = requireFixture(card.querySelector('.admin-calendar-racer-editor'))
  requireFixture(editor.querySelector('summary')).click()
  const select = requireFixture(editor.querySelector('select'))
  const save = requireFixture(editor.querySelector<HTMLButtonElement>('[data-action="admin-cup-edit-racer"]'))
  await vi.waitFor(() => expect(select.disabled).toBe(false))
  return { editor, select, save }
}

function choose(select: HTMLSelectElement, key: string) {
  select.value = key
  select.dispatchEvent(new Event('change'))
}

it('replaces the active full reward after comparing the pinned and selected Legendary art IDs', async () => {
  const apply = vi.fn()
  const racerClient = client()
  const active = slot(week, { racerReward: pinned, legendaryArtworkEditAvailable: true, rewardEditAvailable: true })
  const panel = createCupCalendarPanel(async () => calendar(active), () => true, vi.fn(), apply, { racerClient })
  await panel.refresh()
  const card = requireFixture(panel.element.querySelector<HTMLElement>('[data-current="true"]'))
  expect(card.querySelector('[data-action="admin-cup-replace-legendary"]')).not.toBeNull()
  expect(card.querySelector('[data-action="admin-cup-edit-reward"]')).toBeNull()
  expect(racerClient.listRacers).not.toHaveBeenCalled()
  const { select, save, editor } = await openEditor(card)
  expect(select.selectedOptions[0]?.text).toContain('Racer ID champion · Version bbbbbbbb')
  expect(save.disabled).toBe(true)
  await vi.waitFor(() => expect(editor.textContent).toContain('Original · Art ID dddddddd'))
  expect(racerClient.readRacer).toHaveBeenCalledExactlyOnceWith(pinned)
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  try {
    choose(select, `${latest.definition.id}:${latest.revision}`)
    await vi.waitFor(() => expect(editor.textContent).toContain('Blue Santa · Art ID cccccccc'))
    await vi.waitFor(() => expect(save.disabled).toBe(false))
    expect(editor.textContent).toContain('Selected: Racer ID champion · Version eeeeeeee')
    expect(editor.textContent).toContain('Current: Racer ID champion · Version bbbbbbbb · Art ID dddddddd')
    save.click()
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Art ID cccccccc'), expect.any(String))
    expect(apply).not.toHaveBeenCalled()
    choose(select, `${pinned.id}:${pinned.revision}`)
    expect(save.disabled).toBe(true)
    choose(select, `${latest.definition.id}:${latest.revision}`)
    await vi.waitFor(() => expect(save.disabled).toBe(false))
    save.click()
    await vi.waitFor(() => expect(apply).toHaveBeenCalledExactlyOnceWith({ action: 'edit-racer-reward', week, revision, expectedRacer: pinned,
      racerReward: racerRef(latest), confirmed: true }))
  } finally { confirm.mockRestore() }
})

it('assigns a published racer on the most recently finished Cup with a default reward', async () => {
  const apply = vi.fn()
  const previous = slot(week - 7)
  const panel = createCupCalendarPanel(async () => calendar(slot(week, { racerEditAvailable: false }), previous),
    () => true, vi.fn(), apply, { racerClient: client() })
  await panel.refresh()
  const card = requireFixture(panel.element.querySelector<HTMLDetailsElement>('.admin-calendar-previous > details'))
  card.open = true
  const { editor, select, save } = await openEditor(card)
  expect(select.selectedOptions[0]?.text).toBe('Use featured vehicle racer')
  await vi.waitFor(() => expect(editor.querySelector('img[alt="Bundled Legendary"]')).not.toBeNull())
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  try {
    choose(select, `${latest.definition.id}:${latest.revision}`)
    await vi.waitFor(() => expect(save.disabled).toBe(false))
    save.click()
    await vi.waitFor(() => expect(apply).toHaveBeenCalledExactlyOnceWith({ action: 'edit-racer-reward', week: week - 7, revision,
      expectedRacer: null, racerReward: racerRef(latest), confirmed: true }))
  } finally { confirm.mockRestore() }
})

it('clears the full racer reward back to default and verifies a null server acknowledgement', async () => {
  const request = vi.fn(async (body?: Record<string, unknown>) => body ? { week, revision, racerReward: null } : { items: [] })
  const readCalendar = vi.fn().mockResolvedValueOnce(calendar(slot(week, { racerReward: pinned }))).mockResolvedValueOnce(calendar())
  const panel = createCupDraftPanel(request, () => true, readCalendar, undefined, { racerClient: client() })
  await panel.refresh()
  const { select, save } = await openEditor(panel.element)
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  try {
    choose(select, '')
    await vi.waitFor(() => expect(save.disabled).toBe(false))
    save.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Cup now uses the featured vehicle racer.'))
    expect(request).toHaveBeenLastCalledWith({ action: 'edit-racer-reward', week, revision, expectedRacer: pinned,
      racerReward: null, confirmed: true })
    expect(readCalendar).toHaveBeenCalledTimes(2)
  } finally { confirm.mockRestore() }
})

it('explains the distribution lock for a default racer and rejects contradictory calendar state', async () => {
  const reason = 'Placement reward distribution has started.'
  const locked = slot(week, { racerEditAvailable: false, racerEditUnavailableReason: reason })
  const racerClient = client()
  const panel = createCupCalendarPanel(async () => calendar(locked), () => true, vi.fn(), vi.fn(), { racerClient })
  await panel.refresh()
  const control = requireFixture(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-edit-racer-locked"]'))
  expect(control.disabled).toBe(true)
  expect(control.parentElement?.textContent).toContain(reason)
  expect(panel.element.querySelector('.admin-calendar-racer-editor')).toBeNull()
  expect(racerClient.listRacers).not.toHaveBeenCalled()
  expect(decodeAdminCupCalendar(calendar({ ...locked, racerEditAvailable: true }))).toBeUndefined()
})
