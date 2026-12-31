import { cupTarget, type CupRoundTarget, matchesPracticeCalibration } from '@/domain/race/mixedCup'
import type { CupLineWitness } from '@/application/calibration/mixedLineSearch'
import type { RaceLineMessage } from '@/application/calibration/checkRaceLines'
import { createCupLineQueue } from '@/application/calibration/cupLineQueue'
import { watchOptimization, type OptimizationView } from './cupBackgroundSearch'
import { lineMetric } from './cupLineInsights'
import { element } from '@/ui/dom'
import { createCupLineProgress, createLineMeter } from './cupLineProgress'
import { createRoundSearchQueue } from './cupRoundSearch'


interface LineCheck extends OptimizationView {
  readonly witnesses: readonly CupLineWitness[]
  readonly tracks: readonly string[]
  readonly certified: readonly (number | null)[]
  readonly ready: () => void
}

function proofPanel(options: LineCheck, progress: ReturnType<typeof createCupLineProgress>) {
  const meter = createLineMeter('Server verification')
  const rows = progress.rounds.map(round => {
    const label = element('small', 'admin-line-verification', 'Looking for a clean finish')
    round.row.append(label)
    return label
  })
  progress.root.prepend(meter.row)
  const certified = new Set<number>()
  function label(index: number, message: string) {
    const node = rows[index]
    if (node) node.textContent = message
  }
  function accepted(index: number, micros: number) {
    if (certified.has(index)) return
    certified.add(index)
    const target = cupTarget(options.configuration.snapshot.calibration, index)
    const points = target?.kind === 'drift' ? target.driftPoints : undefined
    label(index, `Server verified · ${lineMetric(points ?? micros, !!points)}`)
    meter.set(certified.size / rows.length, `${certified.size} of ${rows.length} verified`)
    if (certified.size === rows.length) options.ready()
  }
  meter.set(0, `0 of ${rows.length} verified`)
  options.certified.forEach((micros, index) => { if (micros !== null) accepted(index, micros) })
  const enqueue = createCupLineQueue(options, {
    verifying: index => label(index, 'Verifying on server…'),
    accepted, failed: (index, error) => label(index, `Verification stopped · ${error}`),
  })
  return (index: number, message: RaceLineMessage) => {
    if (certified.has(index)) return
    if (message.kind === 'search') label(index, `Finding proof · ${message.attempts}/${message.budget}`)
    if (message.kind === 'first') {
      label(index, 'Queued for server verification')
      void enqueue(index, message)
    }
    if (message.kind === 'done' && !message.best) label(index, 'No clean finish to verify')
    if (message.kind === 'error') label(index, message.error)
  }
}

function searchTarget(target: CupRoundTarget) {
  return target.kind === 'drift' ? { driftSeconds: target.driftSeconds, target: target.driftPoints } :
    { driftSeconds: null, target: target.raceMicros }
}

export function createCupRaceLineCheck(options: LineCheck) {
  const { configuration, signal, tracks, names } = options
  const { car, roundSettings, calibration } = configuration.snapshot
  const labels = names.map((name, index) => {
    const kind = cupTarget(calibration, index)?.kind
    return kind ? `${kind === 'drift' ? 'Drift' : 'Race'} · ${name}` : name
  })
  const search = createRoundSearchQueue(signal)
  const progress = createCupLineProgress('Line optimization', labels, 'searches finished')
  const proof = proofPanel(options, progress)
  tracks.forEach((content, index) => {
    if (options.certified[index] != null) return
    const line = options.witnesses[index]
    const settings = roundSettings?.[index]
    if (line && settings && calibration && matchesPracticeCalibration(calibration, index, line)) { proof(index, { kind: 'first', line, settings }); return }
    const target = cupTarget(calibration, index)
    search({ car, content, index, roundSettings, ...(target ? { mixed: searchTarget(target) } : {}) }, message => {
      if (!signal.aborted) proof(index, message)
    })
  })
  watchOptimization(options, progress)
  return progress.root
}
