// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createCupLineProgress } from '@/ui/admin/cupLineProgress'
import { createCupLineStudio } from '@/ui/admin/cupLineStudio'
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
const settings = { laps: 1, lighting: 'day', weather: 'clear' }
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

async function search(available = true, verified = [false, false]) {
  const workers: EventTarget[] = []
  const stopped = vi.fn()
  const launched = vi.fn()
  vi.stubGlobal('Worker', class extends EventTarget {
    constructor() { super(); workers.push(this) }
    terminate = stopped
    postMessage = launched
  })
  const request = vi.fn(async (body: Record<string, unknown>) => {
    if (body.action === 'publication-preview') return preview(verified, available)
    if (body.action === 'open') return { id: draftId, files: ['one', 'two'] }
    if (body.action !== 'line-start' || typeof body.round !== 'number') throw new Error('Unexpected action')
    verified[body.round] = true
    return { status: 'verified', timeMicros: certificate.timeMicros }
  })
  const publish = vi.fn()
  const studio = createCupLineStudio({ request, publish, current: () => true, download: vi.fn() })
  document.body.append(studio.root)
  studio.start(cup)
  await vi.waitFor(() => expect(workers).toHaveLength(2))
  const send = (index: number, data: unknown) => workers[index]?.dispatchEvent(new MessageEvent('message', { data }))
  const publishButton = () => studio.root.querySelector<HTMLButtonElement>('[data-action=admin-cup-publish]')
  return { ...studio, request, launched, stopped, send, publishButton, publish }
}

it('launches every round before any result and allows publication during optimization only on fresh server readiness', async () => {
  const { root, request, launched, stopped, send, publishButton, publish, published } = await search()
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
  expect(root.textContent).toContain('Local best · 00:09.000')
  expect(stopped).toHaveBeenCalledOnce()
  expect(values(root)).toEqual([100, 50, 100, 0])
})

it('reuses existing certificates and preserves other server release gates', async () => {
  const { request, root, send, publishButton } = await search(false, [true, false])
  send(0, first)
  send(1, first)
  await vi.waitFor(() => expect(root.textContent).toContain('Publication preflight'))
  expect(publishButton()).toBeNull()
  expect(request.mock.calls.filter(([body]) => body.action === 'line-start')).toHaveLength(1)
})

it('keeps failures distinct from progress and terminates work on cancellation', async () => {
  const { root, stopped, send, publishButton, request } = await search()
  send(0, { kind: 'done', best: null })
  expect(root.textContent).toContain('No clean finish')
  expect(values(root)).toEqual([0, 50, 100, 0])
  root.querySelector<HTMLButtonElement>('[data-action=stop-line-search]')?.click()
  send(1, first)
  expect(stopped).toHaveBeenCalledTimes(2)
  expect(request).toHaveBeenCalledTimes(2)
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
  expect(request).toHaveBeenCalledTimes(2)
  expect(root.children).toHaveLength(0)
})

it('keeps the export locked until both searches finish and retires the stop action', async () => {
  const { root, send, publishButton } = await search(true, [true, true])
  expect(publishButton()).not.toBeNull()
  const save = root.querySelector<HTMLButtonElement>('[data-action=export-race-lines]')
  send(0, { kind: 'search', attempts: 580, budget: 2000, best: 10_000_000 })
  expect(values(root)).toEqual([100, 14, 29, 0])
  send(0, { kind: 'done', best: first.line })
  expect(save?.disabled).toBe(true)
  send(1, { kind: 'done', best: first.line })
  expect(save?.disabled).toBe(false)
  expect(root.querySelector<HTMLButtonElement>('[data-action=stop-line-search]')?.hidden).toBe(true)
})
