import { isCarId, type CarId, type Track } from '@/domain/model'
import { driftTrack, type Layout } from '@/domain/race/driftLayouts'
import { DriftTrial, type DriftTrialInputCapture } from '@/domain/race/driftTrial'
import { mixedDriftLayout } from '@/domain/race/mixedDriftLayout'
import type { Preferences } from '@/application/ports/storage'
import type { RaceSetup } from './raceSessionTypes'

/** Use the verifier's flat geometry while retaining the frozen course's identity and appearance. */
export function prepareFrozenDriftCourse(track: Track, laps: number, seconds: number): Track {
  const flat = driftTrack(mixedDriftLayout(track, laps, seconds))
  return { ...track, points: flat.points, terrain: flat.terrain }
}

type DriftPreferences = Pick<Preferences, 'driftBuilds' | 'pedalMode'>

export function playerDriftTrial(seconds: number, car: CarId, preferences: DriftPreferences, capture?: DriftTrialInputCapture) {
  return new DriftTrial(seconds, preferences.driftBuilds?.[car], preferences.pedalMode !== 'manual', capture)
}

export function prepareDriftPreview(layout: Layout, car: CarId, preferences: DriftPreferences,
  capture?: DriftTrialInputCapture, presentation?: Pick<RaceSetup, 'lighting' | 'weather'>) {
  if (!isCarId(car)) throw new RangeError('Unknown drift car')
  const track = driftTrack(layout)
  const setup: RaceSetup = {
    car, difficulty: 'normal', laps: layout.laps, lighting: presentation?.lighting ?? track.lighting, mode: 'time-trial',
    ...(presentation?.weather ? { weather: presentation.weather } : {}),
    editorTestDrive: true,
    driftTrial: playerDriftTrial(layout.seconds, car, preferences, capture),
  }
  return { track, setup }
}
