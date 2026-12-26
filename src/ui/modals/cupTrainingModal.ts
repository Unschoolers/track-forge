import type { RaceResult, RaceSessionSnapshot } from '@/application/race/raceSession'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatTrainingGap, formatTrainingTime } from '@/ui/format'
import { createModalFrame } from './modalFrame'

export function createCupTrainingResults(snapshot: RaceSessionSnapshot, result: RaceResult,
  actions: { readonly retry: () => void; readonly exit: () => void }): HTMLElement {
  const frame = createModalFrame('Training', result.trackName, undefined, 'results-modal')
  const { telemetry } = snapshot
  const summary = createUiSurface('section', 'setup-section')
  summary.append(
    element('span', 'setup-label', 'Run time'),
    element('h3', undefined, formatTrainingTime(result.playerTime)),
    element('p', 'cup-format-note', `Session best · ${formatTrainingTime(telemetry.bestLapTime)}`),
    element('p', 'cup-format-note', `Last gap · ${formatTrainingGap(telemetry.trainingLapGap)}`),
  )
  frame.body.append(summary, element('p', 'cup-format-note', 'No Cup attempts, records or rewards are affected.'))
  frame.footer.append(
    button('Back to Cup', 'exit-cup-training', actions.exit, 'button'),
    button('Try again', 'retry-cup-training', actions.retry, 'button button-primary'),
  )
  return frame.overlay
}
