// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { OFFICIAL_CIRCUITS } from '@/domain/track/officialCircuits'
import { createCupTrainingResults } from '@/ui/modals/cupTrainingModal'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { createRaceHudHeader } from '@/ui/screens/raceHudHeader'

function snapshot(overrides: Partial<RaceSessionSnapshot['telemetry']> = {}): RaceSessionSnapshot {
  return {
    track: null, state: null, standings: [], result: null,
    setup: { car: 'blue', difficulty: 'normal', laps: 1, mode: 'time-trial', cupTraining: true },
    telemetry: {
      phase: 'running', elapsed: 120, countdown: 0, position: 1, vehicleCount: 1,
      lap: 5, totalLaps: 1, routeKind: 'circuit', currentLapTime: 12.12, lastLapTime: 23.45,
      bestLapTime: 23.45, trainingLapGap: -1.5, ...overrides,
    },
  }
}

it('shows unlimited laps, session timing and signed completed lap gap without a race meter', () => {
  const initial = snapshot()
  const hud = createRaceHudHeader({ snapshot: () => initial }, vi.fn())
  hud.renderRaceTiming(initial)
  expect(hud.element.querySelector('.race-training')?.getAttribute('data-ui-surface')).toBe('live')
  expect(hud.element.textContent).toContain('TRAINING')
  expect(hud.element.querySelector('[data-training-lap]')?.textContent).toBe('LAP 6')
  expect(hud.element.querySelector('[data-race-time]')?.textContent).toBe('00:12.120')
  expect(hud.element.querySelector('[data-training-last]')?.textContent).toBe('00:23.450')
  expect(hud.element.querySelector('[data-training-best]')?.textContent).toBe('00:23.450')
  expect(hud.element.querySelector('[data-training-gap]')?.textContent).toBe('−00:01.500')
  expect(hud.element.querySelector('[data-training-gap]')?.getAttribute('data-gap-tone')).toBe('ahead')
  expect(hud.element.querySelector('.race-progress-meter')).toBeNull()
  expect(hud.element.querySelector('[data-race-position]')).toBeNull()

  hud.renderRaceTiming(snapshot({ lap: 6, trainingLapGap: 2.0 }))
  expect(hud.element.querySelector('[data-training-gap]')?.textContent).toBe('+00:02.000')
  expect(hud.element.querySelector('[data-training-gap]')?.getAttribute('data-gap-tone')).toBe('behind')

  hud.renderRaceTiming(snapshot({ lap: 7, currentLapTime: null, lastLapTime: null, trainingLapGap: null }))
  expect(hud.element.querySelector('[data-training-gap]')?.textContent).toBe('—')
  expect(hud.element.querySelector('[data-training-gap]')?.getAttribute('data-gap-tone')).toBe('')
  expect(hud.element.querySelector('[data-race-time]')?.textContent).toBe('—')
})

it('shows run elapsed time for a point-to-point course', () => {
  const stage: RaceSessionSnapshot = {
    ...snapshot({ routeKind: 'point-to-point', elapsed: 55, currentLapTime: null }),
    setup: { car: 'blue', difficulty: 'normal', laps: 1, mode: 'time-trial', cupTraining: true },
  }
  const hud = createRaceHudHeader({ snapshot: () => stage }, vi.fn())
  hud.renderRaceTiming(stage)
  expect(hud.element.querySelector('[data-training-lap]')?.textContent).toBe('RUN TIME')
  expect(hud.element.querySelector('[data-race-time]')?.textContent).toBe('00:55.000')
})

it('training pause and terminal results offer only unmetered restart and Cup return actions', () => {
  const callbacks = { resume: vi.fn(), restart: vi.fn(), options: vi.fn(), abandon: vi.fn() }
  const pause = createPauseModal({
    ...callbacks, cupTraining: true, cupRestart: { remaining: 0, busy: true },
    garage: vi.fn(), exportRace: vi.fn(),
  })
  const restart = pause.querySelector<HTMLButtonElement>('[data-action="restart-race"]')
  expect(restart?.disabled).toBe(false)
  restart?.click()
  expect(callbacks.restart).toHaveBeenCalledOnce()
  expect(pause.querySelector('[data-action="race-options"]')).toBeNull()
  expect(pause.querySelector('[data-action="pause-garage"]')).toBeNull()
  expect(pause.querySelector('[data-action="export-race-diagnostics"]')).toBeNull()

  const track = OFFICIAL_CIRCUITS[0]?.track
  if (!track) throw new Error('Missing official course')
  const result = createCupTrainingResults(snapshot({ routeKind: 'point-to-point' }), {
    outcome: 'finished', trackId: track.id, trackName: track.name, playerPlace: 1, playerTime: 27.5,
    newRecord: false, standings: [], highScores: [],
  }, { retry: callbacks.restart, exit: callbacks.abandon })
  expect(result.textContent).toContain('00:27.500')
  expect(result.textContent).toContain('No Cup attempts, records or rewards are affected.')
  const footer = result.querySelector('.modal-footer')
  expect([...footer?.querySelectorAll('button') ?? []].map(button => button.textContent)).toEqual(['Back to Cup', 'Try again'])
  footer?.querySelector<HTMLButtonElement>('[data-action="retry-cup-training"]')?.click()
  footer?.querySelector<HTMLButtonElement>('[data-action="exit-cup-training"]')?.click()
  expect(callbacks.restart).toHaveBeenCalledTimes(2)
  expect(callbacks.abandon).toHaveBeenCalledOnce()
})
