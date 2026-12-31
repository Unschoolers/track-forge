import type { Track } from '@/domain/model'
import { circuit, sprint } from '@/domain/race/driftLayouts'
import { trackFromDriftLayout } from '@/domain/track/driftTrack'

export const DRIFT_PRACTICE = [trackFromDriftLayout(sprint, 'S-bend'), trackFromDriftLayout(circuit, 'Parking loop')]

export function driftPractice(track: Track) {
  return Boolean(track.drift && DRIFT_PRACTICE.includes(track))
}
