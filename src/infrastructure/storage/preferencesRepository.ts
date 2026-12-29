import { isStarterAvatarId } from '@/domain/progression/profileAvatars'
import { decodeReactionLoadout } from '@/domain/progression/reactionLoadout'
import { normalizeAvatarPlacements, type AvatarPlacements } from '@/application/avatarPlacement'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import { isPaintColor } from '@/domain/progression/carPaint'
import { createPlayerBuilds, migrateLegacyPlayerBuilds, type PlayerBuilds } from '@/domain/race/playerStatAllocation'
import {
  DEFAULT_FRAME_RATE_LIMIT,
  FRAME_RATE_LIMITS,
  type FrameRateLimit,
  type KeyValueStore,
  type Preferences,
  type PreferencesStore,
} from '@/application/ports/storage'
import { audioVolumes, DEFAULT_MUSIC_VOLUME, DEFAULT_SOUND_EFFECTS_VOLUME } from '@/application/audioVolume'
import {
  isCarId,
  isDifficultyId,
} from '@/domain/model'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { DEFAULT_PLAYER_IDENTITY, normalizePlayerIdentity, randomPlayerIdentity, type PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import { normalizeCreatorId, normalizeDisplayName } from '@/domain/track/trackCreator'

export const DEFAULT_PREFERENCES: Preferences = {
  avatarPlacements: normalizeAvatarPlacements(undefined),
  car: 'blue',
  difficulty: 'normal',
  audioEnabled: true,
  musicVolume: DEFAULT_MUSIC_VOLUME,
  soundEffectsVolume: DEFAULT_SOUND_EFFECTS_VOLUME,
  hapticsEnabled: true,
  dynamicZoomEnabled: true,
  comfortCameraEnabled: false,
  graphicsQuality: 'medium',
  frameRateLimit: DEFAULT_FRAME_RATE_LIMIT,
  showFps: false,
  showGhost: true,
  steeringLayout: 'drag',
  steeringHand: 'left',
  controlSize: 'standard',
  steeringSensitivity: 1,
  pedalMode: 'auto',
  raceLaps: 2,
  raceMode: 'normal',
  playerIdentity: DEFAULT_PLAYER_IDENTITY,
  favoriteTrackIds: [],
}

function boolean(value: string | null, fallback: boolean): boolean {
  return value === null ? fallback : value !== '0'
}

function encodeBoolean(value: boolean): string {
  return value ? '1' : '0'
}

function readControls(read: (key: string) => string | null): Pick<Preferences, 'steeringLayout' | 'steeringHand' | 'controlSize' | 'steeringSensitivity' | 'pedalMode'> {
  const sensitivity = read(STORAGE_KEYS.steeringSensitivity)
  const pedalMode = read(STORAGE_KEYS.pedalMode) ??
    (read(LEGACY_HANDLING_KEY) === 'simulation' ? 'manual' : 'auto')
  return {
    steeringLayout: read(STORAGE_KEYS.steeringLayout) === 'buttons' ? 'buttons' : 'drag',
    steeringHand: read(STORAGE_KEYS.steeringHand) === 'right' ? 'right' : 'left',
    controlSize: read(STORAGE_KEYS.controlSize) === 'large' ? 'large' : 'standard',
    steeringSensitivity: sensitivity === '0.75' ? 0.75 : sensitivity === '1.5' ? 1.5 : 1,
    pedalMode: pedalMode === 'manual' ? 'manual' : 'auto',
  }
}

function readFrameRateLimit(value: string | null): FrameRateLimit {
  return FRAME_RATE_LIMITS.find(limit => String(limit) === value) ?? DEFAULT_FRAME_RATE_LIMIT
}

function encodeDeviceOptions(preferences: Preferences): Record<string, string> {
  return {
    [STORAGE_KEYS.steeringLayout]: preferences.steeringLayout === 'buttons' ? 'buttons' : 'drag',
    [STORAGE_KEYS.steeringHand]: preferences.steeringHand === 'right' ? 'right' : 'left',
    [STORAGE_KEYS.controlSize]: preferences.controlSize === 'large' ? 'large' : 'standard',
    [STORAGE_KEYS.steeringSensitivity]: String(preferences.steeringSensitivity ?? 1),
    [STORAGE_KEYS.car]: preferences.car,
    [STORAGE_KEYS.difficulty]: preferences.difficulty,
    [STORAGE_KEYS.pedalMode]: preferences.pedalMode === 'manual' ? 'manual' : 'auto',
    [STORAGE_KEYS.raceLaps]: String(isRaceLapCount(preferences.raceLaps) ? preferences.raceLaps : 2),
    [STORAGE_KEYS.raceMode]: preferences.raceMode ?? 'normal',
    [STORAGE_KEYS.haptics]: encodeBoolean(preferences.hapticsEnabled),
    [STORAGE_KEYS.dynamicZoom]: encodeBoolean(preferences.dynamicZoomEnabled),
    [STORAGE_KEYS.comfortCamera]: encodeBoolean(preferences.comfortCameraEnabled === true),
    [STORAGE_KEYS.graphicsQuality]: preferences.graphicsQuality ?? 'medium',
    [STORAGE_KEYS.frameRateLimit]: String(preferences.frameRateLimit ?? DEFAULT_FRAME_RATE_LIMIT),
    [STORAGE_KEYS.showFps]: encodeBoolean(preferences.showFps === true),
    [STORAGE_KEYS.showGhost]: encodeBoolean(preferences.showGhost !== false),
    [STORAGE_KEYS.neonColor]: isPaintColor(preferences.neonColor) ? preferences.neonColor : '',
  }
}

function volume(value: string | null, fallback: number): number {
  const parsed = value?.trim() ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? Math.round(Math.max(0, Math.min(100, parsed))) : fallback
}

/** Corrupt or oversized local preference data must not break the track library. */
function parseFavoriteTrackIds(raw: string | null): readonly string[] {
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return [...new Set(value.filter((id): id is string =>
      typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id,
    ))].slice(0, 256)
  } catch {
    return []
  }
}

/** A single authoritative commit; legacy individual keys are mirrors only. */
const SNAPSHOT_KEYS = [
  STORAGE_KEYS.steeringLayout, STORAGE_KEYS.steeringHand, STORAGE_KEYS.controlSize,
  STORAGE_KEYS.steeringSensitivity, STORAGE_KEYS.car, STORAGE_KEYS.difficulty,
  STORAGE_KEYS.pedalMode, STORAGE_KEYS.raceLaps, STORAGE_KEYS.raceMode,
  STORAGE_KEYS.playerIdentity, STORAGE_KEYS.displayName, STORAGE_KEYS.creatorId,
  STORAGE_KEYS.favoriteTrackIds, STORAGE_KEYS.audio, STORAGE_KEYS.musicVolume,
  STORAGE_KEYS.soundEffectsVolume, STORAGE_KEYS.haptics, STORAGE_KEYS.dynamicZoom,
  STORAGE_KEYS.graphicsQuality, STORAGE_KEYS.frameRateLimit, STORAGE_KEYS.playerBuilds, STORAGE_KEYS.comfortCamera,
  STORAGE_KEYS.showFps, STORAGE_KEYS.showGhost, STORAGE_KEYS.neonColor, STORAGE_KEYS.avatarPlacements, STORAGE_KEYS.reactionLoadout,
  STORAGE_KEYS.profileAvatarId, STORAGE_KEYS.profileAvatarPendingOwner,
] as const

const LEGACY_HANDLING_KEY = 'trackforge-handling-mode'

function snapshotValues(raw: string | null): Record<string, string> | null {
  if (!raw || raw.length > 128_000) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const envelope = parsed as Record<string, unknown>
    const values = envelope.values
    if (envelope.version !== 1 || !values || typeof values !== 'object' || Array.isArray(values)) return null
    const record = values as Record<string, unknown>
    const legacy = !Object.hasOwn(record, STORAGE_KEYS.pedalMode) &&
      Object.hasOwn(record, LEGACY_HANDLING_KEY)
    // New optional settings must not invalidate older authoritative snapshots.
    const optionalKeys: readonly string[] = [
      STORAGE_KEYS.graphicsQuality, STORAGE_KEYS.frameRateLimit, STORAGE_KEYS.playerBuilds, STORAGE_KEYS.comfortCamera, STORAGE_KEYS.showFps,
      STORAGE_KEYS.showGhost, STORAGE_KEYS.neonColor, STORAGE_KEYS.avatarPlacements, STORAGE_KEYS.reactionLoadout,
      STORAGE_KEYS.profileAvatarId, STORAGE_KEYS.profileAvatarPendingOwner,
    ]
    const presentKeys = SNAPSHOT_KEYS.filter(key =>
      !optionalKeys.includes(key) || Object.hasOwn(record, key))
    const keys = legacy ? presentKeys.map(key =>
      key === STORAGE_KEYS.pedalMode ? LEGACY_HANDLING_KEY : key) : presentKeys
    if (Object.keys(record).length !== keys.length ||
      !keys.every(key => Object.hasOwn(record, key) &&
        typeof record[key] === 'string' && (record[key] as string).length <= 4096)) return null
    const valid = record as Record<string, string>
    if (!legacy) return valid
    // The old atomic snapshot remains authoritative even if its mirrors failed.
    return { ...valid, [STORAGE_KEYS.pedalMode]: valid[LEGACY_HANDLING_KEY] === 'simulation' ? 'manual' : 'auto' }
  } catch {
    // A corrupt snapshot is not authoritative: older installations remain readable.
    return null
  }
}

function parsePlayerBuilds(raw: string | null): PlayerBuilds | undefined {
  if (!raw || raw === 'null') return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && 'version' in parsed) {
      if (parsed.version !== 3 || !('builds' in parsed)) throw new Error('Unknown garage build format')
      return createPlayerBuilds(parsed.builds)
    }
    return migrateLegacyPlayerBuilds(parsed)
  } catch (error) {
    console.error('Invalid saved player garage builds; using draft defaults', error)
    return undefined
  }
}

function parseAvatarPlacements(raw: string | null): AvatarPlacements {
  if (!raw || raw.length > 4096) return normalizeAvatarPlacements(undefined)
  try {
    return normalizeAvatarPlacements(JSON.parse(raw))
  } catch (error) {
    console.warn('Invalid saved avatar placement; using defaults.', error)
    return normalizeAvatarPlacements(undefined)
  }
}

function localAvatarPreference(raw: string | null): Pick<Preferences, 'profileAvatarId'> {
  if (raw === 'none') return { profileAvatarId: null }
  return isStarterAvatarId(raw) ? { profileAvatarId: raw } : {}
}

function encodeLocalAvatar(id: string | null | undefined): string {
  if (id === null) return 'none'
  return isStarterAvatarId(id) ? id : ''
}

export class BrowserPreferencesRepository implements PreferencesStore {
  private firstIdentity: PlayerIdentity | undefined

  constructor(
    private readonly storage: KeyValueStore,
    private readonly createIdentity: () => PlayerIdentity = randomPlayerIdentity,
  ) {}

  load(): Preferences {
    const committed = snapshotValues(this.storage.get(STORAGE_KEYS.preferencesSnapshot))
    const read = (key: string): string | null => committed
      ? committed[key] ?? null : this.storage.get(key)
    const car = read(STORAGE_KEYS.car)
    const difficulty = read(STORAGE_KEYS.difficulty)
    const graphicsQuality = read(STORAGE_KEYS.graphicsQuality)
    const neonColor = read(STORAGE_KEYS.neonColor)
    const storedLaps = read(STORAGE_KEYS.raceLaps)
    const raceLaps = Number(storedLaps)
    const raceMode = read(STORAGE_KEYS.raceMode)
    const playerIdentity = this.loadIdentity(read(STORAGE_KEYS.playerIdentity))
    const displayName = normalizeDisplayName(read(STORAGE_KEYS.displayName))
    const localAvatar = read(STORAGE_KEYS.profileAvatarId)
    const avatarOwner = read(STORAGE_KEYS.profileAvatarPendingOwner)
    const creatorId = normalizeCreatorId(read(STORAGE_KEYS.creatorId))
    const legacyAudio = boolean(read(STORAGE_KEYS.audio), DEFAULT_PREFERENCES.audioEnabled)
    const musicVolume = volume(read(STORAGE_KEYS.musicVolume), legacyAudio ? DEFAULT_MUSIC_VOLUME : 0)
    const soundEffectsVolume = volume(read(STORAGE_KEYS.soundEffectsVolume), legacyAudio ? DEFAULT_SOUND_EFFECTS_VOLUME : 0)
    const playerBuilds = parsePlayerBuilds(read(STORAGE_KEYS.playerBuilds))
    const reactionLoadout = parseReactionLoadout(read(STORAGE_KEYS.reactionLoadout))
    return {
      ...(reactionLoadout ? { reactionLoadout } : {}),
      avatarPlacements: parseAvatarPlacements(read(STORAGE_KEYS.avatarPlacements)),
      ...(playerBuilds ? { playerBuilds } : {}),
      ...(isPaintColor(neonColor) ? { neonColor } : {}),
      ...readControls(read),
      car: isCarId(car) ? car : DEFAULT_PREFERENCES.car,
      difficulty: isDifficultyId(difficulty)
        ? difficulty
        : DEFAULT_PREFERENCES.difficulty,
      raceLaps: isRaceLapCount(raceLaps) && String(raceLaps) === storedLaps ? raceLaps : 2,
      raceMode: raceMode === 'ghost' || raceMode === 'time-trial' || raceMode === 'boost-practice' ? raceMode : 'normal',
      playerIdentity,
      favoriteTrackIds: parseFavoriteTrackIds(read(STORAGE_KEYS.favoriteTrackIds)),
      ...(displayName ? { displayName } : {}),
      ...localAvatarPreference(localAvatar),
      ...(avatarOwner ? { profileAvatarPendingOwner: avatarOwner } : {}),
      ...(creatorId ? { creatorId } : {}),
      audioEnabled: soundEffectsVolume > 0,
      musicVolume,
      soundEffectsVolume,
      hapticsEnabled: boolean(
        read(STORAGE_KEYS.haptics),
        DEFAULT_PREFERENCES.hapticsEnabled,
      ),
      graphicsQuality: graphicsQuality === 'low' || graphicsQuality === 'high' ? graphicsQuality : 'medium',
      frameRateLimit: readFrameRateLimit(read(STORAGE_KEYS.frameRateLimit)),
      showFps: boolean(read(STORAGE_KEYS.showFps), DEFAULT_PREFERENCES.showFps ?? false),
      showGhost: boolean(read(STORAGE_KEYS.showGhost), DEFAULT_PREFERENCES.showGhost ?? true),
      comfortCameraEnabled: read(STORAGE_KEYS.comfortCamera) === '1',
      dynamicZoomEnabled: boolean(
        read(STORAGE_KEYS.dynamicZoom),
        DEFAULT_PREFERENCES.dynamicZoomEnabled,
      ),
    }
  }

  private loadIdentity(storedIdentity: string | null): PlayerIdentity {
    if (storedIdentity === null) {
      // Assign once, persist immediately, and keep the same choice this session
      // even if the storage write fails. Existing selections are never rerolled.
      this.firstIdentity ??= normalizePlayerIdentity(this.createIdentity())
      this.storage.set(STORAGE_KEYS.playerIdentity, JSON.stringify(this.firstIdentity))
      return this.firstIdentity
    }
    try {
      return normalizePlayerIdentity(JSON.parse(storedIdentity))
    } catch {
      return DEFAULT_PLAYER_IDENTITY
    }
  }

  save(preferences: Preferences): boolean {
    const { musicVolume, soundEffectsVolume } = audioVolumes(preferences)
    const values: Record<string, string> = {
      ...encodeDeviceOptions(preferences),
      [STORAGE_KEYS.playerIdentity]: JSON.stringify(normalizePlayerIdentity(preferences.playerIdentity)),
      [STORAGE_KEYS.profileAvatarId]: encodeLocalAvatar(preferences.profileAvatarId),
      [STORAGE_KEYS.profileAvatarPendingOwner]: preferences.profileAvatarPendingOwner ?? '',
      [STORAGE_KEYS.displayName]: normalizeDisplayName(preferences.displayName) ?? '',
      [STORAGE_KEYS.creatorId]: normalizeCreatorId(preferences.creatorId) ?? '',
      [STORAGE_KEYS.favoriteTrackIds]: JSON.stringify((preferences.favoriteTrackIds ?? []).slice(0, 256)),
      [STORAGE_KEYS.audio]: encodeBoolean(soundEffectsVolume > 0),
      [STORAGE_KEYS.musicVolume]: String(musicVolume),
      [STORAGE_KEYS.soundEffectsVolume]: String(soundEffectsVolume),
      [STORAGE_KEYS.reactionLoadout]: JSON.stringify(decodeReactionLoadout(preferences.reactionLoadout) ?? null),
      [STORAGE_KEYS.avatarPlacements]: JSON.stringify(normalizeAvatarPlacements(preferences.avatarPlacements)),
      [STORAGE_KEYS.playerBuilds]: JSON.stringify(preferences.playerBuilds ? { version: 3, builds: createPlayerBuilds(preferences.playerBuilds) } : null),
    }
    // A failed authoritative commit leaves every visible preference unchanged.
    if (!this.storage.set(STORAGE_KEYS.preferencesSnapshot,
      JSON.stringify({ version: 1, values }))) return false

    // Keep older builds able to read the last settings where storage allows.
    // Mirror failures cannot corrupt the snapshot used by this build.
    let legacyMirrorFailed = false
    for (const [key, value] of Object.entries(values)) {
      if (!this.storage.set(key, value)) legacyMirrorFailed = true
    }
    if (legacyMirrorFailed) console.warn('Track Forge: legacy preference mirror unavailable; snapshot is saved.')
    return true
  }
}

function parseReactionLoadout(raw: string | null) {
  if (!raw || raw.length > 4096) return undefined
  try { return decodeReactionLoadout(JSON.parse(raw)) }
  catch (error) { console.warn('Invalid reaction loadout; using defaults.', error); return undefined }
}
