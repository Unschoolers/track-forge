// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { DRIFT_DRAFT_KIND } from '@/domain/race/driftCupPrivateDraft'
import {
  DRIFT_LINE_HOLDOUT_COUNT, DRIFT_LINE_RULES, driftLineCourseKey,
  type DriftCupCalibrationCourse, type DriftCupCalibrationMode, type DriftCupCalibrationReport, type DriftLineInput,
} from '@/domain/race/driftLineEvidence'
import { circuit, sprint, type Layout } from '@/domain/race/driftLayouts'
import { createDriftCupStudio } from '@/ui/admin/driftCupStudio'

// The loader is injected; these synthetic traces exercise the studio only.
// Replay and witness correctness are covered by domain tests.
afterEach(() => document.body.replaceChildren())

function mode(points: number): DriftCupCalibrationMode {
  const inputs = Array.from({ length: 120 }, (): DriftLineInput => [0, 1, false])
  return {
    attempts: 2, bestSeedPoints: points - 10, convergence: [points - 10, points],
    best: { points, finishTicks: 120, gates: 3, inputs },
    holdout: { points: Array.from({ length: DRIFT_LINE_HOLDOUT_COUNT }, () => points - 5), mean: points - 5,
      finishes: DRIFT_LINE_HOLDOUT_COUNT },
  }
}

function course(id: string, name: string, layout: Layout, manual: number, auto: number): DriftCupCalibrationCourse {
  return { id, name, layout, courseKey: driftLineCourseKey(layout), manual: mode(manual), auto: mode(auto) }
}

const first = course('sprint', 'S-bend', sprint, 200, 300)
const second = course('circuit', 'Parking loop', circuit, 400, 500)
const third = course('longer', 'Extended run', { ...sprint, seconds: sprint.seconds + 1 }, 600, 700)
const report: DriftCupCalibrationReport = {
  version: 1, rules: DRIFT_LINE_RULES, revision: 'a'.repeat(40), car: 'blue',
  build: DEFAULT_DRIFT_BUILD, budget: 2, courses: [first, second, third],
}

const previews = report.courses.map(({ id, layout }) => ({ id, center: layout.points, manual: layout.points, auto: layout.points, halfWidth: 50 }))

function required<T extends Element>(root: HTMLElement, selector: string): T {
  const node = root.querySelector<T>(selector)
  if (!node) throw new Error(`Missing studio control: ${selector}`)
  return node
}

function studioControls(panel: HTMLElement) {
  return {
    file: required<HTMLInputElement>(panel, 'input[type=file]'),
    title: required<HTMLInputElement>(panel, '[placeholder="Cup title"]'),
    status: required<HTMLElement>(panel, '[aria-label="Drift Studio status"]'),
    save: required<HTMLButtonElement>(panel, '[data-action="drift-draft-export"]'),
  }
}

function upload(input: HTMLInputElement, raw: string) {
  const file = new File([raw], 'calibration.json', { type: 'application/json' })
  const read = vi.fn(async () => raw)
  Object.defineProperty(file, 'text', { value: read })
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  input.dispatchEvent(new Event('change'))
  return read
}

function setTitle(input: HTMLInputElement, title: string) {
  input.value = title
  input.dispatchEvent(new Event('input'))
}

async function imported(status: HTMLElement) {
  await vi.waitFor(() => expect(status.textContent).toContain('Evidence replayed.'))
}

it('imports evidence, displays both pedal modes and exports only selected rounds in order without network', async () => {
  const loadFile = vi.fn(async (_raw: string) => ({ title: '', calibration: report, previews }))
  const download = vi.fn<(content: string, name: string) => void>()
  const fetch = vi.spyOn(globalThis, 'fetch')
  try {
    const panel = createDriftCupStudio(() => true, download, loadFile)
    document.body.append(panel)
    const { file, title, save, status } = studioControls(panel)
    save.click()
    expect(download).not.toHaveBeenCalled()
    const read = upload(file, 'exact calibration payload')
    expect(file.disabled).toBe(true)
    await imported(status)
    expect(read).toHaveBeenCalledOnce()
    expect(loadFile).toHaveBeenCalledExactlyOnceWith('exact calibration payload')
    expect(panel.querySelectorAll('.admin-drift-map')).toHaveLength(3)
    expect(panel.textContent).toContain('BLUE · Locked build 5/5/5/5')
    const modes = [...panel.querySelectorAll('.admin-drift-round:first-child .admin-drift-mode')]
    expect(modes.map(node => node.textContent)).toEqual([
      'Manual200 pts2.00s · 2 search attemptsSeed: 190 ptsPerturbations: 12/12 clean · 195 pts/attempt',
      'Automatic300 pts2.00s · 2 search attemptsSeed: 290 ptsPerturbations: 12/12 clean · 295 pts/attempt',
    ])
    expect(save.disabled).toBe(true)
    setTitle(title, '  Weekend Drift  ')
    required<HTMLButtonElement>(panel, '[data-action="drift-move-up-2"]').click()
    required<HTMLButtonElement>(panel, '[data-action="drift-move-up-1"]').click()
    const roundLabels = [...panel.querySelectorAll('.admin-drift-round-heading label')]
    expect(roundLabels.map(node => node.textContent)).toEqual(['Round 1 · Extended run', 'Round 2 · S-bend', 'Round 3 · Parking loop'])
    required<HTMLInputElement>(panel, '.admin-drift-round:last-child input[type=checkbox]').click()
    expect(panel.textContent).toContain('2/2 selected rounds have clean lines for both pedal modes.')
    save.click()
    expect(download).toHaveBeenCalledExactlyOnceWith(JSON.stringify({
      kind: DRIFT_DRAFT_KIND, version: 1, title: 'Weekend Drift', calibration: { ...report, courses: [third, first] },
    }), 'drift-cup-draft.json')
    expect(fetch).not.toHaveBeenCalled()
  } finally { fetch.mockRestore() }
})

it('preserves the selected order, title and evidence after a failed import', async () => {
  const loadFile = vi.fn(async (raw: string) => {
    if (raw === 'invalid') throw new Error('Invalid evidence.')
    return { title: 'Previously saved Drift Cup', calibration: report, previews }
  })
  const download = vi.fn<(content: string, name: string) => void>()
  const panel = createDriftCupStudio(() => true, download, loadFile)
  document.body.append(panel)
  const { file, title, save, status } = studioControls(panel)
  upload(file, 'saved draft')
  await imported(status)
  expect(title.value).toBe('Previously saved Drift Cup')
  required<HTMLButtonElement>(panel, '[data-action="drift-move-down-0"]').click()
  required<HTMLInputElement>(panel, '.admin-drift-round:last-child input[type=checkbox]').click()
  upload(file, 'invalid')
  await vi.waitFor(() => expect(status.textContent).toBe('Invalid evidence.'))
  expect(title.value).toBe('Previously saved Drift Cup')
  expect(file.disabled).toBe(false)
  expect(save.disabled).toBe(false)
  expect(panel.textContent).toContain('2/2 selected rounds have clean lines')
  save.click()
  expect(download).toHaveBeenCalledExactlyOnceWith(JSON.stringify({
    kind: DRIFT_DRAFT_KIND, version: 1, title: 'Previously saved Drift Cup', calibration: { ...report, courses: [second, first] },
  }), 'drift-cup-draft.json')
})

it('requires a nonblank title and at least one selected round before export', async () => {
  const loadFile = vi.fn(async (_raw: string) => ({ title: '', calibration: report, previews }))
  const download = vi.fn<(content: string, name: string) => void>()
  const panel = createDriftCupStudio(() => true, download, loadFile)
  document.body.append(panel)
  const { file, title, save, status } = studioControls(panel)
  upload(file, 'new calibration')
  await imported(status)
  setTitle(title, '   ')
  expect(save.disabled).toBe(true)
  save.click()
  setTitle(title, 'Autumn Drift')
  for (const round of panel.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) round.click()
  expect(save.disabled).toBe(true)
  save.click()
  expect(download).not.toHaveBeenCalled()
  required<HTMLInputElement>(panel, '.admin-drift-round input[type=checkbox]').click()
  expect(save.disabled).toBe(false)
})
