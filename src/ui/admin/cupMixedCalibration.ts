import type { RaceLineJob, RaceLineMessage } from '@/application/calibration/checkRaceLines'
import type { CupLineWitness } from '@/application/calibration/mixedLineSearch'
import { lineMetric, showLineInsights } from './cupLineInsights'
import { isCarId } from '@/domain/carId'
import { decodeMixedCupCalibration, LINEUP_CUP_SCORING, type CupRoundTarget } from '@/domain/race/mixedCup'
import { button, element } from '@/ui/dom'
import { createCupLineProgress } from './cupLineProgress'
import { createRoundSearchQueue } from './cupRoundSearch'
import type { createCupRoundEditor } from './cupRoundEditor'

type Lineup = Awaited<ReturnType<ReturnType<typeof createCupRoundEditor>['read']>>
type Progress = ReturnType<typeof createCupLineProgress>

export function lineDetail(message: Extract<RaceLineMessage, {kind: 'search'}>, drift: boolean) {
  const { attempts, budget, best } = message
  if (attempts === budget && best) return 'Replaying best line…'
  return `${attempts}/${budget} attempts · ${best ? lineMetric(best, drift) : 'Searching'}`
}

function recordFinish(message: Extract<RaceLineMessage, {kind: 'done'}>, index: number, drift: boolean, progress: Progress) {
  const { report, best } = message
  if (!report || report.completed !== report.budget || report.best !== (best?.driftPoints ?? best?.timeMicros ?? null))
    return new Error('Missing calibration evidence.')
  const notes = element('div', 'admin-line-notes')
  showLineInsights(notes, report, drift)
  progress.rounds[index]?.row.append(notes)
  const detail = report.best ? lineMetric(report.best, drift) : 'No scoring finish'
  progress.update({ index, completed: 1, total: 1, detail })
  if (!best || drift !== (best.driftPoints !== undefined))
    return new Error(`Round ${index + 1} has no scoring line. Review the evidence and adjust the course, car or clock.`)
  return best
}

function reference(job: RaceLineJob, signal: AbortSignal, progress: Progress, search: ReturnType<typeof createRoundSearchQueue>) {
  const drift = job.mixed?.driftSeconds != null
  const { index } = job
  return new Promise<CupLineWitness>((resolve, reject) => {
    signal.throwIfAborted()
    signal.addEventListener('abort', () => reject(new Error('Calibration stopped.')), { once: true })
    search(job, message => {
      if (message.kind === 'error') reject(new Error(`Round ${index + 1} · ${message.error}`))
      if (message.kind === 'search') progress.update({ index, completed: Math.min(message.attempts, message.budget - 1),
        total: message.budget, detail: lineDetail(message, drift) })
      if (message.kind !== 'done') return
      const result = recordFinish(message, index, drift, progress)
      if (result instanceof Error) reject(result)
      else resolve(result)
    })
  })
}

function target(line: CupLineWitness, seconds: number | null | undefined): CupRoundTarget {
  if (seconds === null) return { kind: 'race', raceMicros: line.timeMicros }
  if (!seconds || !line.driftPoints) throw new Error('Missing Drift clock or score.')
  return { kind: 'drift', driftPoints: line.driftPoints, driftSeconds: seconds }
}

export function createCupCalibration(review: HTMLElement) {
  let active: AbortController | undefined
  let evidence: HTMLElement | undefined
  let witnesses: CupLineWitness[] = []
  async function prepare(car: string, { tracks, roundSettings, roundTimers }: Lineup) {
    evidence = undefined
    witnesses = []
    if (!isCarId(car)) throw new Error('Choose a featured car.')
    if (roundTimers.length !== tracks.length || roundSettings.length !== tracks.length) throw new Error('Missing round settings.')
    active?.abort()
    const controller = new AbortController()
    active = controller
    const search = createRoundSearchQueue(controller.signal)
    const labels = roundTimers.map(seconds => seconds === null ? 'Race' : `Drift · ${seconds}s`)
    const progress = createCupLineProgress('Calibration', labels)
    const cancel = button('Stop calibration', 'stop-calibration', () => controller.abort(), 'tf-menu-action')
    review.replaceChildren(progress.root, cancel)
    try {
      const lines = await Promise.all(tracks.map((content, index) => {
        const mixed = { driftSeconds: roundTimers[index] ?? null }
        return reference({ content, car, index, roundSettings, mixed }, controller.signal, progress, search)
      }))
      controller.signal.throwIfAborted()
      const rounds = lines.map((line, index) => target(line, roundTimers[index]))
      const calibration = decodeMixedCupCalibration({ rounds })
      if (!calibration) throw new Error('Review the calibration targets and course clocks.')
      evidence = progress.root
      witnesses = lines
      return { tracks, roundSettings, scoring: LINEUP_CUP_SCORING, calibration }
    } finally {
      controller.abort()
      if (active === controller) active = undefined
      cancel.remove()
    }
  }
  function take() {
    const result = { evidence, witnesses }
    evidence = undefined
    witnesses = []
    return result
  }
  return { prepare, take, dispose: () => active?.abort() }
}
