import type { RaceResult, RaceSessionSnapshot } from '@/application/race/raceSession'
import { button, element } from '@/ui/dom'
import { formatTrainingGap, formatTrainingTime } from '@/ui/format'
import { createCupFinishFrame, createCupFinishHero } from './cupFinishFrame'

export function createCupTrainingResults(snapshot: RaceSessionSnapshot, result: RaceResult,
  actions: { readonly retry: () => void; readonly exit: () => void }): HTMLElement {
  const frame = createCupFinishFrame(result.trackName, 'Cup training')
  const { telemetry } = snapshot
  const time = result.playerTime === null ? null : formatTrainingTime(result.playerTime)
  const outcome = result.outcome === 'finished' ? 'Training complete' : 'Did not finish'
  const detail = element('div', 'cup-finish-details')
  const stats = element('dl', 'cup-finish-stats')
  stats.append(
    element('dt', '', 'Session best'), element('dd', '', formatTrainingTime(telemetry.bestLapTime)),
    element('dt', '', 'Last gap'), element('dd', '', formatTrainingGap(telemetry.trainingLapGap)),
  )
  detail.append(stats, element('p', '', 'No Cup attempts, records or rewards are affected.'))
  frame.body.append(createCupFinishHero(outcome, time), detail)
  frame.footer.append(
    button('Back to Cup', 'exit-cup-training', actions.exit, 'tf-menu-action'),
    button('Try again', 'retry-cup-training', actions.retry, 'tf-menu-action tf-menu-action--primary'),
  )
  return frame.overlay
}
