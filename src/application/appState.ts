import type { DriftRules } from '@/domain/model'
import type { SavedDriftCourse } from './ports/driftCourseStore'
import type { SavedPlayground } from './ports/playgroundStore'
import type { PlaygroundLevel, PlaygroundProgress } from '@/domain/playground/model'
import type { ArcadeCard } from '@/domain/playground/arcade'
import type { ZoneBrush } from '@/domain/editor/zoneBrush'
import type { TextureBrush } from '@/domain/track/texturePaint'
import type { RoadDecorationBrush } from '@/domain/track/roadDecoration'
import type { VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import type { SeasonBackgroundAward } from '@/domain/progression/seasonBackground'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkinId'
import type { PlayerIdentity } from './multiplayer/playerIdentity'
import type { MasteryOverview } from '@/application/progression/masteryRecommendations'
import type { CareerRunStatus } from '@/application/progression/driverRaceTransport'
import type { DriverProgressSnapshot } from '@/domain/progression/driverXp'
import type { RankedRunStatus } from '@/application/race/rankedRaceFlow'
import type { InboxNotificationTarget } from '@/domain/notifications/pushNotificationTap'
import type { InboxAction } from '@/domain/progression/inbox'
import type { PlayerBuilds } from '@/domain/race/playerStatAllocation'
import type { QuestClaim, QuestPeriod } from '@/domain/progression/quests'
import type { PaintChoice, PaintColor, PaintReward } from '@/domain/progression/carPaint'
import type { CarId } from '@/domain/model'
import type { QuestSnapshot } from '@/application/progression/questService'
import type { ScenerySelection, SceneryVariant } from '@/domain/track/sceneryTransform'
import { sceneryKindBelongsToEnvironment } from '@/domain/track/trackEnvironment'
import type { SceneryProp, SceneryPropKind, TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { TimeMedal } from '@/application/race/raceRecords'
import type { TrainingSetupComparison } from '@/application/race/trainingSetupComparison'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { CircuitCup, CupProgress, CupMenuView } from '@/application/race/circuitCup'
import type { Preferences } from '@/application/ports/storage'
import type { ScoreEntry } from '@/application/ports/storage'
import type { TerrainBrushRadius } from '@/domain/config'
import type {
  EditorCommand,
  EditorState,
} from '@/domain/editor/editorState'
/** Application navigation state; host adapters consume this instead of owning it. */
export type AppMode = 'home' | 'editor' | 'race'
import type { WeatherId } from '@/domain/race/weather'
import type { CreatorGhostChallenge, LightingMode, RoadStructure, RouteKind, Track, TrackId, Tree } from '@/domain/model'
import type {
  EditorCommandRejection,
} from '@/domain/editor/editorConstraints'
import type { TerrainBrushMode } from '@/domain/editor/terrainBrush'
import type {
  EditorSurface,
  EditorCameraAction,
  EditorTool,
} from '@/domain/editor/editorGeometry'

export type TrackLibraryPurpose = 'edit' | 'race' | 'nearby' | 'nearby-host' | 'cup'

type TrackLibraryOverlay = {
  readonly type: 'track-library'
  readonly purpose: TrackLibraryPurpose
  readonly cupReturnTo?: 'nearby'
  readonly cupView?: 'custom' | 'nearby'
}

export type OverlayReturn =
  | { readonly type: 'none' }
  | TrackLibraryOverlay
  | { readonly type: 'editor-menu' }
  | { readonly type: 'editor-exit' }

export type TrackShareReturn = TrackLibraryOverlay | { readonly type: 'editor-menu' } | { readonly type: 'results' } | { readonly type: 'friends' }

type TrackMarketOverlay = { readonly type: 'track-market'; readonly returnTo?: 'home' | 'nearby' | 'race-library' }
export type CareerOverlay = { readonly type: 'career'; readonly owner: string; readonly tab: 'rewards' | 'mastery' }
export type RaceSetupReturn = CareerOverlay | { readonly type: 'track-library'; readonly purpose: 'edit' } | TrackMarketOverlay | { readonly type: 'inbox' }
export type RaceSetupOverlay = { readonly type: 'race-setup'; readonly returnTo?: RaceSetupReturn }

export type OptionsOverlay = {
  readonly type: 'options'
  readonly returnTo: 'home' | 'editor' | 'race' | 'race-setup'
  readonly tab?: 'updates' | 'profile'
  readonly raceSetupReturn?: RaceSetupReturn
}

export interface CupRivalChoice {
  readonly rival: VerifiedCupRival
  readonly rivalName: string
}

export interface WeeklyCupReview extends CupRivalChoice {
  readonly week: number
  readonly revision: string
  readonly attemptId: string | null
}

export interface WeeklyCupPreparation extends WeeklyCupReview {
  readonly owner: string
  readonly epoch: number | undefined
}

export interface GarageDriftDraft {
  readonly tab: 'race' | 'drift'
  readonly builds: import('@/domain/race/driftBuild').DriftBuilds
}

type ArcadeOverlay = { readonly type: 'arcade'; readonly card?: ArcadeCard; readonly result?: PlaygroundProgress; readonly proof?: unknown }
type StandardGarageReturn = 'home' | 'race-setup' | 'cup' | 'results' | 'pause' | 'nearby'

type GarageOverlay = ({ readonly returnTo: Exclude<StandardGarageReturn, 'nearby'> }
  | { readonly returnTo: 'nearby'; readonly nearbyDrift?: true }
  | { readonly returnTo: 'drift'; readonly editor: DriftOverlay }
  | { readonly returnTo: 'arcade'; readonly arcadeReturn: ArcadeOverlay; readonly car: CarId }) & {
  readonly driftDraft?: GarageDriftDraft
  readonly preparation?: WeeklyCupPreparation
  readonly type: 'garage'; readonly shop?: 'home' | 'paint' | 'collection'; readonly restoreTab?: 'paint' | 'collection'; readonly raceSetupReturn?: RaceSetupReturn; readonly showCards?: true; readonly draft?: PlayerBuilds; readonly restoreShop?: ShopAppearance; readonly car?: CarId; readonly stockCup?: true; readonly tunedCup?: true; readonly weeklyCup?: { readonly week: number; readonly owner: string; readonly configuration?: WeeklyCupConfiguration } }

export type InboxNotificationNavigation = InboxNotificationTarget & { readonly owner: string; readonly epoch: number | undefined }

type DriftSource = 'race' | 'edit' | 'home'
export interface DriftDraft extends DriftRules {
  readonly issue: string | undefined
}

export interface DriftOverlay {
  readonly source?: DriftSource
  readonly course?: SavedDriftCourse
  readonly type: 'drift'
  readonly layout?: import('@/domain/race/driftLayouts').Layout
  readonly car?: CarId
  readonly solo?: true
  readonly lighting?: LightingMode
  readonly weather?: WeatherId
  /** Missing means no finish yet, null means a read failed for this build. */
  readonly bests?: Readonly<Partial<Record<CarId, import('./ports/driftBestStore').DriftBest | null>>>
  readonly result?: {
    readonly verification?: import('./progression/soloDriftTransport').DriftVerification
    readonly skillGoal?: import('@/domain/race/driftSkillGoal').DriftSkillGoal
    readonly ghostUnavailable?: true
    readonly newBest?: true
    readonly previousBest?: import('./ports/driftBestStore').DriftBest
    readonly bestUnavailable?: true
    readonly finished: boolean
    readonly score: number
    readonly bestSlide: number
    readonly elapsed: number
    readonly scoringSeconds: number
  }
}

export type AppOverlay =
  | DriftOverlay
  | GarageOverlay
  | { readonly type: 'profile-avatar'; readonly returnTo: OptionsOverlay }
  | { readonly type: 'profile-topper'; readonly returnTo: OptionsOverlay }
  | { readonly type: 'racer-collection'; readonly returnTo: OptionsOverlay | { readonly type: 'cup'; readonly returnTo?: 'nearby'; readonly view?: CupMenuView } | { readonly type: 'inbox' } | { readonly type: 'none' } }
  | { readonly type: 'inbox'; readonly notification?: InboxNotificationNavigation }
  | { readonly type: 'friends'; readonly requests?: true }
  | { readonly type: 'promotion'; readonly owner: string; readonly campaign: string }
  | { readonly type: 'forge-pass'; readonly owner: string }
  | { readonly type: 'quests'; readonly period?: QuestPeriod }
  | CareerOverlay
  | { readonly type: 'racer-reward'; readonly owner: string; readonly week: number }
  | { readonly type: 'account-welcome' }
  | { readonly type: 'none' }
  | { readonly type: 'app-exit' }
  | TrackLibraryOverlay
  | { readonly type: 'track-delete'; readonly track: Track; readonly returnTo: TrackLibraryOverlay }
  | {
      readonly type: 'track-name'
      readonly purpose: 'create' | 'rename' | 'save-as' | 'first-save'
      readonly returnTo: OverlayReturn
    }
  | { readonly type: 'player-name'; readonly returnTo?: OptionsOverlay; readonly draft?: string; readonly avatarDraft?: string | null; readonly saving?: true }
  | RaceSetupOverlay
  | { readonly type: 'cup'; readonly returnTo?: 'nearby'; readonly view?: CupMenuView; readonly preparation?: WeeklyCupPreparation }
  | TrackMarketOverlay
  | { readonly type: 'track-publication'; readonly track: Track; readonly returnTo: TrackShareReturn }
  | { readonly type: 'nearby'; readonly rematch?: true; readonly confirmLeave?: true; readonly leaveReturnTo?: 'pause' | 'results' | 'cup-final'; readonly shareReturnTo?: TrackShareReturn }
  | { readonly type: 'track-share'; readonly track: Track; readonly challenge?: CreatorGhostChallenge | undefined; readonly friendId?: string | undefined; readonly returnTo: TrackShareReturn }
  | { readonly type: 'editor-menu'; readonly section?: 'review' }
  | ArcadeOverlay
  | { readonly type: 'editor-exit' }
  | OptionsOverlay
  | { readonly type: 'pause' }
  | { readonly type: 'results'; readonly trainingSetupComparison?: TrainingSetupComparison }
  | { readonly type: 'cup-final' }

export interface AppSnapshot {
  /** Public cosmetic practice, scoped to the current profile and held only in memory. */
  /** Confirmed account appearance remains available during temporary network loss. */
  readonly selectedSeasonBackground?: SeasonBackgroundAward | undefined
  readonly raceShopAppearances?: Readonly<Record<CarId, ShopAppearance>> | undefined
  readonly shopTrial?: true | undefined
  /** Where a transient drive returns. Solo Drift supports normal pause and resume. */
  readonly previewOrigin?: 'editor' | 'solo-drift' | undefined
  /** Fixed published Arcade challenge while a run is active. */
  readonly arcade?: ArcadeCard | undefined
  readonly driftAvailable?: true | undefined
  readonly playgroundAuthor?: true | undefined
  readonly profileAvatarAccount?: string | undefined
  readonly rankedSetupAvailable?: boolean | undefined
  readonly rankedRun?: RankedRunStatus | undefined
  readonly cupPracticeAllowed?: boolean
  readonly quests?: QuestSnapshot | undefined
  readonly careerMastery?: MasteryOverview | undefined
  readonly careerRun?: CareerRunStatus | undefined
  readonly career?: { readonly owner: string; readonly progress: DriverProgressSnapshot; readonly readOnly: boolean; readonly error: string | null } | undefined
  readonly careerRedemption?: { readonly owner: string; readonly level: number; readonly paints: readonly PaintReward[] } | undefined
  /** Presentation only; never persisted or added to editor history. */
  readonly sceneryRotationPreview?: { readonly target: ScenerySelection; readonly rotation: number } | null
  readonly raceLighting?: LightingMode
  readonly raceWeather?: WeatherId
  /** Temporary setup choices for a Home rematch or editor race, discarded when setup closes. */
  readonly raceAgainSelection?: {
    readonly trackId: TrackId
    readonly choices: Pick<Preferences, 'car' | 'difficulty' | 'raceLaps' | 'raceMode'>
    readonly ghostOpponent?: 'personal' | 'creator'
  } | undefined
  readonly raceAgainTrackName?: string | undefined
  readonly raceAgainTrackId?: TrackId | undefined
  readonly cup?: CircuitCup | null
  readonly cupProgress?: CupProgress | undefined
  readonly cupPublishing?: boolean
  readonly cupPractice?: { readonly title: string; readonly round: number; readonly totalRounds?: number; readonly certifying?: true; readonly competitive?: true; readonly remainingRestarts?: number; readonly verifiedTimeMicros?: number; readonly roundKind?: 'race' | 'drift'; readonly driftPoints?: number; readonly lineupScore?: { readonly points: number; readonly rounds: readonly { readonly kind: 'race' | 'drift'; readonly points: number }[] }; readonly mixedScore?: { readonly raceMicros: number; readonly points: number; readonly race: number; readonly drift: number }; readonly proofState?: 'accepted' | 'unconfirmed'; readonly status: 'loading' | 'racing' | 'ready' | 'retry' | 'saving' | 'complete' } | undefined
  readonly weeklyCupLoading?: boolean
  readonly verifiedCupRival?: {
    readonly attemptId: string
    readonly epoch: number | undefined
    readonly kind: VerifiedCupRival['kind']
  }
  readonly weeklyCupMenu?: { readonly week: number; readonly status: 'loading' | 'unavailable' } |
    { readonly week: number; readonly status: 'ready'; readonly configuration: WeeklyCupConfiguration; readonly courses: readonly Track[]; readonly courseStatus?: 'loading' | 'unavailable' | undefined; readonly rank?: number | null | 'loading' | 'unavailable' | undefined } | undefined
  readonly newTimeMedal?: TimeMedal | null
  readonly mode: AppMode
  readonly paused: boolean
  readonly overlay: AppOverlay
  readonly tracks: readonly Track[]
  readonly currentTrack: Track | null
  readonly editor: EditorState
  readonly driftEditor?: DriftDraft | undefined
  readonly driftProblem?: string | undefined
  readonly editorUi: EditorUiState
  readonly preferences: Preferences
  readonly scoresByTrack: Readonly<
    Record<string, readonly ScoreEntry[]>
  >
  readonly notice: string | null
  /** Identity changes only when a committed activity unlocks new rewards. */
  readonly questCompletion?: { readonly count: number }
  /** Ephemeral receipt of confirmed cloud quest claims; identity changes per batch. */
  readonly questRedemption?: readonly PaintReward[]
  readonly questRedemptionSource?: QuestPeriod | 'mixed' | 'live'
}

/** Project the resolved rematch together so its label and identity stay in sync. */
export function raceAgainTrackFields(track: Track | undefined): Pick<AppSnapshot, 'raceAgainTrackName' | 'raceAgainTrackId'> {
  return { raceAgainTrackName: track?.name, raceAgainTrackId: track?.id }
}

export type EditorSceneryChoice = 'tree' | SceneryPropKind | 'erase-scenery'

export function normalizeEditorSceneryChoice(choice: EditorSceneryChoice | undefined, environmentId: TrackEnvironmentId): EditorSceneryChoice {
  if (choice === 'erase-scenery') return choice
  if (choice === 'tree') return environmentId === 'kids-room' ? 'kids-blocks' : choice
  return choice && sceneryKindBelongsToEnvironment(choice, environmentId)
    ? choice
    : environmentId === 'kids-room' ? 'kids-blocks' : 'tree'
}

export type ArcadeTool = { readonly mode: 'objects' | 'times'; readonly index: number }

export function editorTestCar(state: Pick<AppSnapshot, 'editorUi' | 'preferences'>): CarId {
  return state.editorUi.testCar ?? state.preferences.car
}

export interface EditorUiState {
  readonly testCar?: CarId | undefined
  readonly arcadeTool?: ArcadeTool | undefined
  readonly zoneBrush?: ZoneBrush
  readonly zoneEditMode?: boolean
  readonly selectedZone?: { readonly x: number; readonly y: number } | null
  readonly textureBrush?: TextureBrush
  readonly decoration?: RoadDecorationBrush
  readonly sceneryChoice?: EditorSceneryChoice
  readonly sceneryVariant?: SceneryVariant
  readonly sceneryCopy?: Tree | SceneryProp
  readonly tool: EditorTool
  readonly surface: EditorSurface
  readonly structure: RoadStructure
  readonly terrainBrush: {
    readonly mode: TerrainBrushMode
    readonly radius: TerrainBrushRadius
  }
  readonly grid: boolean
  readonly splitStatus?: { draft: boolean; selected: boolean; hint: string }
  readonly splitRequest?: { action: 'remove' | 'cancel'; sequence: number }
  readonly cameraRequest: {
    readonly sequence: number
    readonly action: EditorCameraAction
  } | null
  readonly selectedCrossing: string | null
  readonly selectedPoint: number | null
  readonly selectedScenery?: ScenerySelection | null
}

export type AppCommand =
  | { readonly type: 'open-drift' }
  | { readonly type: 'prepare-drift' }
  | { readonly type: 'edit-drift-course'; readonly car: CarId }
  | { readonly type: 'draw-drift-course'; readonly route: RouteKind }
  | { readonly type: 'new-drift-course'; readonly route: 'circuit' | 'point-to-point' }
  | { readonly type: 'select-editor-test-car'; readonly car: CarId }
  | { readonly type: 'tune-drift'; readonly car: CarId }
  | { readonly type: 'appearance-drift'; readonly car: CarId }
  | { readonly type: 'set-drift-lighting'; readonly lighting: LightingMode; readonly car: CarId }
  | { readonly type: 'set-drift-weather'; readonly weather: WeatherId; readonly car: CarId }
  | { readonly type: 'start-drift'; readonly layout: import('@/domain/race/driftLayouts').Layout; readonly car: CarId }
  | { readonly type: 'open-shop'; readonly car?: CarId; readonly draft?: PlayerBuilds; readonly driftDraft?: GarageDriftDraft; readonly exchange?: boolean }
  | { readonly type: 'open-garage-appearance'; readonly car: CarId }
  | { readonly type: 'test-drive-shop'; readonly appearance: ShopAppearance; readonly draft?: PlayerBuilds; readonly driftDraft?: GarageDriftDraft; readonly accountEpoch?: number | undefined }
  | { readonly type: 'open-garage'; readonly returnTo: StandardGarageReturn; readonly choice?: CupRivalChoice; readonly restoreTab?: 'paint' }
  | { readonly type: 'open-garage'; readonly returnTo: 'arcade'; readonly car: CarId; readonly restoreTab?: 'paint' }
  | { readonly type: 'save-player-builds'; readonly builds: PlayerBuilds; readonly driftBuilds?: GarageDriftDraft['builds']; readonly car: CarId }
  | { readonly type: 'garage-race-again' }
  | { readonly type: 'swap-car-and-retry'; readonly car: CarId }
  | { readonly type: 'open-inbox'; readonly notification?: InboxNotificationNavigation }
  | { readonly type: 'open-friends'; readonly requests?: true }
  | { readonly type: 'open-inbox-action'; readonly action: InboxAction }
  | { readonly type: 'open-promotion'; readonly campaign: string; readonly owner: string }
  | { readonly type: 'open-forge-pass' }
  | { readonly type: 'open-quests' }
  | { readonly type: 'open-career' }
  | { readonly type: 'race-mastery-challenge'; readonly trackId: TrackId }
  | { readonly type: 'select-career-tab'; readonly tab: 'rewards' | 'mastery' }
  | { readonly type: 'claim-driver-level'; readonly level: number }
  | { readonly type: 'dismiss-career-reward' }
  | { readonly type: 'refresh-career' }
  | { readonly type: 'open-account-welcome' }
  | { readonly type: 'claim-quest'; readonly claim: QuestClaim }
  | { readonly type: 'claim-cloud-quests'; readonly claims: readonly QuestClaim[]; readonly period?: QuestPeriod | undefined }
  | { readonly type: 'claim-live-event'; readonly eventId: string }
  | { readonly type: 'refresh-cloud-gameplay' }
  | { readonly type: 'select-quest-period'; readonly period: QuestPeriod }
  | { readonly type: 'convert-car-paint'; readonly car: CarId; readonly color: PaintColor; readonly batches: number }
  | { readonly type: 'select-car-paint'; readonly car: CarId; readonly paint: PaintChoice }
  | { readonly type: 'open-racer-cards' }
  | { readonly type: 'racer-card-revealed'; readonly week: number }
  | { readonly type: 'select-cloud-outfit'; readonly car: CarId; readonly outfitId: string; readonly revealWeek?: number }
  | { readonly type: 'go-home' }
  | { readonly type: 'open-app-exit' }
  | { readonly type: 'open-editor' }
  | { readonly type: 'race-current-track' }
  | { readonly type: 'test-drive-editor'; readonly startIndex?: number }
  | { readonly type: 'exit-editor-test-drive' }
  | { readonly type: 'open-arcade'; readonly card?: ArcadeCard }
  | { readonly type: 'play-arcade'; readonly car: CarId; readonly card: ArcadeCard; readonly level: PlaygroundLevel }
  | { readonly type: 'test-drive-skin'; readonly car: CarId; readonly skin: VehicleSkinId }
  | { readonly type: 'start-race'; readonly ghostOpponent?: 'personal' | 'creator'; readonly setupMode?: Preferences['raceMode'] }
  | { readonly type: 'start-ranked-race' }
  | { readonly type: 'submit-ranked-race' }
  | { readonly type: 'open-nearby' }
  | { readonly type: 'open-track-market' }
  | { readonly type: 'open-track-publication'; readonly track: Track }
  | { readonly type: 'open-track-share'; readonly track: Track; readonly challenge?: CreatorGhostChallenge | undefined; readonly friendId?: string | undefined }
  | { readonly type: 'send-nearby-track'; readonly track: Track; readonly challenge?: CreatorGhostChallenge | undefined }
  | { readonly type: 'scan-nearby-track' }
  | { readonly type: 'save-nearby-track' }
  | { readonly type: 'decline-nearby-track' }
  | { readonly type: 'nearby-race-again' }
  | { readonly type: 'nearby-select-next-track' }
  | { readonly type: 'scan-nearby' }
  | { readonly type: 'leave-nearby' }
  | { readonly type: 'nearby-scene-ready' }
  | { readonly type: 'set-race-lighting'; readonly lighting: LightingMode }
  | { readonly type: 'set-race-weather'; readonly weather: WeatherId }
  | { readonly type: 'race-again' }
  | { readonly type: 'train-cup-round'; readonly week: number; readonly revision: string; readonly roundIndex: number; readonly rival?: VerifiedCupRival }
  | { readonly type: 'start-cup-practice'; readonly draftId: string; readonly certify?: true }
  | { readonly type: 'next-cup-practice' }
  | ({ readonly type: 'review-verified-cup' } & WeeklyCupReview)
  | { readonly type: 'restart-verified-cup'; readonly week: number; readonly attemptId: string; readonly rival?: VerifiedCupRival }
  | { readonly type: 'abandon-verified-cup'; readonly week: number; readonly attemptId: string }
  | { readonly type: 'open-cup'; readonly view?: 'weekly' }
  | { readonly type: 'cup-navigate'; readonly view: CupMenuView }
  | { readonly type: 'cup-refresh-weekly' }
  | { readonly type: 'cup-add-track' }
  | { readonly type: 'cup-load-curated' }
  | { readonly type: 'cup-load-classic' }
  | { readonly type: 'cup-remove-track'; readonly index: number }
  | { readonly type: 'cup-move-track'; readonly index: number; readonly direction: -1 | 1 }
  | { readonly type: 'host-nearby-cup' }
  | { readonly type: 'start-cup' }
  | { readonly type: 'prepare-weekly-cup'; readonly week: number; readonly rival?: VerifiedCupRival }
  | { readonly type: 'start-weekly-cup'; readonly week: number; readonly showBestGhost?: boolean }
  | { readonly type: 'resume-cup' }
  | { readonly type: 'next-cup-race'; readonly localOnly?: true }
  | { readonly type: 'cup-publish-completed'; readonly index?: number }
  | { readonly type: 'cup-discard-publication'; readonly index: number }
  | { readonly type: 'pause-race' }
  | { readonly type: 'abandon-race' }
  | { readonly type: 'resume-race' }
  | { readonly type: 'restart-race' }
  | { readonly type: 'practice-sector'; readonly gate: number }
  | { readonly type: 'return-to-full-race' }
  | { readonly type: 'race-best-ghost' }
  | { readonly type: 'select-track'; readonly id: TrackId }
  | {
      readonly type: 'open-track-library'
      readonly purpose: TrackLibraryPurpose
    }
  | { readonly type: 'close-overlay' }
  | { readonly type: 'open-player-name' }
  | { readonly type: 'set-player-name'; readonly name: string; readonly avatarId?: string | null }
  | { readonly type: 'open-profile-topper' }
  | { readonly type: 'set-profile-topper'; readonly identity: PlayerIdentity }
  | { readonly type: 'open-profile-avatar' }
  | { readonly type: 'set-profile-avatar'; readonly avatarId: string | null }
  | { readonly type: 'open-collection' }
  | {
      readonly type: 'open-track-name'
      readonly purpose: 'create' | 'rename' | 'save-as'
    }
  | {
      readonly type: 'open-options'
      readonly returnTo: 'home' | 'editor' | 'race' | 'race-setup'
      readonly tab?: 'updates' | 'profile'
    }
  | { readonly type: 'open-editor-menu'; readonly section?: 'review' }
  | { readonly type: 'save-current-track' }
  | { readonly type: 'save-as-track'; readonly name: string; readonly routeKind?: RouteKind; readonly game?: ArcadeCard['kind'] }
  | { readonly type: 'resolve-editor-exit'; readonly choice: 'save' | 'save-as' | 'discard' | 'cancel' }
  | { readonly type: 'select-editor-scenery'; readonly target: ScenerySelection | null }
  | { readonly type: 'preview-scenery-rotation'; readonly target: ScenerySelection; readonly rotation: number | null }
  | { readonly type: 'set-editor-scenery'; readonly choice: EditorSceneryChoice; readonly variant?: SceneryVariant }
  | { readonly type: 'set-editor-scenery-copy'; readonly copy: Tree | SceneryProp | null }
  | { readonly type: 'set-split-status'; readonly status: NonNullable<EditorUiState['splitStatus']> }
  | { readonly type: 'request-split-action'; readonly action: 'remove' | 'cancel' }
  | { readonly type: 'set-editor-tool'; readonly tool: EditorTool }
  | {
      readonly type: 'set-editor-surface'
      readonly surface: EditorSurface
    }
  | { readonly type: 'set-editor-zone'; readonly brush: ZoneBrush }
  | { readonly type: 'set-editor-zone-edit-mode'; readonly enabled: boolean }
  | { readonly type: 'select-editor-zone'; readonly target: { readonly x: number; readonly y: number } | null }
  | { readonly type: 'set-editor-texture'; readonly brush: TextureBrush }
  | { readonly type: 'set-editor-decoration'; readonly decoration: RoadDecorationBrush }
  | {
      readonly type: 'set-editor-structure'
      readonly structure: RoadStructure
    }
  | {
      readonly type: 'set-editor-terrain-mode'
      readonly mode: TerrainBrushMode
    }
  | {
      readonly type: 'set-editor-terrain-radius'
      readonly radius: TerrainBrushRadius
    }
  | { readonly type: 'toggle-editor-grid' }
  | {
      readonly type: 'select-editor-crossing'
      readonly key: string | null
    }
  | {
      readonly type: 'select-editor-point'
      readonly index: number | null
    }
  | {
      readonly type: 'request-editor-camera'
      readonly action: EditorCameraAction
    }
  | { readonly type: 'create-track'; readonly name: string }
  | { readonly type: 'start-track-draft'; readonly routeKind?: RouteKind; readonly game?: ArcadeCard['kind'] }
  | { readonly type: 'edit-arcade-track'; readonly saved: SavedPlayground }
  | { readonly type: 'arcade-tool'; readonly selection?: ArcadeTool }
  | { readonly type: 'save-new-track'; readonly name: string; readonly tags: readonly import('@/domain/track/trackDiscovery').TrackTagId[] }
  | { readonly type: 'rename-track'; readonly name: string }
  | { readonly type: 'delete-track'; readonly id: TrackId }
  | { readonly type: 'confirm-track-delete'; readonly id: TrackId }
  | { readonly type: 'toggle-track-favorite'; readonly id: TrackId }
  | { readonly type: 'set-track-tags'; readonly id: TrackId; readonly tags: readonly import('@/domain/track/trackDiscovery').TrackTagId[] }
  | { readonly type: 'import-track'; readonly content: string; readonly preserveUi?: boolean }
  | { readonly type: 'select-track-for-edit'; readonly id: TrackId }
  | { readonly type: 'select-track-for-race'; readonly id: TrackId }
  | { readonly type: 'editor'; readonly command: EditorCommand }
  | {
      readonly type: 'report-editor-rejection'
      readonly rejection: EditorCommandRejection
    }
  | { readonly type: 'set-ghost-visibility'; readonly showGhost: boolean }
  | {
      readonly type: 'set-preferences'
      readonly preferences: Preferences
      readonly ghostOpponent?: 'personal' | 'creator'
      readonly raceDifficulty?: true
    }

export type AppEvent = {
  readonly type: 'state-changed'
  readonly snapshot: AppSnapshot
}
