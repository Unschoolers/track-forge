import type { RaceLineJob, RaceLineMessage } from '@/application/calibration/checkRaceLines'
import type { CupLineWitness } from '@/application/calibration/mixedLineSearch'
import { lineMetric, showLineInsights } from './cupLineInsights'
import { isCarId } from '@/domain/carId'
import { decodeMixedCupCalibration, MIXED_CUP_SCORING } from '@/domain/race/mixedCup'
import { TUNED_CUP_SCORING } from '@/domain/race/weeklyCupConfiguration'
import { button, element } from '@/ui/dom'
import { createCupLineProgress } from './cupLineProgress'
import { startRoundSearch } from './cupRoundSearch'
import type { createCupRoundEditor } from './cupRoundEditor'

type Lineup = Awaited<ReturnType<ReturnType<typeof createCupRoundEditor>['read']>>
type Progress = ReturnType<typeof createCupLineProgress>

export function lineDetail(message: Extract<RaceLineMessage, {kind: 'search'}>, drift: boolean) {
  const { attempts, budget, best } = message
  if (attempts === budget && best) return 'Replaying best line…'
  return `${attempts}/${budget} attempts · ${best ? lineMetric(best, drift) : 'Searching'}`
}

function reference(job: RaceLineJob, signal: AbortSignal, progress: Progress) {
  const { index } = job
  return new Promise<CupLineWitness | null>((resolve, reject) => {
    signal.throwIfAborted()
    signal.addEventListener('abort', () => reject(new Error('Calibration stopped.')), { once: true })
    startRoundSearch(job, signal, message => {
      if (message.kind === 'error') reject(new Error(`Round ${index + 1} · ${message.error}`))
      if (message.kind === 'search') progress.update({ index, completed: Math.min(message.attempts, message.budget - 1),
        total: message.budget, detail: lineDetail(message, index === 1) })
      if (message.kind !== 'done') return
      const { report, best } = message
      if (!report || report.best !== (best?.driftPoints ?? best?.timeMicros ?? null)) return reject(new Error('Missing calibration evidence.'))
      const notes = element('div', 'admin-line-notes')
      showLineInsights(notes, report, index === 1)
      progress.rounds[index]?.row.append(notes)
      const detail = report.best ? lineMetric(report.best, index === 1) : 'No scoring finish'
      progress.update({ index, completed: 1, total: 1, detail })
      resolve(best)
    })
  })
}

export function createCupCalibration(review: HTMLElement) {
  let active: AbortController | undefined
  let evidence: HTMLElement | undefined
  let witnesses: CupLineWitness[] = []
  async function prepare(car: string, { tracks, roundSettings, driftSeconds }: Lineup) {
    evidence = undefined
    witnesses = []
    if (!isCarId(car)) throw new Error('Choose a featured car.')
    if (!driftSeconds) return { tracks, roundSettings, scoring: TUNED_CUP_SCORING }
    const controller = new AbortController()
    active = controller
    const progress = createCupLineProgress('Calibration', ['Race · 50%', 'Drift · 50%'])
    const cancel = button('Stop calibration', 'stop-calibration', () => controller.abort(), 'tf-menu-action')
    review.replaceChildren(progress.root, cancel)
    try {
      const [race, drift] = await Promise.all(tracks.map((content, index) =>
        reference({ content, car, index, roundSettings, mixed: { driftSeconds } }, controller.signal, progress)))
      const calibration = decodeMixedCupCalibration({ raceMicros: race?.timeMicros, driftPoints: drift?.driftPoints, driftSeconds })
      if (!calibration || !race || !drift) throw new Error('A round has no scoring line. Review the evidence and adjust the course, car or clock.')
      evidence = progress.root
      witnesses = [race, drift]
      return { tracks, roundSettings, scoring: MIXED_CUP_SCORING, calibration }
    } finally {
      controller.abort()
      active = undefined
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
