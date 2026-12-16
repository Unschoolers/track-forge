import { inboxId } from '@/domain/progression/inboxChallengeOrigin'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import { isWeatherId } from '@/domain/race/weather'
import { createPlayerTuning } from '@/domain/race/playerTuning'
import type { KeyValueStore, LastRace, LastRaceStore } from '@/application/ports/storage'
import { asTrackId, isCarId, isDifficultyId, isLightingMode } from '@/domain/model'
import { DRIFT_BOOST_V1_RULES } from '@/domain/race/driftBoost'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'

// Saved unranked practice shortcuts use the current tuning on launch.
// Only the exact previous rules are accepted for compatibility.
function isDriftBoostRules(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  const legacy = { ...DRIFT_BOOST_V1_RULES, revision: 'drift-boost-v1', secondsToFull: 5 }
  return [DRIFT_BOOST_V1_RULES, legacy].some(rules =>
    Object.entries(rules).every(([key, expected]) => candidate[key] === expected))
}

function isSavedWeather(value: unknown): boolean {
  return value === undefined || isWeatherId(value)
}

function isSavedRaceMode(value: unknown): value is Exclude<LastRace['setup']['mode'], 'nearby' | undefined> {
  return value === 'normal' || value === 'ghost' || value === 'time-trial' || value === 'boost-practice'
}

function nonemptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}
function decodeSavedSetup(setup: Record<string, unknown>): LastRace['setup'] | null {
  const mode = setup.mode
  if (!isCarId(setup.car) || !isDifficultyId(setup.difficulty) || !isRaceLapCount(setup.laps) ||
      !isSavedRaceMode(mode) || !isLightingMode(setup.lighting) || !isSavedWeather(setup.weather)) return null
  if (mode === 'boost-practice' && (!isDriftBoostRules(setup.driftBoostRules) || setup.playerTuning !== undefined)) return null
  const opponent = setup.ghostOpponent
  if (opponent !== undefined && (mode !== 'ghost' || (opponent !== 'creator' && opponent !== 'personal'))) return null
  const playerTuning = setup.playerTuning === undefined ? undefined : createPlayerTuning(setup.playerTuning)
  return {
    car: setup.car, difficulty: setup.difficulty, laps: setup.laps, mode, lighting: setup.lighting,
    ...(opponent ? { ghostOpponent: opponent } : {}),
    ...(isWeatherId(setup.weather) ? { weather: setup.weather } : {}),
    ...(playerTuning ? { playerTuning } : {}),
    ...(mode === 'boost-practice' ? { driftBoostRules: DRIFT_BOOST_V1_RULES } : {}),
  }
}

function decodeChallenge(value: unknown, mode: LastRace['setup']['mode']): LastRace['challenge'] | null {
  if (value === undefined) return undefined
  if (!object(value) || !inboxId(value.id) || typeof value.owner !== 'string' ||
      !value.owner.trim() || value.owner.length > 256 || mode !== 'ghost') return null
  return { id: value.id, owner: value.owner }
}

export class BrowserLastRaceRepository implements LastRaceStore {
  constructor(private readonly storage: KeyValueStore) {}

  load(): LastRace | null {
    const current = this.storage.get(STORAGE_KEYS.lastRace)
    if (current !== null) return this.decode(current, 2)
    const legacy = this.decode(this.storage.get('trackforge-last-race-v1'), 1)
    if (legacy && !this.save(legacy)) console.warn('Track Forge: last race migration not yet persisted.')
    return legacy
  }

  private decode(raw: string | null, version: 1 | 2): LastRace | null {
    try {
      const value: unknown = JSON.parse(raw ?? 'null')
      if (!object(value)) return null
      const item = value
      if (item.version !== version || !nonemptyString(item.trackId) || !nonemptyString(item.course) || !object(item.setup)) return null
      const setup = item.setup
      if (version === 1 && setup.handling !== 'arcade') return null
      const decoded = decodeSavedSetup(setup)
      if (!decoded) return null
      const challenge = decodeChallenge(item.challenge, decoded.mode)
      if (challenge === null) return null
      return { trackId: asTrackId(item.trackId), course: item.course, setup: decoded, ...(challenge ? { challenge } : {}) }
    } catch { return null }
  }

  save(race: LastRace): boolean {
    return this.storage.set(STORAGE_KEYS.lastRace, JSON.stringify({ version: 2, ...race }))
  }
}
