// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { afterEach, expect, it, vi } from 'vitest'
import { CUP_SEARCH_BUDGET } from '@/application/calibration/lineSearch'
import { createCupDraftPanel } from '@/ui/admin/cupDraftPanel'
import { createCupCalibration } from '@/ui/admin/cupMixedCalibration'
import { LINEUP_CUP_SCORING, MIXED_CUP_SCORING } from '@/domain/race/mixedCup'
import { strongerTargets } from '@/ui/admin/cupLineInsights'
import { optimizationRounds } from '@/application/calibration/cupOptimizationClient'
import { createCupLineProgress } from '@/ui/admin/cupLineProgress'
import { createCupLineStudio } from '@/ui/admin/cupLineStudio'
import { emptyLineQuality } from '@/domain/race/lineQuality'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

function values(root: HTMLElement) {
  return [...root.querySelectorAll('progress')].map(bar => bar.value)
}

it('shows real per-round and overall percentages and reserves the final replay step', () => {
  const { root, update } = createCupLineProgress('Overall', ['One', 'Two'])
  expect(values(root)).toEqual([0, 0, 0])
  update({ index: 0, completed: 1, total: 2, detail: 'Checking automatic…' })
  expect(values(root)).toEqual([25, 50, 0])
  update({ index: 0, completed: 2, total: 2, detail: 'Both modes checked' })
  update({ index: 1, completed: 96, total: 97, detail: 'Replaying' })
  expect(values(root)).toEqual([99, 100, 98])
  expect(root.textContent).toContain('1 of 2 rounds checked')
  expect(root.textContent).toContain('99%')
  update({ index: 1, completed: 97, total: 97, detail: 'No finish' })
  expect(values(root)).toEqual([100, 100, 100])
  expect(root.textContent).toContain('No finish')
})

const draftId = 'a'.repeat(64)
const settings = { laps: 1, lighting: 'day', weather: 'clear' } as const
const snapshot = { ...weeklyCup(WEEKLY_CUP_START), trackIds: ['official-one', 'official-two'], roundSettings: [settings, settings] }
const configuration = { schemaVersion: 1, source: 'published', revision: 'b'.repeat(64), snapshot }
const certificate = { timeMicros: 12_000_000, ticks: 720, verificationMs: 5, proofBytes: 128 }
const cup = { id: draftId, definition: { title: 'Two rounds', car: snapshot.car }, tracks: [{ name: 'One' }, { name: 'Two' }] }
const first = { kind: 'first', settings, line: { timeMicros: 10_000_000, inputs: [{ steering: 0, throttle: 1, braking: false }] } }

function preview(verified: readonly boolean[], available: boolean) {
  const complete = verified.every(Boolean)
  return { draftId, configuration, practiceRequired: true, practiceRecorded: false, target: { status: 'future' },
    releasePolicy: { github: '1.1', play: null }, storageReady: true, publicationAvailable: complete && available,
    certification: { complete, physicsVersion: 'c'.repeat(64), rounds: verified.map(done => done ? certificate : null) } }
}

function serverRound(completed: number, best = 9_000_000) {
  return { status: completed === CUP_SEARCH_BUDGET ? 'complete' : 'queued', progress: { completed, budget: CUP_SEARCH_BUDGET, best,
    quality: { ...emptyLineQuality(), attempts: completed, finishes: completed },
    convergence: { lastGainAttempt: 1, recentGain: 0, recentAttempts: 32 } } }
}

async function search(available = true, verified = [false, false]) {
  const workers: EventTarget[] = []
  const stopped = vi.fn()
  const launched = vi.fn()
  vi.stubGlobal('Worker', class extends EventTarget {
    constructor() { super(); workers.push(this) }
    terminate = stopped
    postMessage = launched
  })
  let finish: (rows: unknown[]) => void = () => { throw new Error('Missing server request') }
  const pending = new Promise(resolve => { finish = rows => resolve({ draftId, rounds: rows }) })
  const request = vi.fn(async (body: Record<string, unknown>) => {
    if (body.action === 'publication-preview') return preview(verified, available)
    if (body.action === 'line-optimize') return pending
    if (body.action === 'line-export') return { draftId, round: body.round, best: first.line }
    if (body.action === 'open') return { id: draftId, files: ['one', 'two'] }
    if (body.action !== 'line-start' || typeof body.round !== 'number') throw new Error('Unexpected action')
    verified[body.round] = true
    return { status: 'verified', timeMicros: certificate.timeMicros }
  })
  const publish = vi.fn()
  const download = vi.fn()
  const studio = createCupLineStudio({ request, publish, improve: vi.fn(), current: () => true, download })
  document.body.append(studio.root)
  studio.start(cup)
  await vi.waitFor(() => expect(workers).toHaveLength(verified.filter(done => !done).length))
  const send = (index: number, data: unknown) => workers[index]?.dispatchEvent(new MessageEvent('message', { data }))
  const publishButton = () => studio.root.querySelector<HTMLButtonElement>('[data-action=admin-cup-publish]')
  return { ...studio, request, download, finish, launched, stopped, send, publishButton, publish }
}

it('launches every round before any result and allows publication during optimization only on fresh server readiness', async () => {
  const { root, request, finish, launched, stopped, send, publishButton, publish, published, dispose } = await search()
  expect(launched).toHaveBeenCalledTimes(2)
  send(1, first)
  send(1, first)
  await vi.waitFor(() => expect(root.textContent).toContain('1 of 2 verified'))
  expect(publishButton()).toBeNull()
  send(0, first)
  await vi.waitFor(() => expect(publishButton()).not.toBeNull())
  expect(request.mock.calls.filter(([body]) => body.action === 'line-start').map(([body]) => body.round)).toEqual([1, 0])
  expect(publish).not.toHaveBeenCalled()
  expect(stopped).not.toHaveBeenCalled()
  expect(values(root)).toEqual([100, 0, 0, 0])
  published(draftId)
  expect(publishButton()).toBeNull()
  send(0, { kind: 'done', best: { ...first.line, timeMicros: 9_000_000 } })
  expect(root.textContent).not.toContain('00:09.000')
  finish([serverRound(CUP_SEARCH_BUDGET), { status: 'running' }])
  await vi.waitFor(() => expect(root.textContent).toContain('00:09.000'))
  expect(stopped).toHaveBeenCalledOnce()
  expect(values(root)).toEqual([100, 50, 100, 0])
  dispose()
})

it('reuses existing certificates and preserves other server release gates', async () => {
  const { request, root, send, publishButton } = await search(false, [true, false])
  send(0, first)
  await vi.waitFor(() => expect(root.textContent).toContain('Publication preflight'))
  expect(publishButton()).toBeNull()
  expect(request.mock.calls.filter(([body]) => body.action === 'line-start')).toHaveLength(1)
})

it('keeps failures distinct from progress and terminates work on cancellation', async () => {
  const { root, stopped, send, publishButton, request } = await search()
  send(0, { kind: 'done', best: null })
  expect(root.textContent).toContain('No clean finish')
  expect(values(root)).toEqual([0, 0, 0, 0])
  root.querySelector<HTMLButtonElement>('[data-action=stop-line-search]')?.click()
  send(1, first)
  expect(stopped).toHaveBeenCalledTimes(2)
  expect(request.mock.calls.map(([body]) => body.action)).toEqual(['publication-preview', 'open', 'line-optimize'])
  expect(publishButton()).toBeNull()
})

it('cancels both workers and ignores late results when the owner signs out', async () => {
  const { root, dispose, stopped, send, request } = await search()
  dispose()
  dispose()
  send(0, first)
  send(1, first)
  await Promise.resolve()
  expect(stopped).toHaveBeenCalledTimes(2)
  expect(request.mock.calls.map(([body]) => body.action)).toEqual(['publication-preview', 'open', 'line-optimize'])
  expect(root.children).toHaveLength(0)
})

it('restores a certified draft without starting local workers, then fetches both lines on export', async () => {
  const { root, launched, finish, publishButton, download } = await search(true, [true, true])
  expect(launched).not.toHaveBeenCalled()
  expect(publishButton()).not.toBeNull()
  const save = root.querySelector<HTMLButtonElement>('[data-action=export-race-lines]')
  expect(save?.disabled).toBe(true)
  finish([serverRound(CUP_SEARCH_BUDGET), serverRound(CUP_SEARCH_BUDGET)])
  await vi.waitFor(() => expect(save?.disabled).toBe(false))
  expect(values(root)).toEqual([100, 100, 100, 100])
  expect(root.querySelector<HTMLButtonElement>('[data-action=stop-line-search]')?.hidden).toBe(true)
  save?.click()
  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce())
  expect(JSON.parse(download.mock.calls[0]?.[0]).courses).toHaveLength(2)
})

it('keeps reporting remote progress after local proofs', async () => {
  const { root, finish, dispose } = await search(true, [true, true])
  finish([serverRound(Math.ceil(CUP_SEARCH_BUDGET * 0.29)), { status: 'running' }])
  await vi.waitFor(() => expect(values(root)).toEqual([100, 14, 29, 0]))
  dispose()
  expect(root.children).toHaveLength(0)
})

const frozen = { raceMicros: certificate.timeMicros, driftPoints: 600, driftSeconds: 25 }
const improved = { ...frozen, raceMicros: 9_000_000, driftPoints: 900 }
function mixedPreview(verified: boolean) {
  const result = preview([verified, verified], true)
  const config = { ...configuration, snapshot: { ...snapshot, scoring: MIXED_CUP_SCORING, calibration: frozen } }
  const rounds = verified ? [certificate, { ...certificate, driftPoints: frozen.driftPoints }] : [null, null]
  return { ...result, configuration: config, certification: { ...result.certification, rounds } }
}

it('reuses matching preview tapes, requires new server certificates and offers only completed improvements', async () => {
  const improve = vi.fn()
  const worker = vi.fn()
  vi.stubGlobal('Worker', worker)
  let receipts = 0
  const request = vi.fn(async (body: Record<string, unknown>) => {
    if (body.action === 'open') return { id: draftId, files: ['race', 'drift'] }
    if (body.action === 'publication-preview') return mixedPreview(receipts === 2)
    if (body.action === 'line-optimize') return { draftId, rounds: [{ status: 'failed' }, serverRound(CUP_SEARCH_BUDGET, 900)] }
    if (body.action === 'line-retry') return { draftId, rounds: [serverRound(CUP_SEARCH_BUDGET), serverRound(CUP_SEARCH_BUDGET, 900)] }
    if (body.action !== 'line-start') throw new Error('Unexpected proof step')
    receipts++
    return { status: 'verified', timeMicros: frozen.raceMicros, ...(body.round === 1 ? { driftPoints: frozen.driftPoints } : {}) }
  })
  const studio = createCupLineStudio({ request, publish: vi.fn(), improve, current: () => true, download: vi.fn() })
  const tape = { ...first.line, timeMicros: frozen.raceMicros }
  studio.start(cup, [tape, { ...tape, driftPoints: frozen.driftPoints }])
  const review = () => studio.root.querySelector<HTMLButtonElement>('[data-action=review-line-targets]')
  await vi.waitFor(() => expect(studio.root.textContent).toContain('Ready to publish'))
  expect(receipts).toBe(2)
  expect(worker).not.toHaveBeenCalled()
  expect(review()).toBeNull()
  studio.root.querySelector<HTMLButtonElement>('[data-action=retry-line-search]')?.click()
  await vi.waitFor(() => expect(review()).not.toBeNull())
  expect(studio.root.textContent).toContain('571.4 Race and 600.0 Drift')
  expect(improve).not.toHaveBeenCalled()
  review()?.click()
  expect(improve).toHaveBeenCalledWith(draftId, improved)
  studio.published(draftId)
  expect(review()).toBeNull()
  studio.dispose()
})

it('rejects mismatched drafts, contradictory completion and negative progress', () => {
  const decode = (round: unknown, id = draftId) => optimizationRounds({ draftId: id, rounds: [round] }, draftId, 1)
  expect(() => decode(serverRound(CUP_SEARCH_BUDGET), 'another')).toThrow()
  expect(() => decode({ ...serverRound(5), status: 'complete' })).toThrow()
  expect(() => decode(serverRound(-1))).toThrow()
  expect(strongerTargets(frozen, serverRound(1000).progress, serverRound(CUP_SEARCH_BUDGET, 900).progress)).toBeUndefined()
  expect(strongerTargets(frozen, serverRound(CUP_SEARCH_BUDGET, 15_000_000).progress, serverRound(CUP_SEARCH_BUDGET, 900).progress))
    .toEqual({ ...frozen, driftPoints: 900 })
})

it('promotes only a confirmed new private revision and carries over its ordered courses and conditions', async () => {
  const source = { ...cup, definition: { id: 'dual', date: '2027-01-04', title: 'Dual', car: snapshot.car,
    roundSettings: snapshot.roundSettings, scoring: MIXED_CUP_SCORING, calibration: frozen },
    tracks: cup.tracks.map((track, index) => ({ ...track, revision: String(index).repeat(64) })) }
  const copy = { ...source, id: 'd'.repeat(64), definition: { ...source.definition, calibration: improved } }
  const files = ['race', 'drift']
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const request = vi.fn(async (body?: Record<string, unknown>) => {
    if (!body) return { items: [source] }
    if (body.action === 'publication-preview') return { ...mixedPreview(true), draftId: body.id }
    if (body.action === 'open') return { ...source, id: body.id, files }
    if (body.action === 'line-optimize') return { draftId: body.id, rounds: [serverRound(CUP_SEARCH_BUDGET), serverRound(CUP_SEARCH_BUDGET, 900)] }
    if (body.action === 'line-export') return { draftId, round: body.round, best: { ...first.line, timeMicros: improved.raceMicros,
      ...(body.round === 1 ? { driftPoints: improved.driftPoints } : {}) } }
    if (body.action === 'preview' || body.action === 'save') return copy
    throw new Error('Unexpected Cup action')
  })
  const panel = createCupDraftPanel(request, () => true)
  const click = (action: string) => panel.element.querySelector<HTMLButtonElement>(`[data-action=${action}]`)?.click()
  try {
    await panel.refresh()
    click('admin-cup-verify-lines')
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Review stronger targets'))
    click('review-line-targets')
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce())
    expect(request.mock.calls.some(([body]) => body?.action === 'save')).toBe(false)
    click('review-line-targets')
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({ action: 'save',
      confirmed: copy.id, sourceId: draftId, draft: expect.objectContaining({ tracks: files, calibration: improved,
        car: snapshot.car, eventId: 'dual', roundSettings: snapshot.roundSettings }) })))
    expect(request.mock.calls.some(([body]) => body?.action === 'publish')).toBe(false)
  } finally { panel.dispose(); confirm.mockRestore() }
})

function lineupCalibration() {
  const workers: EventTarget[] = []
  const stopped = vi.fn()
  const started = vi.fn()
  vi.stubGlobal('Worker', class extends EventTarget {
    constructor() { super(); workers.push(this) }
    terminate = stopped
    postMessage = started
  })
  const root = document.createElement('div')
  const calibration = createCupCalibration(root)
  const tracks = ['slide', 'sprint', 'skid', 'skate']
  const pending = calibration.prepare('red', { tracks, roundSettings: tracks.map(() => settings), roundTimers: [50, null, 30, 60] })
  function finish(index: number, driftPoints?: number) {
    const best = { ...first.line, driftPoints }
    const report = serverRound(CUP_SEARCH_BUDGET, driftPoints ?? best.timeMicros).progress
    workers[index]?.dispatchEvent(new MessageEvent('message', { data: { kind: 'done', best, report } }))
  }
  return { workers, stopped, started, root, calibration, pending, finish }
}

it('limits concurrent simulations and freezes all targets and tapes in lineup order', async () => {
  const { workers, started, finish, root, pending, calibration } = lineupCalibration()
  expect(workers).toHaveLength(2)
  finish(1)
  expect(workers).toHaveLength(3)
  finish(2, 610)
  finish(3, 530)
  finish(0, 410)
  expect(started.mock.calls.map(([job]) => job.mixed.driftSeconds)).toEqual([50, null, 30, 60])
  const rounds = [
    { kind: 'drift', driftSeconds: 50, driftPoints: 410 },
    { kind: 'race', raceMicros: first.line.timeMicros },
    { kind: 'drift', driftSeconds: 30, driftPoints: 610 },
    { kind: 'drift', driftSeconds: 60, driftPoints: 530 },
  ] as const
  await expect(pending).resolves.toMatchObject({ scoring: LINEUP_CUP_SCORING, calibration: { rounds } })
  expect(calibration.take().witnesses.map(line => line.driftPoints)).toEqual([410, undefined, 610, 530])
  expect(values(root)).toEqual([100, 100, 100, 100, 100])
  const reports = [400, 9_000_000, 610, 640].map(score => serverRound(CUP_SEARCH_BUDGET, score).progress)
  expect(strongerTargets({ rounds }, ...reports)).toEqual({ rounds: [
    rounds[0], { ...rounds[1], raceMicros: 9_000_000 }, rounds[2], { ...rounds[3], driftPoints: 640 },
  ] })
  expect(strongerTargets({ rounds }, ...reports.slice(0, 3))).toBeUndefined()
})

it('cancels queued courses along with the two active simulations', async () => {
  const { calibration, pending, finish, started, stopped } = lineupCalibration()
  calibration.dispose()
  finish(0, 410)
  await expect(pending).rejects.toThrow('Calibration stopped')
  expect(stopped).toHaveBeenCalledTimes(2)
  expect(started).toHaveBeenCalledTimes(2)
  expect(calibration.take().witnesses).toEqual([])
})

it('recovers missing proofs for an all-Drift lineup using each frozen clock and score', async () => {
  const rounds = [
    { kind: 'drift', driftSeconds: 55, driftPoints: 840 },
    { kind: 'drift', driftSeconds: 25, driftPoints: 310 },
  ]
  const frozenCup = { ...snapshot, scoring: LINEUP_CUP_SCORING, calibration: { rounds } }
  const workers: EventTarget[] = []
  const started = vi.fn()
  vi.stubGlobal('Worker', class extends EventTarget {
    constructor() { super(); workers.push(this) }
    terminate = vi.fn()
    postMessage = started
  })
  const proofs = rounds.map(({ driftPoints }) => ({ ...certificate, driftPoints }))
  const verified = [false, false]
  const request = vi.fn(async (body: Record<string, unknown>) => {
    if (body.action === 'open') return { id: draftId, files: ['slide', 'hairpin'] }
    if (body.action === 'publication-preview') {
      const summary = preview(verified, true)
      return { ...summary, configuration: { ...configuration, snapshot: frozenCup },
        certification: { ...summary.certification, rounds: proofs.map((proof, index) => verified[index] ? proof : null) } }
    }
    if (body.action === 'line-optimize') return { draftId, rounds: rounds.map(round => serverRound(CUP_SEARCH_BUDGET, round.driftPoints)) }
    if (body.action !== 'line-start' || typeof body.round !== 'number') throw new Error('Unexpected request')
    verified[body.round] = true
    return { status: 'verified', ...proofs[body.round] }
  })
  const studio = createCupLineStudio({ request, publish: vi.fn(), improve: vi.fn(), current: () => true, download: vi.fn() })
  studio.start(cup)
  await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(2))
  expect(started.mock.calls.map(([job]) => job.mixed)).toEqual([{ driftSeconds: 55, target: 840 }, { driftSeconds: 25, target: 310 }])
  workers.forEach((worker, index) => {
    const line = { ...first.line, driftPoints: rounds[index]?.driftPoints }
    worker.dispatchEvent(new MessageEvent('message', { data: { ...first, line } }))
  })
  await vi.waitFor(() => expect(studio.root.textContent).toContain('Ready to publish'))
  for (const { driftPoints } of rounds) expect(studio.root.textContent).toContain(`Server verified · ${driftPoints} drift pts`)
  studio.dispose()
})
