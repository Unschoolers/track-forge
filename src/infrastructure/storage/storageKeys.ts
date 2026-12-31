export const STORAGE_KEYS = {
  racerPersonality: 'trackforge-racer-voice-v1',
  quests: 'trackforge-quests-v1',
  dialogue: 'trackforge-dialogue-v1',
  accountWelcome: 'trackforge-account-welcome-v1',
  promotions: 'trackforge-promotions-v1',
  installationId: 'trackforge-installation-id-v1',
  rememberedCloudAccount: 'trackforge-remembered-cloud-account-v1',
  lastRace: 'trackforge-last-race-v2',
  tracks: 'trackforge-library-v2',
  legacyTracks: 'trackforge-library-v1',
  trackMigration: 'trackforge-library-v1-migrated',
  legacyAutosaves: [
    'trackforge-autosave-v2',
    'trackforge-manual-v2',
  ],
  scores: 'trackforge-highscores-v3',
  car: 'trackforge-last-car',
  difficulty: 'trackforge-difficulty',
  lighting: 'trackforge-lighting',
  audio: 'trackforge-audio-enabled',
  musicVolume: 'trackforge-music-volume',
  soundEffectsVolume: 'trackforge-sound-effects-volume',
  haptics: 'trackforge-haptics-enabled',
  steeringLayout: 'trackforge-steering-layout',
  steeringHand: 'trackforge-steering-hand',
  controlSize: 'trackforge-control-size',
  touchLayouts: 'trackforge-touch-layouts-v1',
  steeringSensitivity: 'trackforge-steering-sensitivity',
  dynamicZoom: 'trackforge-dynamic-zoom',
  comfortCamera: 'trackforge-comfort-camera',
  graphicsQuality: 'trackforge-graphics-quality',
  frameRateLimit: 'trackforge-frame-rate-limit',
  showFps: 'trackforge-show-fps',
  showGhost: 'trackforge-show-ghost',
  reactionLoadout: 'trackforge-reaction-loadout-v1',
  avatarPlacements: 'trackforge-avatar-placements-v1',
  neonColor: 'trackforge-neon-color',
  pedalMode: 'trackforge-pedal-mode',
  raceLaps: 'trackforge-race-laps',
  raceMode: 'trackforge-race-mode',
  playerIdentity: 'trackforge-player-topper-v1',
  displayName: 'trackforge-player-name-v1',
  profileAvatarId: 'trackforge-profile-avatar-v1',
  profileAvatarPendingOwner: 'trackforge-profile-avatar-owner-v1',
  creatorId: 'trackforge-creator-id-v1',
  favoriteTrackIds: 'trackforge-favorite-tracks-v1',
  playerBuilds: 'trackforge-player-builds-v1',
  driftBuilds: 'trackforge-drift-builds-v1',
  adminDriftCourses: 'trackforge-admin-drift-courses-v1',
  adminDriftBests: 'trackforge-admin-drift-bests-v1',
  driftPublicationProofs: 'trackforge-drift-publication-proofs-v1',
  preferencesSnapshot: 'trackforge-preferences-snapshot-v1',
} as const

const MAX_OWNER_LENGTH = 256

export function driftOwnerKey(kind: 'adminDriftCourses' | 'adminDriftBests' | 'driftPublicationProofs', owner: string): string {
  if (typeof owner !== 'string' || owner.length === 0 || owner.length > MAX_OWNER_LENGTH || owner.trim() !== owner) {
    throw new TypeError('Invalid Drift owner.')
  }
  try {
    return `${STORAGE_KEYS[kind]}:${encodeURIComponent(owner)}`
  } catch {
    throw new TypeError('Invalid Drift owner.')
  }
}
