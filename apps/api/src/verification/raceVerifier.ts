import { LocalVerifier } from './localVerifier.js'
import type { ReplayVerifier } from './replayVerifier.js'

// One explicit production composition point. Switch this adapter only after
// provisioning and validating a separate service; never silently fall back.
export const raceVerifier: ReplayVerifier = new LocalVerifier()
