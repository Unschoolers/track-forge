import type { Preferences } from '@/application/ports/storage'
import type { ArcadeBuild } from '@/domain/playground/arcade'
import { hasCoinFinish, type PlaygroundLevel, type PlaygroundRun } from '@/domain/playground/model'
import { ARCADE_BUILD, arcadeProofVersion, scoreableArcadeRun } from '@/domain/playground/proof'
import { createPlaygroundRun } from '@/domain/playground/run'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { ProofCapture } from '@/application/race/proofCapture'
import { preparePlayground } from './prepare'

function recordArcadeRun(level: PlaygroundLevel, build: ArcadeBuild): { game: PlaygroundRun; proof: () => unknown } {
  const version = arcadeProofVersion(level)
  const game = createPlaygroundRun(level.rules, version, hasCoinFinish(level))
  const setup = { ...ARCADE_BUILD, ...build }
  let capture = new ProofCapture(setup)
  let fixedTicks = true
  return {
    game: {
      ...game,
      reset() {
        game.reset()
        capture = new ProofCapture(setup)
        fixedTicks = true
      },
      step(state, input, deltaSeconds) {
        const frame = game.step(state, input, deltaSeconds, capture.random)
        if (frame.state === state) return frame
        fixedTicks &&= deltaSeconds === RACE_TICK_SECONDS
        capture.record(input, frame.state.tick)
        const progress = game.read()
        if (progress.outcome) capture.finish(fixedTicks && scoreableArcadeRun(game.rules, progress))
        return frame
      },
    },
    proof() {
      const result = capture.snapshot()
      return result.status === 'complete' ? { version, build, controls: result.controls } : undefined
    },
  }
}

export function prepareArcadeAttempt(level: PlaygroundLevel, geometry: TrackGeometryService, driver: Pick<Preferences, 'car' | 'playerBuilds'>) {
  const preview = preparePlayground(level, { ...driver, difficulty: ARCADE_BUILD.difficulty }, geometry)
  if ('error' in preview) return preview
  const { car, playerTuning } = preview.setup
  const build = { car, ...(playerTuning ? { playerTuning } : {}) }
  const { game, proof } = recordArcadeRun(level, build)
  return { track: preview.track, setup: { ...preview.setup, playground: game }, proof }
}
