import type { CupLineTask } from '@/application/calibration/cupLineQueue'
import { lineExport, optimizationRounds } from '@/application/calibration/cupOptimizationClient'
import type { CupLineStatus } from '@/domain/race/cupLineReport'
import { cupTarget, type MixedCupCalibration } from '@/domain/race/mixedCup'
import { button, element } from '@/ui/dom'
import { lineMetric, showLineInsights, strongerTargets, targetComparison } from './cupLineInsights'
import type { createCupLineProgress } from './cupLineProgress'

export interface OptimizationView extends CupLineTask {
  readonly names: readonly string[]
  readonly searched: () => void
  readonly download: (json: string, name: string) => void
  readonly published: () => boolean
  readonly improve: (targets: MixedCupCalibration) => void
}
type Progress = ReturnType<typeof createCupLineProgress>
const POLL_MS = 1500

function roundDetail({ status, progress }: CupLineStatus, drift: boolean) {
  if (status === 'failed') return 'Search paused'
  if (progress?.best) return `Best line · ${lineMetric(progress.best, drift)}`
  return status === 'complete' ? 'No scoring finish' : 'Searching'
}

function paintRound(progress: Progress, row: CupLineStatus, index: number, drift: boolean) {
  const report = row.progress
  const meter = progress.rounds[index]
  if (!meter) return
  progress.update({ index, completed: report?.completed ?? 0, total: report?.budget ?? 1, detail: roundDetail(row, drift) })
  if (!report) return
  const notes = meter.row.querySelector<HTMLElement>('.admin-line-notes') ?? element('div', 'admin-line-notes')
  showLineInsights(notes, report, drift)
  if (!notes.parentNode) meter.row.append(notes)
}

async function downloadLines(task: OptimizationView) {
  const { draftId, names, configuration, signal, request } = task
  const { car, trackIds, roundSettings, calibration } = configuration.snapshot
  const courses = []
  for (const [round, name] of names.entries()) {
    const response = await request({ action: 'line-export', id: draftId, round })
    signal.throwIfAborted()
    courses.push({ name, trackId: trackIds[round], best: lineExport(response, draftId, round) })
  }
  task.download(JSON.stringify({ version: 1, draftId, revision: configuration.revision, car, roundSettings, calibration, courses }), 'cup-racing-lines.json')
}

function complete(task: OptimizationView, rows: readonly CupLineStatus[], panel: HTMLElement) {
  task.searched()
  const frozen = task.configuration.snapshot.calibration
  const next = frozen && strongerTargets(frozen, ...rows.map(row => row.progress))
  if (!frozen || !next || task.published()) return
  const action = button('Review stronger targets', 'review-line-targets', () => task.improve(next), 'tf-menu-action')
  panel.append(element('small', 'admin-muted', targetComparison(frozen, next)), action)
}

export function watchOptimization(task: OptimizationView, progress: Progress) {
  const { signal, names, draftId, request } = task
  const panel = element('div', 'admin-line-notes')
  const info = element('small', 'admin-muted', 'Optimization continues on the server when you leave Studio.')
  const retry = button('Resume search', 'retry-line-search', () => { void refresh('line-retry') }, 'tf-menu-action')
  const save = button('Export best lines', 'export-race-lines', () => {
    save.disabled = true
    void downloadLines(task).catch(() => {
      if (!signal.aborted) info.textContent = 'Export unavailable. Try again shortly.'
    }).finally(() => { save.disabled = false })
  }, 'tf-menu-action')
  retry.hidden = true
  save.disabled = true
  progress.root.append(info, retry, panel, save)
  let timer: number | undefined
  signal.addEventListener('abort', () => {
    window.clearTimeout(timer)
    save.disabled = true
    retry.hidden = true
    panel.replaceChildren()
  }, { once: true })
  function update(rows: readonly CupLineStatus[]) {
    const { calibration } = task.configuration.snapshot
    rows.forEach((row, index) => { paintRound(progress, row, index, cupTarget(calibration, index)?.kind === 'drift') })
    if (rows.every(row => row.status === 'complete')) {
      info.textContent = 'Search complete. These results leave the saved Cup unchanged.'
      save.disabled = !rows.some(row => row.progress?.best)
      complete(task, rows, panel)
      return
    }
    if (rows.every(row => row.status === 'failed' || row.status === 'complete')) {
      info.textContent = 'Search paused. Resume from the last saved result.'
      retry.hidden = false
      return
    }
    timer = window.setTimeout(() => { void refresh('line-optimize') }, POLL_MS)
  }
  async function refresh(action: string) {
    retry.hidden = true
    try {
      const result = await request({ action, id: draftId })
      if (!signal.aborted) update(optimizationRounds(result, draftId, names.length))
    } catch {
      if (signal.aborted) return
      info.textContent = 'Unable to refresh optimization. Verification can continue.'
      retry.hidden = false
    }
  }
  void refresh('line-optimize')
}
