import { moveCupTrack } from '@/domain/race/cupLineup'
import { createDriftCupPrivateDraft, MAX_DRIFT_CALIBRATION_BYTES } from '@/domain/race/driftCupPrivateDraft'
import type { DriftCupCalibrationCourse, DriftCupCalibrationMode, DriftCupCalibrationReport } from '@/domain/race/driftLineEvidence'
import type { DriftLinePreview } from '@/domain/race/driftLinePreview'
import { createCupLineProgress } from './cupLineProgress'
import { createDriftCupLineMap } from './driftCupLineMap'
import { validCupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import { button, createUiSurface, element } from '@/ui/dom'
import './driftCupStudio.css'

interface StudioFile { title: string; calibration: DriftCupCalibrationReport; previews: readonly DriftLinePreview[] }
type LoadFile = (raw: string) => Promise<StudioFile>
type Download = (content: string, name: string) => void

interface DriftProgress {
  readonly names: readonly string[]
  readonly index: number
  readonly step: 'manual' | 'auto'
}

function verifyInWorker(raw: string, update: (progress: DriftProgress) => void): Promise<StudioFile> {
  const worker = new Worker(new URL('./driftCupCalibrationWorker.ts', import.meta.url), { type: 'module' })
  return new Promise<StudioFile>((resolve, reject) => {
    worker.addEventListener('message', (event: MessageEvent<{ result: StudioFile } | { error: string } | DriftProgress>) => {
      if ('step' in event.data) return update(event.data)
      worker.terminate()
      if ('error' in event.data) reject(new Error(event.data.error))
      else resolve(event.data.result)
    })
    worker.addEventListener('error', () => { worker.terminate(); reject(new Error('Calibration worker failed.')) }, { once: true })
    worker.postMessage(raw)
  })
}

function replayProgress() {
  const host = element('div')
  let progress: ReturnType<typeof createCupLineProgress> | undefined
  function update({ names, index, step }: DriftProgress) {
    if (!progress) {
      progress = createCupLineProgress('Drift replays', names)
      host.replaceChildren(progress.root)
    }
    const both = step === 'auto'
    progress.update({ index, completed: both ? 2 : 1, total: 2, detail: both ? 'Both modes checked' : 'Checking automatic…' })
  }
  function clear() {
    progress = undefined
    host.replaceChildren()
  }
  return { host, update, clear }
}

function field(label: string, control: HTMLElement) {
  const wrapper = element('label', 'admin-announcement-field', label)
  wrapper.append(control)
  return wrapper
}

function points(value: number): string {
  return value.toLocaleString('en-CA', { maximumFractionDigits: 1 })
}

function modeEvidence(label: string, mode: DriftCupCalibrationMode) {
  const host = element('div', 'admin-drift-mode')
  host.append(element('strong', '', label))
  if (!mode.best || !mode.holdout) {
    host.append(element('p', 'admin-muted', 'No verified clean line'))
    return host
  }
  const { best, holdout, bestSeedPoints, attempts } = mode
  host.append(
    element('strong', 'admin-drift-score', `${points(best.points)} pts`),
    element('small', 'admin-muted', `${(best.finishTicks / 60).toFixed(2)}s · ${attempts} search attempts`),
    element('small', 'admin-muted', bestSeedPoints === null ? 'No scoring seed' : `Seed: ${points(bestSeedPoints)} pts`),
    element('small', '', `Perturbations: ${holdout.finishes}/${holdout.points.length} clean · ${points(holdout.mean)} pts/attempt`),
  )
  return host
}

interface RoundActions {
  move: (direction: -1 | 1) => void
  toggle: (included: boolean) => void
}

interface RoundView { index: number; count: number; included: boolean; preview: DriftLinePreview }

function roundCard(course: DriftCupCalibrationCourse, { index, count, included, preview }: RoundView, actions: RoundActions) {
  const card = createUiSurface('article', 'admin-cup-round-card admin-drift-round', 'dense')
  const heading = element('div', 'admin-drift-round-heading')
  const include = element('input')
  include.type = 'checkbox'
  include.checked = included
  include.addEventListener('change', () => actions.toggle(include.checked))
  heading.append(field(`Round ${index + 1} · ${course.name}`, include))
  const info = element('p', 'admin-muted', `${course.layout.laps} lap(s) · ${course.layout.seconds}s · ${course.layout.routeKind}`)
  const controls = element('div', 'admin-actions')
  const earlier = button('Earlier', `drift-move-up-${index}`, () => actions.move(-1), 'tf-menu-action')
  const later = button('Later', `drift-move-down-${index}`, () => actions.move(1), 'tf-menu-action')
  earlier.disabled = index === 0
  later.disabled = index === count - 1
  controls.append(earlier, later)
  const evidence = element('div', 'admin-drift-modes')
  evidence.append(modeEvidence('Manual', course.manual), modeEvidence('Automatic', course.auto))
  card.append(heading, info, createDriftCupLineMap(preview), evidence, controls)
  return card
}

interface StudioState {
  report: DriftCupCalibrationReport | null
  order: DriftCupCalibrationCourse[]
  included: Set<DriftCupCalibrationCourse>
  busy: boolean
  previews: ReadonlyMap<string, DriftLinePreview>
}

function selectedRounds(state: StudioState) {
  return state.order.filter(course => state.included.has(course))
}

function ready(course: DriftCupCalibrationCourse) {
  return Boolean(course.manual.best && course.auto.best)
}

function studioFields() {
  const file = element('input', 'admin-announcement-input')
  file.type = 'file'
  file.accept = '.json,application/json'
  const title = element('input', 'admin-announcement-input')
  title.maxLength = 80
  title.placeholder = 'Cup title'
  const form = createUiSurface('section', 'admin-cup-section', 'dense')
  const setup = element('p', 'admin-drift-setup')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-label', 'Drift Studio status')
  const rounds = element('div', 'admin-cup-round-list')
  const readiness = element('p', 'admin-cup-readiness')
  form.append(field('Cup title', title), setup, rounds, readiness)
  form.hidden = true
  return { file, title, form, setup, status, rounds, readiness }
}

function exportDraft(state: StudioState, title: string, download: Download) {
  if (!state.report) return
  const draft = createDriftCupPrivateDraft(title.trim(), state.report, selectedRounds(state))
  download(JSON.stringify(draft), 'drift-cup-draft.json')
}

/** A private authoring workspace. Nothing here calls Cup scheduling, scoring,
 * progression or publication services. The data can be reopened locally. */
export function createDriftCupStudio(current: () => boolean, download: Download, loadFile?: LoadFile) {
  const progress = replayProgress()
  const load = loadFile ?? ((raw: string) => verifyInWorker(raw, progress.update))
  const state: StudioState = { report: null, order: [], included: new Set(), busy: false, previews: new Map() }
  const { file, title, form, setup, status, rounds, readiness } = studioFields()
  const panel = createUiSurface('section', 'admin-cup-section admin-drift-studio', 'dense')
  const save = button('Export private draft', 'drift-draft-export', () => exportDraft(state, title.value, download), 'tf-menu-action tf-menu-action--primary')
  const sync = () => {
    const selected = selectedRounds(state)
    const verified = selected.filter(ready).length
    readiness.textContent = `${verified}/${selected.length} selected rounds have clean lines for both pedal modes. Private draft only.`
    save.disabled = state.busy || !selected.length || !validCupDisplayTitle(title.value.trim())
  }
  function render() {
    rounds.replaceChildren(...state.order.map((course, index) => {
      const preview = state.previews.get(course.id)
      if (!preview) throw new Error('Missing replayed course preview.')
      return roundCard(course, { index, count: state.order.length, included: state.included.has(course), preview }, {
        move: direction => { state.order = moveCupTrack(state.order, index, direction) ?? state.order; render() },
        toggle: included => { if (included) state.included.add(course); else state.included.delete(course); sync() },
      })
    }))
    sync()
  }
  async function importFile() {
    const selected = file.files?.[0]
    if (!selected || state.busy || !current()) return
    state.busy = true
    file.disabled = true
    sync()
    status.textContent = 'Checking recorded runs and steering variations…'
    try {
      if (selected.size > MAX_DRIFT_CALIBRATION_BYTES) throw new Error('Drift calibration file is too large.')
      const { calibration, title: savedTitle, previews } = await load(await selected.text())
      if (!current()) return
      state.previews = new Map(previews.map(preview => [preview.id, preview]))
      state.report = calibration
      state.order = [...calibration.courses]
      state.included = new Set(state.order)
      title.value = savedTitle
      const { car, build, revision } = calibration
      setup.textContent = `${car.toUpperCase()} · Locked build ${build.steering}/${build.rearGrip}/${build.power}/${build.braking} · ${revision.slice(0, 12)}`
      status.textContent = 'Evidence replayed. Choose and order the rounds for your private draft.'
      form.hidden = false
      render()
    } catch (error) { if (current()) status.textContent = error instanceof Error ? error.message : 'Could not import calibration.' }
    finally { progress.clear(); state.busy = false; file.disabled = false; file.value = ''; sync() }
  }
  file.addEventListener('change', () => { void importFile() })
  title.addEventListener('input', sync)
  form.append(save)
  panel.append(element('h2', '', 'Drift Cup Studio'),
    element('p', 'admin-muted', 'Import line calibration to assemble a single-car Cup. Each round shows the best clean score found for each pedal mode.'),
    field('Calibration report or private Drift draft', file), status, progress.host, form)
  sync()
  return panel
}
