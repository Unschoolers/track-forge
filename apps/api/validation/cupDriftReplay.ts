import { createDriftQuestTracker, type DriftQuestEvidence } from '@/domain/race/driftQuestEvidence'
import { GhostRecording } from '@/application/race/ghostRecording'
import { road, type Layout } from '@/domain/race/driftLayouts'
import { startDriftRun, stepDriftRun, type DriftRun } from '@/domain/race/driftRun'
import { mixedDriftGeometry } from '@/domain/race/mixedDriftLayout'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { decodeControls, validSetup, type ReplayControl, type ServerReplayOutcome as ReplayOutcome, type ReplaySetup } from '../src/verification/replayContract'
import { parseFrozenCup } from './compiledReplayTracks'

const MICROS_PER_SECOND = 1_000_000
const MIN_GHOST_FRAMES = 2

function finish(run: DriftRun, ghost: GhostRecording, routeKind: Layout['routeKind'], driftQuest: DriftQuestEvidence): ReplayOutcome {
  const finishTicks = run.ticks - 1 + (run.progress.finishFraction ?? 1)
  const timeMicros = Math.round(finishTicks * RACE_TICK_SECONDS * MICROS_PER_SECOND)
  const frames = ghost.finish(run.driver, timeMicros / MICROS_PER_SECOND)
  if (!frames || frames.length < MIN_GHOST_FRAMES || timeMicros < 1) throw new Error('Missing generated Drift ghost.')
  return { finished: true, ticks: run.ticks, timeMicros, frames, routeKind, direction: 'forward', driftPoints: run.score.banked, driftQuest }
}

/** Replay applied inputs on the same stock Drift simulation as the player session. */
export function simulateCupDriftReplay(content: string, setup: ReplaySetup, rawControls: unknown): ReplayOutcome {
  const seconds = setup.cup?.driftSeconds
  if (seconds === undefined || !validSetup(setup)) throw new Error('Invalid Cup Drift setup.')
  const { controls, ticks } = decodeControls(rawControls)
  if (controls.some(([, , , , recover]) => recover === 1))
    return { finished: false, reason: 'Recovery is unavailable in Cup Drift.' }
  const parsed = parseFrozenCup(content)
  if (!parsed.ok) return { finished: false, reason: parsed.message }
  const layout = mixedDriftGeometry(parsed.track, setup.laps, seconds)
  const run = startDriftRun(road(layout), setup.car, layout.laps, layout.seconds)
  if (ticks > run.limitTicks) return { finished: false, reason: 'Drift replay exceeds its time limit.' }
  return replayDrift(run, controls, ticks, layout.routeKind)
}

function replayDrift(run: DriftRun, controls: readonly ReplayControl[], ticks: number, routeKind: Layout['routeKind']): ReplayOutcome {
  const ghost = new GhostRecording(run.driver)
  const tracker = createDriftQuestTracker(run.course)
  let current = run
  for (const [count, steering, throttle, braking] of controls) {
    for (let index = 0; index < count; index++) {
      const before = current.score
      current = stepDriftRun(current, { steering, throttle, braking: braking === 1 })
      tracker.step(before, current.score, current.progress.inBounds, false)
      if (current.status !== 'driving') return terminalOutcome(current, ghost, ticks, routeKind, tracker.result())
      ghost.sample(current.driver, current.ticks * RACE_TICK_SECONDS)
    }
  }
  return { finished: false, reason: 'Drift replay ended before finish.' }
}

function terminalOutcome(run: DriftRun, ghost: GhostRecording, ticks: number, routeKind: Layout['routeKind'], driftQuest: DriftQuestEvidence): ReplayOutcome {
  if (run.status !== 'finished') return { finished: false, reason: 'Drift replay did not finish in time.' }
  if (run.ticks !== ticks) return { finished: false, reason: 'Drift replay contains controls after finish.' }
  return finish(run, ghost, routeKind, driftQuest)
}
