import type { PlaygroundLevel, PlaygroundRun } from '@/domain/playground/model'
import { ARCADE_BUILD, ARCADE_PROOF_VERSION, scoreableArcadeRun } from '@/domain/playground/proof'
import { createPlaygroundRun } from '@/domain/playground/run'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { ProofCapture } from '@/application/race/proofCapture'
import { preparePlayground } from './prepare'

function recordArcadeRun(game: PlaygroundRun): { game: PlaygroundRun; proof: () => unknown } {
  let capture = new ProofCapture(ARCADE_BUILD)
  let fixedTicks = true
  return {
    game: {
      ...game,
      reset() {
        game.reset()
        capture = new ProofCapture(ARCADE_BUILD)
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
      return result.status === 'complete' ? { version: ARCADE_PROOF_VERSION, controls: result.controls } : undefined
    },
  }
}

export function prepareArcadeAttempt(level: PlaygroundLevel, geometry: TrackGeometryService) {
  const preview = preparePlayground(level, ARCADE_BUILD, geometry)
  if ('error' in preview) return preview
  const { game, proof } = recordArcadeRun(createPlaygroundRun(level.rules))
  return { track: preview.track, setup: { ...preview.setup, playground: game }, proof }
}
