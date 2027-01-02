import type { SurfaceWeathering } from '@/domain/race/weather'
import type { ReadPoster } from './modals/promotion'
import type { ReadFraming } from './components/seasonCardScene'
import type { MarketplaceImportRequest } from '@/application/library/trackLibraryTransactions'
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
  driftProof?(track: Track): import('@/domain/race/driftPublicationProof').DriftPublicationProof | undefined
  snapshot(): AppSnapshot
  dispatch(command: AppCommand): void
  selectSeasonBackground?(backgroundId: string | null): Promise<void>
  testDriveShop?(command: Extract<AppCommand, { type: 'test-drive-shop' }>, signal: AbortSignal): Promise<void>
  importMarketplaceTrack?(request: MarketplaceImportRequest): Promise<void>
  importInboxChallenge?(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean, messageId: string): Promise<void>
  persistPublishedShortCode?(id: TrackId, shortCode: string): Promise<void>
  subscribe(listener: (snapshot: AppSnapshot) => void): Unsubscribe
}

export interface UiRuntime {
  readonly bindings?: import('./modals/optionsContracts').BindingSettings
  readonly homeDialogue?: ReturnType<typeof import('@/application/homeDialogue').createHomeDialogue>
  readonly readPoster?: ReadPoster
  readonly readCardFraming?: ReadFraming
  readonly secureAccount?: () => Promise<void>
  readonly cloudProgress?: CloudProgressPort
  readonly playOnline?: () => void
  readonly syncDevice?: (recoverMissing?: boolean) => Promise<string>
  readonly cloudSyncInfo?: () => CloudSyncInfo
  readonly subscribeCloudSync?: (listener: () => void) => () => void
  readonly disableDeviceSync?: () => void
  readonly enableDeviceSync?: (owner: string) => void
  readonly careerAccountReady?: () => void
  readonly exitApp?: () => Promise<void>
  readonly nearby?: NearbyRace | undefined
  readonly nearbyConnections?: NearbyConnectionModes
  readonly playVictoryFireworks?: PlayVictoryFireworks
  readonly raceSession: RaceSessionPort
  readonly frameDiagnostics?: () => unknown
  readonly raceControls: RaceControlsPort
  readonly feedback: FeedbackPort
  readonly raceCameraRotation?: () => number | undefined
  readonly geometry: TrackGeometryService
  readonly editorViewport?: {
    readonly camera: () => { x: number; y: number; zoom: number } | null
    readonly aim: (active: boolean) => void
  }
  readonly prepareRace?: (track: Track, geometry: TrackGeometry, lighting: LightingMode, surface?: SurfaceWeathering) => () => void
  readonly previewAudioVolume?: (setting: AudioVolumeSetting, volume: number) => void
  readonly updateProvider?: UpdateProvider
}
