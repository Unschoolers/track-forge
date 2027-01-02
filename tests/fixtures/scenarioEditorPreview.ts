import { vi } from 'vitest'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import { createScenarioRace } from './scenarioRaceSession'
import { raceFeedback } from './raceFeedback'
import { newQuestLedger } from '@/domain/progression/quests'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'

export function previewAccount(accountKind: CloudAccount['accountKind'] = 'registered'): CloudAccount {
  return {
    userId: 'driver', accountKind, progress: {
      driverProgress: { totalXp: 0, mastery: {} }, ledger: newQuestLedger(0),
      equippedOutfits: {}, ownedOutfits: [], revision: 1, legacyImported: true,
    },
  }
}

export function createEditorPreviewRace() {
  const scores = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghosts = { load: vi.fn(() => null), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const feedback = raceFeedback()
  const drivingTicks = vi.fn()
  const flushDrivingTime = vi.fn()
  const geometry = new TrackGeometryService()
  const race = createScenarioRace(scores, { geometry, ghostStore: ghosts, drivingTicks, flushDrivingTime, feedback })
  return { race, geometry, scores, ghosts, drivingTicks, flushDrivingTime, handleFeedback: feedback.handle }
}
