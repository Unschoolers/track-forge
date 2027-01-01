// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { emptyLineQuality } from '@/domain/race/lineQuality'
import { sprint } from '@/domain/race/driftLayouts'
import { LINEUP_CUP_SCORING, MIXED_CUP_SCORING } from '@/domain/race/mixedCup'
import { createCupRoundEditor } from '@/ui/admin/cupRoundEditor'
import { createCupCalibration } from '@/ui/admin/cupMixedCalibration'
import { createOfficialCupResults } from '@/ui/modals/officialCupResults'
import { decodeCupSummary } from '@/ui/admin/cupDraftPanel'
import { decodeCupPublicationPreview } from '@/ui/admin/cupPublicationPreview'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'

afterEach(() => { vi.unstubAllGlobals() })

function click(root: HTMLElement, action: string) {
  root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
}

const calibration = { driftSeconds: 38, driftPoints: 600, raceMicros: 42_000_000 }
const settings = { laps: 1, weather: 'clear', lighting: 'day' } as const
const roundSettings = [settings, settings]
const draftId = 'a'.repeat(64)
const draft = { id: draftId, definition: { title: 'Mixed', car: 'yellow', scoring: MIXED_CUP_SCORING, calibration,
  id: 'mixed', date: '2027-01-04', roundSettings }, tracks: ['Course', 'Skids'].map(name => ({ name, revision: draftId })) }

it('imports a custom Drift clock, keeps the Race selection and restores both frozen rounds', async () => {
  const editor = createCupRoundEditor(vi.fn(), vi.fn())
  editor.loadFrozen(['race'], ['Course'], [settings])
  expect(editor.root.textContent).not.toContain('Cup format')
  click(editor.root, 'admin-cup-add-round')
  expect(editor.validate()).toMatch(/track/)
  const file = editor.root.querySelector<HTMLInputElement>('[aria-label="Import Drift course"]')
  if (!file) throw new Error('Missing Drift import')
  const source = { name: 'Skids', layout: { ...sprint, seconds: 38 }, calibration: { driftPoints: 4000 } }
  Object.defineProperty(file, 'files', { value: [{ size: 2000, text: async () => JSON.stringify(source) }] })
  file.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(editor.validate()).toBeUndefined())
  const driftRound = editor.root.querySelectorAll('.admin-cup-round-card')[1]
  const lighting = driftRound?.querySelector<HTMLSelectElement>('[aria-label="Lighting"]')
  const weather = driftRound?.querySelector<HTMLSelectElement>('[aria-label="Weather"]')
  const laps = driftRound?.querySelector<HTMLSelectElement>('[aria-label="Laps"]')
  if (!lighting || !weather || !laps) throw new Error('Missing Drift conditions')
  expect(laps.disabled).toBe(true)
  expect(laps.closest('label')?.hidden).toBe(true)
  expect(lighting.disabled).toBe(false)
  expect(weather.disabled).toBe(false)
  lighting.value = 'night'
  lighting.dispatchEvent(new Event('change'))
  weather.value = 'thunderstorm'
  weather.dispatchEvent(new Event('change'))
  const rounds = await editor.read()
  const configured = [settings, { ...settings, lighting: 'night', weather: 'thunderstorm' }] as const
  expect(rounds.roundTimers).toEqual([null, 38])
  expect(rounds.roundSettings).toEqual(configured)
  expect(rounds.tracks[0]).toBe('race')
  expect(rounds.tracks[1]).toContain('Skids')
  expect(rounds.tracks[1]).not.toContain('driftPoints')
  editor.loadFrozen(rounds.tracks, ['Course', 'Skids'], configured, calibration)
  expect(await editor.read()).toEqual(rounds)
  click(editor.root, 'admin-cup-round-up-1')
  expect((await editor.read()).roundTimers).toEqual([38, null])
  expect((await editor.read()).roundSettings).toEqual([...configured].reverse())
  click(editor.root, 'admin-cup-round-remove-0')
  expect((await editor.read()).tracks).toEqual(['race'])
})

it('launches both workers with the Studio car and takes targets only from completed lines', async () => {
  const workers: EventTarget[] = []
  const post = vi.fn()
  vi.stubGlobal('Worker', class extends EventTarget {
    constructor() { super(); workers.push(this) }
    terminate = vi.fn()
    postMessage = post
  })
  const root = document.createElement('div')
  const pending = createCupCalibration(root).prepare('yellow', { tracks: ['one', 'two'], roundSettings, roundTimers: [null, 38] })
  expect(workers).toHaveLength(2)
  expect(post.mock.calls.map(([job]) => job.car)).toEqual(['yellow', 'yellow'])
  const report = (best: number) => ({ completed: 192, budget: 192, best,
    quality: { ...emptyLineQuality(), attempts: 192, finishes: 192 }, convergence: { lastGainAttempt: 94, recentGain: 0, recentAttempts: 32 } })
  workers[1]?.dispatchEvent(new MessageEvent('message', { data: { kind: 'done', best: { driftPoints: 600, timeMicros: 17_000_000 }, report: report(600) } }))
  expect(root.textContent).toContain('600 drift pts')
  expect(root.querySelector('progress')?.value).toBe(50)
  workers[0]?.dispatchEvent(new MessageEvent('message', { data: { kind: 'done', best: { timeMicros: 42_000_000 }, report: report(42_000_000) } }))
  await expect(pending).resolves.toEqual({ tracks: ['one', 'two'], roundSettings, scoring: LINEUP_CUP_SCORING,
    calibration: { rounds: [{ kind: 'race', raceMicros: 42_000_000 }, { kind: 'drift', driftPoints: 600, driftSeconds: 38 }] } })
  expect(root.querySelector('progress')?.value).toBe(100)
})

it('rejects unversioned calibration and certificates for a different score', () => {
  expect(decodeCupSummary(draft)).toEqual(draft)
  expect(() => decodeCupSummary({ ...draft, definition: { ...draft.definition, scoring: 'verified-tuned-v1' } })).toThrow()
  const snapshot = { ...weeklyCup(WEEKLY_CUP_START), trackIds: ['official-one', 'official-two'], roundSettings,
    scoring: MIXED_CUP_SCORING, calibration }
  const proof = { timeMicros: 42_000_000, verificationMs: 5, ticks: 2520, proofBytes: 96 }
  const preview = (driftPoints: number) => decodeCupPublicationPreview({ draftId, practiceRequired: true, publicationAvailable: true,
    target: { status: 'future' }, releasePolicy: { github: '1.1', play: null },
    configuration: { schemaVersion: 1, source: 'published', revision: draftId, snapshot },
    certification: { complete: true, physicsVersion: draftId, rounds: [proof, { ...proof, driftPoints, timeMicros: 17_000_000 }] } }, draftId)
  expect(preview(600).available).toBe(true)
  expect(() => preview(601)).toThrow(/calibration/)
})

it('shows the verified total, both contributions, and no score for a timed-out slide', () => {
  const finish = { roundKind: 'drift', competitive: true, status: 'complete', title: 'Mixed', round: 2, totalRounds: 2, driftPoints: 600 } as const
  const result = { trackName: 'Skids', playerTime: 17 }
  const actions = { retry: vi.fn(), next: vi.fn(), exit: vi.fn() }
  const mixedScore = { raceMicros: 42_000_000, race: 500_000, drift: 500_000, points: 1_000_000 }
  const panel = createOfficialCupResults({ ...finish, mixedScore }, result, actions)
  expect(panel.querySelector('.race-finish-time')?.textContent).toBe('1000.000')
  expect(panel.textContent).toContain('Race · 00:42.000')
  expect(panel.textContent).toContain('Drift · 600 pts')
  expect(panel.textContent).not.toContain('00:17')
  const timeout = createOfficialCupResults({ ...finish, status: 'retry' }, { ...result, outcome: 'timeout' }, actions)
  expect(timeout.textContent).toContain('DNF')
  expect(timeout.querySelector('[data-action=next-cup-practice]')).toBeNull()
})

it('shows each verified contribution in lineup order', () => {
  const rounds = [{ kind: 'drift', points: 490000 }, { kind: 'race', points: 520000 }, { kind: 'drift', points: 0 }] as const
  const panel = createOfficialCupResults({ roundKind: 'drift', competitive: true, status: 'complete', title: 'Lineup',
    round: 3, totalRounds: 3, driftPoints: 0, lineupScore: { rounds, points: 1010000 } },
  { trackName: 'Skids', playerTime: 17 }, { retry: vi.fn(), next: vi.fn(), exit: vi.fn() })
  expect(panel.querySelector('.race-finish-time')?.textContent).toBe('1010.000')
  expect([...panel.querySelectorAll('dt')].map(node => node.textContent)).toEqual(['1 · Drift', '2 · Race', '3 · Drift'])
})
