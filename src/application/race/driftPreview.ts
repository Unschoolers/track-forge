import { isCarId, type CarId } from '@/domain/model'
import { driftTrack, type Layout } from '@/domain/race/driftLayouts'
import { DriftTrial } from '@/domain/race/driftTrial'
import type { DriftBuild } from '@/domain/race/driftBuild'
import type { RaceSetup } from './raceSessionTypes'

export function prepareDriftPreview(layout: Layout, car: CarId, build?: DriftBuild) {
  if (!isCarId(car)) throw new RangeError('Unknown drift car')
  const track = driftTrack(layout)
  const setup: RaceSetup = {
    car, difficulty: 'normal', laps: layout.laps, lighting: track.lighting, mode: 'time-trial',
    editorTestDrive: true, driftTrial: new DriftTrial(layout.seconds, build),
  }
  return { track, setup }
}
