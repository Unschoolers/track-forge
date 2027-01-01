// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { DriftGhost } from '@/application/race/driftGhost'
import { createDriftHeader } from '@/ui/screens/driftHud'
import { requireFixture } from '../fixtures/requireFixture'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { road, sprint } from '@/domain/race/driftLayouts'
import { DriftTrial } from '@/domain/race/driftTrial'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import type { RaceState } from '@/domain/race/raceState'
import { createRaceHudFeedback } from '@/ui/screens/raceHudCues'
import { driftSprintInputs } from '../fixtures/driftInputs'

const inputs = driftSprintInputs.flatMap(([ticks, steering, brakeTicks]) =>
  Array.from({ length: ticks }, (_, i) => ({ steering, throttle: 1, braking: i < brakeTicks })))
const random = { next: () => 0.5 }

function snapshot(driftTrial: DriftTrial, state: RaceState): RaceSessionSnapshot {
  return {
    track: null, state, standings: [], result: null,
    setup: { car: 'blue', difficulty: 'normal', laps: 1, mode: 'time-trial', driftTrial },
    telemetry: { phase: state.phase, elapsed: state.elapsed, countdown: 0, position: 1, vehicleCount: 1, lap: 0,
      totalLaps: 1, routeKind: 'point-to-point', routeProgress: 0 },
  }
}

it.each([false, true])('keeps the scoring cue through three light brake taps with auto acceleration %s', auto => {
  const trial = new DriftTrial(sprint.seconds, undefined, auto)
  const race = createRace({ path: road(sprint), playerCar: 'blue', difficulty: 'normal', laps: 1 })
  let state: RaceState = { ...trial.initialize(race), phase: 'running', countdown: 0 }
  const hud = createRaceHudFeedback()
  const visible = (frame: RaceState) => {
    hud.updateDriftCue(snapshot(trial, frame), frame.vehicles[0])
    return hud.slide.classList.contains('visible')
  }
  const entry = auto ? 110 : 111
  for (const input of inputs.slice(0, entry)) {
    state = trial.step(state, input, RACE_TICK_SECONDS, random).state
    expect(visible(state)).toBe(trial.read().score.pending > 0)
  }
  expect(trial.read().score.pending).toBe(20)
  for (const [tick, input] of inputs.slice(entry, entry + 24).entries()) {
    const braking = tick % 8 < 3
    state = trial.step(state, { ...input, braking }, RACE_TICK_SECONDS, random).state
    expect(trial.read().score.ticksSinceScore).toBe(0)
    expect(visible(state)).toBe(true)
    expect(hud.slide.textContent).toBe('DRIFT')
  }
  expect(trial.read().score.pending).toBe(60)
  expect(visible({ ...state, paused: true })).toBe(false)
  expect(visible({ ...state, phase: 'finished' })).toBe(false)
  expect(visible(trial.recover(state))).toBe(false)
})

it('compares banked points at the same elapsed time and hides the gap without a PB', () => {
  const trial = new DriftTrial(sprint.seconds)
  const race = createRace({ path: road(sprint), playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const initial = snapshot(trial, trial.initialize(race))
  const ghost = new DriftGhost({ car: 'blue', score: 200, time: 10, frames: [], scores: [[0, 0], [2, 90], [8, 200]] })
  const hud = createDriftHeader({ snapshot: () => initial }, vi.fn())
  const gap = requireFixture(hud.element.querySelector<HTMLElement>('[data-race-ghost-gap]'))
  hud.renderRaceTiming(initial)
  expect(gap.hidden).toBe(true)
  const setup = { ...requireFixture(initial.setup), soloDriftGhost: ghost }
  hud.renderRaceTiming({ ...initial, setup, telemetry: { ...initial.telemetry, elapsed: 4 } })
  expect(gap.hidden).toBe(false)
  expect(gap.textContent).toBe('PB -90')
  expect(gap.dataset.gapTone).toBe('behind')
  hud.renderRaceTiming({ ...initial, setup, telemetry: { ...initial.telemetry, elapsed: 12 } })
  expect(gap.textContent).toBe('PB -200')
})

it('uses the shared Nearby clock and leaves the bank and pending slide visible beside live position', () => {
  const trial = new DriftTrial(sprint.seconds)
  const state = trial.initialize(createRace({ path: road(sprint), playerCar: 'blue', difficulty: 'normal', laps: 1 }))
  const initial = snapshot(trial, state)
  const live = { ...initial, setup: { ...requireFixture(initial.setup), mode: 'nearby' as const },
    telemetry: { ...initial.telemetry, elapsed: sprint.seconds - 2.5, positionKnown: false } }
  const hud = createDriftHeader({ snapshot: () => live }, vi.fn())
  hud.renderRaceTiming(live)
  expect(hud.element.textContent).toContain('LIVE')
  expect(hud.element.querySelector('.race-clock')?.textContent).toBe('2.5 s')
  hud.renderRaceTiming({ ...live, telemetry: { ...live.telemetry, positionKnown: true, position: 2, vehicleCount: 8 } })
  expect(hud.element.textContent).toContain('POS 2/8')
  expect(hud.element.querySelector('.race-lap-value')?.textContent).toBe('+0')
})
