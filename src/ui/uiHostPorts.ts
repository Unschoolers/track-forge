import type { RankedPublication } from '@/application/race/rankedRaceFlow'
import type { CloudProgressPort, CloudSyncInfo } from '@/application/progression/cloudProgress'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { NearbyConnectionModes } from '@/infrastructure/multiplayer/selectNearbyConnection'
import type { LightingMode, Track, TrackId } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Unsubscribe } from '@/application/eventBus'
import type { AudioVolumeSetting } from '@/application/audioVolume'
import type { UpdateProvider } from '@/application/updates/updateProvider'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { RaceControlsPort } from '@/application/ports/input'
import type { PlayVictoryFireworks } from '@/ui/components/victoryCelebration'
import type { FeedbackPort } from '@/application/ports/feedback'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'

export interface UiControllerPort {
  snapshot(): AppSnapshot
  dispatch(command: AppCommand): void
  importMarketplaceTrack?(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean, shortCode?: string, intent?: 'race', publication?: RankedPublication): Promise<void>
  importInboxChallenge?(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean, messageId: string): Promise<void>
  persistPublishedShortCode?(id: TrackId, shortCode: string): Promise<void>
  subscribe(listener: (snapshot: AppSnapshot) => void): Unsubscribe
}

export interface UiRuntime {
  readonly cloudProgress?: CloudProgressPort
  readonly syncDevice?: (recoverMissing?: boolean) => Promise<string>
  readonly cloudSyncInfo?: () => CloudSyncInfo
  readonly subscribeCloudSync?: (listener: () => void) => () => void
  readonly disableDeviceSync?: () => void
  readonly enableDeviceSync?: (owner: string) => void
  readonly exitApp?: () => Promise<void>
  readonly nearby?: NearbyRace | undefined
  readonly nearbyConnections?: NearbyConnectionModes
  readonly playVictoryFireworks?: PlayVictoryFireworks
  readonly raceSession: RaceSessionPort
  readonly frameDiagnostics?: () => unknown
  readonly raceControls: RaceControlsPort
  readonly feedback: FeedbackPort
  readonly geometry: TrackGeometryService
  readonly prepareRace?: (track: Track, geometry: TrackGeometry, lighting: LightingMode, snow?: boolean) => () => void
  readonly previewAudioVolume?: (setting: AudioVolumeSetting, volume: number) => void
  readonly updateProvider?: UpdateProvider
}
