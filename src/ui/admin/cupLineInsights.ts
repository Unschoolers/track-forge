import type { CupLineReport } from '@/domain/race/cupLineReport'
import type { LineQualityEvidence, LineQualityKind } from '@/domain/race/lineQuality'
import { cupTargets, type CupRoundTarget, decodeMixedCupCalibration, scoreCupRound, MIXED_DISPLAY_SCALE, type MixedCupCalibration } from '@/domain/race/mixedCup'
import { element } from '@/ui/dom'
import { formatRaceMicros } from '@/ui/format'

const MICROS_PER_MS = 1000
const GAIN_DECIMALS = 2
const evidenceCopy: Record<LineQualityKind, string> = {
  recovery: 'Recoveries · inspect the approach and road width',
  'missed-gate': 'Missed gates · check the racing line at the checkpoint',
  'route-exit': 'Cone exits · check entry speed and corner width',
  'possible-shortcut': 'Possible shortcut · review the off-road line',
  timeout: 'Time expired · review the clock',
  'narrow-margin': 'Two seconds or less left · check the time limit',
}

export function lineMetric(value: number, drift: boolean) {
  return drift ? `${value} drift pts` : formatRaceMicros(value)
}

function finding(entry: LineQualityEvidence) {
  const where = entry.gate ? `Gate ${entry.gate} · ` : ''
  const runs = entry.attempts === 1 ? '1 run' : `${entry.attempts} runs`
  return `${where}${entry.fromPercent}–${entry.toPercent}% · ${runs} · ${evidenceCopy[entry.kind]}`
}

export function lineSummary({ quality, convergence, best, completed }: CupLineReport) {
  if (best === null) return quality.finishes ? 'Finished without banked points' : `Reached ${quality.furthestPercent}% of the course`
  const { lastGainAttempt, recentGain } = convergence
  if (!lastGainAttempt || recentGain === null) return 'First clean result'
  if (recentGain > 0) return `Improved on attempt ${lastGainAttempt}`
  return `Best unchanged for ${completed - lastGainAttempt} attempts`
}

export function showLineInsights(root: HTMLElement, report: CupLineReport, drift: boolean) {
  const { attempts, finishes, cutoffs, duplicates, invalid, evidence } = report.quality
  const { recentGain, recentAttempts } = report.convergence
  const strongest = new Map<LineQualityKind, LineQualityEvidence>()
  for (const entry of evidence) if (!strongest.has(entry.kind)) strongest.set(entry.kind, entry)
  const notes = [...strongest.values()].map(entry => element('small', 'admin-line-finding', finding(entry)))
  const gain = recentGain ? ` · Gained ${drift ? lineMetric(recentGain, true) : `${(recentGain / MICROS_PER_MS).toFixed(GAIN_DECIMALS)} ms`} in the last ${recentAttempts}` : ''
  const count = `${attempts} simulations · ${finishes} finishes · ${invalid} invalid · ${cutoffs} cut short · ${duplicates} duplicates`
  const details = root.querySelector('details') ?? element('details', 'admin-line-evidence')
  const summary = details.querySelector('summary') ?? element('summary', 'admin-muted')
  summary.textContent = `${attempts} attempts · ${lineSummary(report)}`
  const breakdown = element('div', 'admin-line-notes')
  breakdown.append(element('small', 'admin-muted', count + gain), ...notes.slice(1))
  details.replaceChildren(summary, breakdown)
  root.replaceChildren(details)
  if (notes[0]) root.append(notes[0])
}

function improved(target: CupRoundTarget, best: number) {
  if (target.kind === 'race') return best < target.raceMicros ? { ...target, raceMicros: best } : target
  return best > target.driftPoints ? { ...target, driftPoints: best } : target
}

export function strongerTargets(frozen: MixedCupCalibration, ...reports: (CupLineReport | undefined)[]) {
  const targets = cupTargets(frozen)
  if (reports.length !== targets.length) return
  const rounds: CupRoundTarget[] = []
  for (const [index, target] of targets.entries()) {
    const report = reports[index]
    if (!report?.best || report.completed !== report.budget) return
    rounds.push(improved(target, report.best))
  }
  if (rounds.every((round, index) => targets[index] === round)) return
  if ('rounds' in frozen) return decodeMixedCupCalibration({ rounds })
  const [race, drift] = rounds
  if (race?.kind === 'race' && drift?.kind === 'drift')
    return decodeMixedCupCalibration({ ...frozen, raceMicros: race.raceMicros, driftPoints: drift.driftPoints })
}

export function targetComparison(frozen: MixedCupCalibration, next: MixedCupCalibration) {
  const lines = cupTargets(next)
  const scores = cupTargets(frozen).map((target, index) => {
    const line = lines[index]
    if (!line) throw new Error('Missing optimized line.')
    const result = line.kind === 'race' ? { kind: line.kind, timeMicros: line.raceMicros } : { kind: line.kind, score: line.driftPoints }
    const points = (scoreCupRound(target, result) / MIXED_DISPLAY_SCALE).toFixed(1)
    const label = line.kind === 'race' ? 'Race' : 'Drift'
    return 'rounds' in frozen ? `R${index + 1} ${label} · ${points}` : `${points} ${label}`
  })
  return `Against your saved targets, these lines earn ${new Intl.ListFormat('en').format(scores)} Cup points. Each saved target earns 500.`
}
