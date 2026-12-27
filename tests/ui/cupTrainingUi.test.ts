// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { OFFICIAL_CIRCUITS } from '@/domain/track/officialCircuits'
import { createResultsModal } from '@/ui/modals/resultsModal'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { createRaceHudHeader } from '@/ui/screens/raceHudHeader'

function snapshot(overrides: Partial<RaceSessionSnapshot['telemetry']> = {}): RaceSessionSnapshot {
  return {
    track: null, state: null, standings: [], result: null,
    setup: { car: 'blue', difficulty: 'normal', laps: 3, mode: 'time-trial', cupTraining: true },
    telemetry: {
      phase: 'running', elapsed: 120, countdown: 0, position: 1, vehicleCount: 1,
      lap: 1, totalLaps: 3, trainingBestRace: 78, routeKind: 'circuit', currentLapTime: 12.12, lastLapTime: 23.45,
      bestLapTime: 23.45, trainingLapGap: -1.5, ...overrides,
    },
  }
}

it('adds session timing and signed lap gap to the standard race HUD', () => {
  const initial = snapshot()
  const hud = createRaceHudHeader({ snapshot: () => initial }, vi.fn())
  hud.renderRaceTiming(initial)
  expect(hud.element.querySelector('.race-training')?.getAttribute('data-ui-surface')).toBe('live')
  expect(hud.element.textContent).toContain('TRAINING')
  expect(hud.element.querySelector('[data-race-lap]')?.textContent).toBe('2/3')
  expect(hud.element.querySelector('[data-race-time]')?.textContent).toBe('02:00.000')
  expect(hud.element.querySelector('[data-training-last]')?.textContent).toBe('00:23.450')
  expect(hud.element.querySelector('[data-training-best]')?.textContent).toBe('00:23.450')
  expect(hud.element.querySelector('[data-training-gap]')?.textContent).toBe('−00:01.500')
  expect(hud.element.querySelector('[data-training-gap]')?.getAttribute('data-gap-tone')).toBe('ahead')
  expect(hud.element.querySelector('.race-progress-meter')).not.toBeNull()
  expect(hud.element.querySelector('[data-race-position]')).not.toBeNull()

  hud.renderRaceTiming(snapshot({ lap: 2, trainingLapGap: 2.0 }))
  expect(hud.element.querySelector('[data-training-gap]')?.textContent).toBe('+00:02.000')
  expect(hud.element.querySelector('[data-training-gap]')?.getAttribute('data-gap-tone')).toBe('behind')

  hud.renderRaceTiming(snapshot({ lap: 0, currentLapTime: null, lastLapTime: null, trainingLapGap: null }))
  expect(hud.element.querySelector('[data-training-gap]')?.textContent).toBe('—')
  expect(hud.element.querySelector('[data-training-gap]')?.getAttribute('data-gap-tone')).toBe('')
  expect(hud.element.querySelector('[data-training-race]')?.textContent).toBe('01:18.000')
})

it('shows run elapsed time for a point-to-point course', () => {
  const stage: RaceSessionSnapshot = {
    ...snapshot({ routeKind: 'point-to-point', lap: 0, totalLaps: 1, elapsed: 55, currentLapTime: null }),
    setup: { car: 'blue', difficulty: 'normal', laps: 1, mode: 'time-trial', cupTraining: true },
  }
  const hud = createRaceHudHeader({ snapshot: () => stage }, vi.fn())
  hud.renderRaceTiming(stage)
  expect(hud.element.querySelector('[data-race-lap]')?.textContent).toBe('0%')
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
  const result = createResultsModal({
    outcome: 'finished', trackId: track.id, trackName: track.name, playerPlace: 1, playerTime: 27.5,
    newRecord: false, practiceOnly: true, ghostTime: 29, standings: [], highScores: [],
  }, { training: snapshot({ trainingBestRace: 27.5 }).telemetry, retry: callbacks.restart, home: callbacks.abandon })
  expect(result.textContent).toContain('GHOST BEATEN')
  expect(result.textContent).toContain('00:27.500')
  expect(result.querySelector('[data-training-race]')?.textContent).toBe('00:27.500')
  const footer = result.querySelector('.modal-footer')
  expect([...footer?.querySelectorAll('button') ?? []].map(button => button.textContent)).toEqual(['Restart', 'Exit Training'])
  footer?.querySelector<HTMLButtonElement>('[data-action="retry-cup-training"]')?.click()
  footer?.querySelector<HTMLButtonElement>('[data-action="exit-cup-training"]')?.click()
  expect(callbacks.restart).toHaveBeenCalledTimes(2)
  expect(callbacks.abandon).toHaveBeenCalledOnce()
})
