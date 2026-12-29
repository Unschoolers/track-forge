import type { Track } from '../model.js'
import { encodeTrackZones } from './sceneryZonesCodec.js'
import { TRACK_EXPORT_FORMAT, trackExportFormatVersion } from './trackCodec.js'

export function encodeTrackFile(track: Track): string {
  return JSON.stringify({ format: TRACK_EXPORT_FORMAT, formatVersion: trackExportFormatVersion(track), track: encodeTrackZones(track) })
}

/** The editable course alone. Signatures and optional ghost replies have their own transfer checks. */
export function trackFileContent(track: Track): string {
  const course = { ...track }
  delete course.signedSource
  delete course.signedChallengeSource
  delete course.inboxCourse
  delete course.inboxChallengeOrigin
  delete course.creatorChallenge
  return encodeTrackFile(course)
}
