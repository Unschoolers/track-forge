// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createRaceInspector } from '@/ui/admin/races/raceInspector'
import { raceDetail } from '@/ui/admin/races/raceDetail'
import { decodeRaceDetail } from '@/ui/admin/races/raceEvidence'
import { createPlayersPanel } from '@/ui/admin/playersPanel'

const raceId = '01234567-0123-0123-0123-0123456789ab'
const lookup = { mode: 'name', value: 'Driver Name' } as const
const receipt = { status: 'confirmed', raceId, xp: 120, newStars: 0, car: 'red', mode: 'ghost', difficulty: 'hard',
  course: 'v3:0123456789abcdef', at: 1_800_000_000_000 }
const list = { version: 1, source: 'career-receipts', displayName: 'Driver Name', retentionLimit: 32,
  retainedCount: 1, matchingCount: 1, receipts: [receipt], nextCursor: null, authorization: null }
const objectives = { win: true, hard: true, clean: true, ghost: true, allCars: false }
const detail = { ...receipt, version: 1, source: 'career-receipt', verification: 'authorization-and-sanity-check', totalXp: 2000,
  breakdown: { finish: 25, win: 0, hardWin: 0, cleanFinish: 15, beatPersonalGhost: 80, masteryStars: 0, fullMastery: 0, hourlyWithheld: 20 },
  finish: { playerTime: 20, elapsedMs: 20_000, competitiveWin: false, recoveryFree: true, ghostBeaten: true, personalGhost: false,
    ghostOrigin: 'creator', ghostTime: 30, personalGhostTime: 25, ghostMastery: 'already-mastered', masteryBefore: objectives, masteryAfter: objectives } }

function click(panel: HTMLElement, action: string) {
  const target = panel.querySelector<HTMLButtonElement>(`[data-action="admin-${action}"]`)
  if (!target) throw new Error(`Missing ${action}`)
  target.click()
}
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals() })

it('shows retained receipt and actual reward decision, not a replay verification claim', async () => {
  const request = vi.fn().mockResolvedValueOnce(list).mockResolvedValueOnce(detail)
  const panel = createRaceInspector(request, () => true, lookup)
  document.body.append(panel)
  await vi.waitFor(() => expect(panel.textContent).toContain('+120 XP'))
  expect(request).toHaveBeenCalledWith('list', lookup)
  click(panel, 'race-inspect')
  await vi.waitFor(() => expect(panel.textContent).toContain('Confirmed receipt'))
  expect(request).toHaveBeenLastCalledWith('detail', { ...lookup, raceId })
  click(panel, 'race-tab-1')
  expect(panel.textContent).toContain('Already mastered')
  expect(panel.textContent).toContain('25.000 s')
  expect(panel.textContent).toContain('Hourly XP withheld')
  click(panel, 'race-tab-2')
  expect(panel.textContent).toContain('not replay verified')
  click(panel, 'race-back')
  expect(panel.textContent).toContain('+120 XP')
})

it('keeps missing and legacy evidence distinct and strips unlisted private fields', () => {
  expect(decodeRaceDetail({ version: 1, source: 'career-receipts', status: 'not-recorded' }, raceId)).toEqual({
    status: 'not-recorded', source: 'career-receipts',
  })
  const decoded = decodeRaceDetail({ ...detail, finish: null, breakdown: null, userId: 'private', token: 'secret' }, raceId)
  expect(decoded).toMatchObject({ xp: 120, newStars: 0, finish: null, breakdown: null })
  expect(JSON.stringify(decoded)).not.toContain('secret')
  expect(() => decodeRaceDetail({ ...detail, xp: -1 }, raceId)).toThrow()
  expect(() => decodeRaceDetail(detail, 'wrong')).toThrow()
  expect(() => decodeRaceDetail({ ...detail, totalXp: 10 }, raceId)).toThrow()
  expect(() => decodeRaceDetail({ ...detail, newStars: 6 }, raceId)).toThrow()
})

it('passes original lookup context without exposing the returned account ID', async () => {
  const inspect = vi.fn()
  const request = vi.fn().mockResolvedValue({ displayName: 'Driver Name', id: '12345', progress: {} })
  const panel = createPlayersPanel(request, () => true, inspect)
  const input = panel.querySelector('input')
  if (!input) throw new Error('Missing lookup')
  input.value = lookup.value
  click(panel, 'player-lookup')
  await vi.waitFor(() => expect(panel.textContent).toContain('Inspect races'))
  click(panel, 'player-inspect-races')
  expect(inspect).toHaveBeenCalledWith(lookup)
  expect(panel.textContent).not.toContain('12345')
})

it('gives receipts the full view and keeps filters when the search reopens', async () => {
  const request = vi.fn().mockResolvedValue(list)
  const panel = createRaceInspector(request, () => true)
  document.body.append(panel)
  const search = panel.querySelector<HTMLElement>('.admin-race-lookup')
  const name = panel.querySelector('input')
  const course = panel.querySelector<HTMLInputElement>('[aria-label="Canonical course key"]')
  if (!name || !course || !search) throw new Error('Missing race search')
  name.value = lookup.value
  course.value = receipt.course
  click(panel, 'race-search')
  await vi.waitFor(() => expect(search.hidden).toBe(true))
  expect(request).toHaveBeenCalledWith('list', { ...lookup, course: receipt.course })
  click(panel, 'race-change')
  expect(search.hidden).toBe(false)
  expect(name.value).toBe(lookup.value)
  expect(course.value).toBe(receipt.course)
  click(panel, 'race-change')
  expect(search.hidden).toBe(true)
  expect(request).toHaveBeenCalledOnce()
})

it('announces copy failure and success while keeping private fields out of race evidence', async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const panel = raceDetail(decodeRaceDetail({ ...detail, token: 'private-token' }, raceId))
  click(panel, 'race-tab-4')
  const status = panel.querySelector('[role="status"]')
  click(panel, 'race-copy')
  await vi.waitFor(() => expect(status?.textContent).toContain('Copy failed'))
  click(panel, 'race-copy')
  await vi.waitFor(() => expect(status?.textContent).toContain('Copied sanitized evidence'))
  expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining(raceId))
  expect(writeText).not.toHaveBeenCalledWith(expect.stringContaining('private-token'))
})

it('keeps the player binding while switching to grouped, dated verified evidence', async () => {
  const binding = 'b'.repeat(64)
  const category = { car: 'red', mode: 'time-trial', trackId: 'a'.repeat(64), revision: 'c'.repeat(64), build: 'stock' }
  const request = vi.fn().mockResolvedValueOnce({ ...list, binding }).mockResolvedValueOnce({
    version: 1, source: 'ranked', displayName: lookup.value, binding, limit: 25, more: false,
    rows: [{ ...category, at: 1000, timeMicros: 8_000_000 }, { ...category, at: 2000, timeMicros: 7_000_000 }],
  })
  const panel = createRaceInspector(request, () => true, lookup)
  document.body.append(panel)
  await vi.waitFor(() => expect(panel.textContent).toContain('+120 XP'))
  click(panel, 'race-change')
  const source = panel.querySelector<HTMLSelectElement>('[aria-label="Race evidence source"]')
  if (!source) throw new Error('Missing source selector')
  source.value = 'ranked'
  source.dispatchEvent(new Event('change'))
  click(panel, 'race-search')
  await vi.waitFor(() => expect(panel.textContent).toContain('Current replay-verified personal bests'))
  expect(request).toHaveBeenLastCalledWith('list', { ...lookup, binding, source: 'ranked' })
  const identifiers = panel.querySelector<HTMLDetailsElement>('.admin-verified-keys')
  expect(identifiers?.open).toBe(false)
  expect(identifiers?.textContent).toContain(category.revision)
  expect(panel.querySelector('.admin-verified-result')?.textContent).toContain('Muscle car')
  expect(panel.querySelector('.admin-race-record-line time')?.getAttribute('datetime')).toBe(new Date(2000).toISOString())
  expect(panel.querySelectorAll('.admin-race-record-line')[0]?.textContent).toContain('7.000 s')
  expect(panel.querySelectorAll('.admin-race-record-line')[1]?.textContent).toContain('8.000 s')
})
