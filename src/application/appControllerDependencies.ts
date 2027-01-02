import type { FeedbackPort } from '@/application/ports/feedback'
import type { PersonalSync } from '@/application/progression/personalSync'
import type { CloudRewardQueue } from '@/application/progression/cloudRewardQueue'
import type { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { CupStore, KeyValueStore, LastRaceStore, PreferencesStore, ScoreStore, TrackStore } from '@/application/ports/storage'
import type { TrackId } from '@/domain/model'

export interface AppControllerDependencies {
  readonly driftBests?: import('./ports/driftBestStore').DriftBestStore
  readonly driftProofs?: import('./ports/driftPublicationProofStore').DriftPublicationProofStore
  readonly arcadeStore?: () => Promise<import('./ports/playgroundStore').PlaygroundStore>
  readonly feedback?: Pick<FeedbackPort, 'handle'> | undefined
  readonly nearby?: NearbyRace | undefined
  readonly lastRaceStore?: LastRaceStore
  readonly weeklyCupMenuStorage?: KeyValueStore
  readonly cupStore?: CupStore
  readonly cloudProgress?: CloudProgressPort
  readonly rankedProofStore?: import('./ports/rankedProofStore').RankedProofStore
  readonly careerDiagnosticStorage?: KeyValueStore
  readonly cloudActivityQueue?: CloudActivityQueue
  readonly cloudRewardQueue?: CloudRewardQueue
  readonly personalSync?: Pick<PersonalSync, 'enabled' | 'sync'> & Partial<Pick<PersonalSync, 'needsSync'>>
  readonly receivedGhosts?: ReceivedChallengeGhostStore
  readonly localSigner?: () => Promise<string>
  readonly trackStore: TrackStore
  readonly scoreStore: ScoreStore
  readonly preferencesStore: PreferencesStore
  readonly raceSession: RaceSessionPort
  readonly geometry: TrackGeometryService
  readonly isOnline?: () => boolean
  readonly now?: () => number
  readonly createTrackId?: () => TrackId
  readonly createCreatorId?: () => string
}
