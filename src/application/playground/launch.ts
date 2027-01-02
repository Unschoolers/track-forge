import { hasCoinFinish, type PlaygroundLevel } from '@/domain/playground/model'
import { arcadeProofVersion } from '@/domain/playground/proof'
import { createPlaygroundRun } from '@/domain/playground/run'
import type { Preferences } from '@/application/ports/storage'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { preparePlayground } from './prepare'

export function prepareAttempt(level: PlaygroundLevel, preferences: Preferences, geometry: TrackGeometryService) {
  const preview = preparePlayground(level, preferences, geometry)
  if ('error' in preview) return preview
  return {
    track: preview.track,
    setup: { ...preview.setup, playground: createPlaygroundRun(level.rules, arcadeProofVersion(level), hasCoinFinish(level)) },
  }
}
