import { isHideSeconds, isPartyCoordinate, isPartyState, type PartyState, type PartySetup, type PartyTap } from '@/domain/party/rules'
import { isPartyPaint } from '@/domain/party/paint'
import { driftScore } from '@/domain/race/mixedCup'
import { isRaceReaction, type RaceReaction } from '@/domain/progression/trackChallenge'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import { isPaintColor, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import { matchesVehicleSkin, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { CAR_IDS, type CarId, type LightingMode } from '@/domain/model'
import { NEARBY_START_GRID_SIZE } from '@/domain/race/startGrid'
import { isPlayerIdentity, type PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import { CLOCK_PROBE_MASK } from './nearbyClock'
import { Packet } from '@/application/multiplayer/raceWire'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { isWeatherId, type WeatherId } from '@/domain/race/weather'
import { validNearbyAppearance, type NearbyAppearance } from './nearbyAppearance'
import { decodePartyPaint, encodePartyPaint, PARTY_PAINT_MARKER } from './partyPaintWire'

export const MAX_PLAYERS = NEARBY_START_GRID_SIZE
/** Existing Race rooms keep v11. Only Drift requires score-aware peers. */
export const NEARBY_WIRE_PROTOCOL_VERSION = 11
export const NEARBY_DRIFT_PROTOCOL_VERSION = 12

/** Seed-only arenas require peers to agree on scenery placement and traversable space. */
export const NEARBY_PARTY_PROTOCOL_VERSION = 15
const PARTY_FIELDS = { potatoSetup: 3, hideSetup: 4, horn: 4, payload: 5, tap: 7 }
const MAX_SEED = 0xffffffff
export const MAX_CONTROL_SEQUENCE = 65_535
const MIN_PLAYERS = 2

export function nearbyProtocol(drift: boolean, party?: PartySetup) {
  if (party) return NEARBY_PARTY_PROTOCOL_VERSION
  return drift ? NEARBY_DRIFT_PROTOCOL_VERSION : NEARBY_WIRE_PROTOCOL_VERSION
}

export function supportedNearbyProtocol(version: unknown): boolean {
  return version === NEARBY_WIRE_PROTOCOL_VERSION || version === NEARBY_DRIFT_PROTOCOL_VERSION || version === NEARBY_PARTY_PROTOCOL_VERSION
}

// Eight named racers may have full Studio IDs and independent equipped effects.
const MAX_CONTROL_BYTES = 4096
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface LobbyPlayer {
  readonly slot: number
  readonly car: CarId | null
  readonly name: string | null
  readonly accepted: boolean
  readonly choice: number
  readonly appearance?: NearbyAppearance
}

export type PartyControl =
  | { type: 'horn'; slot: number; round: number; sequence: number }
  | { type: 'party-state'; slot: 0; round: number; sequence: number; state: PartyState }
  | { type: 'party-paint'; slot: number; round: number; sequence: number; data: string }
  | ({ type: 'party-tap'; round: number; sequence: number } & PartyTap)

export type Control =
  | PartyControl
  | { type: 'prepare'; party?: PartySetup; slot: number; laps: number; lighting: LightingMode; weather?: WeatherId; hostCar?: CarId; round?: number; protocolVersion?: number; cupIndex?: number; cupTotal?: number }
  | { type: 'ready'; car: CarId; identity: PlayerIdentity; paint?: PaintChoice; skin?: VehicleSkinId; neonColor?: PaintColor; appearance?: NearbyAppearance; round?: number; protocolVersion?: number; name?: string; accepted?: boolean; choice?: number }
  | { type: 'lobby'; round: number; revision: number; players: LobbyPlayer[] }
  | { type: 'lineup'; cars: (CarId | null)[]; identities: (PlayerIdentity | null)[]; positions: (number | null)[]; round?: number; names?: (string | null)[]; paints?: (PaintChoice | null)[]; skins?: (VehicleSkinId | null)[]; neonColors?: (PaintColor | null)[]; appearances?: (NearbyAppearance | null)[] }
  | { type: 'clock-probe'; round: number; probe: number }
  | { type: 'clock-reply'; round: number; probe: number; receivedAt: number; sentAt: number }
  | { type: 'ranking'; round: number; sequence: number; order: number[] }
  | { type: 'armed'; round?: number }
  | { type: 'start' | 'start-ready'; round: number }
  | { type: 'start-commit' | 'start-ack'; hostStartsAt: number; round: number }
  | { type: 'finish'; slot: number; time: number | null; driftPoints?: number; round?: number }
  | { type: 'reaction'; slot: number; round: number; sequence: number; reaction: RaceReaction }
  | { type: 'left'; slot: number; round?: number }
  | { type: 'share-offer' }
  | { type: 'share-ready' }
  | { type: 'share-result'; status: 'saved' | 'declined' }

export function encodeControl(message: Control): Uint8Array {
  if (message.type === 'party-paint') {
    if (!isControl(message)) throw new RangeError('Invalid Nearby party paint.')
    return encodePartyPaint(message)
  }
  if (message.type === 'lineup' && !validLineupNames(message.names, message.cars))
    throw new RangeError('Invalid Nearby lineup names.')
  const payload = encoder.encode(JSON.stringify(message))
  if (payload.length + 1 > MAX_CONTROL_BYTES) {
    throw new RangeError('Nearby control message exceeds the bounded wire limit.')
  }
  const packet = new Uint8Array(payload.length + 1)
  packet[0] = Packet.Control
  packet.set(payload, 1)
  return packet
}

function isCar(value: unknown): value is CarId {
  return CAR_IDS.some(car => car === value)
}

function validCars(value: unknown): value is (CarId | null)[] {
  return Array.isArray(value) && value.length === MAX_PLAYERS &&
    value.every(car => car === null || isCar(car))
}

export function validLineupPositions(
  cars: readonly (CarId | null)[],
  positions: readonly (number | null)[],
): boolean {
  if (!Array.isArray(positions) || positions.length !== MAX_PLAYERS) return false
  const active = cars.filter(car => car !== null).length
  const occupied = positions.filter(slot => slot !== null)
  return occupied.length === active && new Set(occupied).size === active &&
    positions.every((position, playerSlot) => cars[playerSlot] === null
      ? position === null : position !== null && Number.isInteger(position) && position >= 0 && position < active)
}

function validPaint(value: unknown): value is PaintChoice {
  return value === 'factory' || isPaintColor(value)
}

function validLineupSkins(skins: unknown, cars: readonly (CarId | null)[]): boolean {
  return skins === undefined || Array.isArray(skins) && skins.length === MAX_PLAYERS &&
    skins.every((skin, index) => cars[index] === null ? skin === null : skin === null ||
      matchesVehicleSkin(skin, cars[index]))
}

function validLineupNeonColors(colors: unknown, cars: readonly (CarId | null)[]): boolean {
  return colors === undefined || Array.isArray(colors) && colors.length === MAX_PLAYERS &&
    colors.every((color, index) => cars[index] === null ? color === null : color === null || isPaintColor(color))
}

function validLineupAppearances(value: unknown, cars: readonly (CarId | null)[]): boolean {
  return value === undefined || Array.isArray(value) && value.length === MAX_PLAYERS &&
    value.every((item, index) => item === null || (cars[index] !== null && validNearbyAppearance(item)))
}

function validLineupPaints(paints: unknown, cars: readonly (CarId | null)[]): boolean {
  return paints === undefined || Array.isArray(paints) && paints.length === MAX_PLAYERS &&
    paints.every((paint, index) => cars[index] === null ? paint === null : validPaint(paint))
}

function validLineupNames(names: unknown, cars: readonly (CarId | null)[]): boolean {
  return names === undefined || Array.isArray(names) && names.length === MAX_PLAYERS &&
    names.every((name, index) => cars[index] === null
      ? name === null : name === null || normalizeDisplayName(name) === name)
}

function validRound(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isInteger(value) &&
    value >= 0 && value <= 65_535)
}

function validProtocolVersion(value: unknown): boolean {
  // Missing means a legacy client: decode it so the race owner can explicitly
  // fail with an actionable update message before starting the race.
  return value === undefined || isIntegerInRange(value, 1, 255)
}

function validCupMetadata(index: unknown, total: unknown): boolean {
  return (index === undefined && total === undefined) ||
    (isIntegerInRange(total, 1, 12) && isIntegerInRange(index, 0, total - 1))
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function validChoice(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function validLobbyPlayers(value: unknown): value is LobbyPlayer[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PLAYERS) return false
  const slots = new Set<number>()
  for (const entry of value as unknown[]) {
    if (!isControlRecord(entry)) return false
    const player = entry
    if (!isIntegerInRange(player.slot, 0, MAX_PLAYERS - 1) || slots.has(player.slot) ||
        (player.car !== null && !isCar(player.car)) ||
        (player.name !== null && (typeof player.name !== 'string' || normalizeDisplayName(player.name) !== player.name)) ||
        typeof player.accepted !== 'boolean' || (player.accepted && player.car === null) ||
        !validChoice(player.choice) || !validRosterAppearance(player)) return false
    slots.add(player.slot)
  }
  return slots.has(0)
}

function validRosterAppearance(player: ControlRecord): boolean {
  return player.appearance === undefined || (player.car !== null && validNearbyAppearance(player.appearance))
}

function validClockTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
}

function validProbe(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= CLOCK_PROBE_MASK
}

type ControlRecord = Record<string, unknown>

function isControlRecord(value: unknown): value is ControlRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validPartySetup(message: ControlRecord) {
  const party = message.party
  if (message.protocolVersion !== NEARBY_PARTY_PROTOCOL_VERSION) return party === undefined
  if (message.round === undefined || message.cupTotal !== undefined || message.laps !== 1) return false
  if (!isControlRecord(party) || !isIntegerInRange(party.seed, 0, MAX_SEED) ||
      !isIntegerInRange(party.players, MIN_PLAYERS, MAX_PLAYERS)) return false
  const count = Object.keys(party).length
  if (party.mode === 'hide') return count === PARTY_FIELDS.hideSetup && isHideSeconds(party.hideSeconds)
  return party.mode === 'potato' && count === PARTY_FIELDS.potatoSetup && party.hideSeconds === undefined
}

function validPartyTap(message: ControlRecord, count: number) {
  return count === PARTY_FIELDS.tap && isIntegerInRange(message.target, 0, MAX_PLAYERS - 1) &&
    message.slot !== message.target && isPartyCoordinate(message.x) && isPartyCoordinate(message.y)
}

function validPartyControl(message: ControlRecord) {
  if (message.round === undefined || !isIntegerInRange(message.sequence, 1, MAX_CONTROL_SEQUENCE) ||
      !isIntegerInRange(message.slot, 0, MAX_PLAYERS - 1)) return false
  const count = Object.keys(message).length
  if (message.type === 'horn') return count === PARTY_FIELDS.horn
  if (message.type === 'party-tap') return validPartyTap(message, count)
  if (count !== PARTY_FIELDS.payload) return false
  if (message.type === 'party-paint') return isPartyPaint(message.data)
  return message.type === 'party-state' && message.slot === 0 && isPartyState(message.state)
}

function validPrepare(message: ControlRecord): boolean {
  if (!validPartySetup(message)) return false
  return isIntegerInRange(message.slot, 1, MAX_PLAYERS - 1) &&
    isRaceLapCount(message.laps) &&
    (message.lighting === 'day' || message.lighting === 'night') &&
    (isWeatherId(message.weather) || (message.weather === undefined && !supportedNearbyProtocol(message.protocolVersion))) &&
    (message.hostCar === undefined || isCar(message.hostCar)) &&
    validCupMetadata(message.cupIndex, message.cupTotal) &&
    validProtocolVersion(message.protocolVersion)
}

function validReady(message: ControlRecord): boolean {
  return isCar(message.car) && isPlayerIdentity(message.identity) &&
    (message.paint === undefined || validPaint(message.paint)) &&
    (message.skin === undefined || matchesVehicleSkin(message.skin, message.car)) &&
    (message.neonColor === undefined || isPaintColor(message.neonColor)) &&
    (message.appearance === undefined || validNearbyAppearance(message.appearance)) &&
    validProtocolVersion(message.protocolVersion) &&
    (message.name === undefined || normalizeDisplayName(message.name) === message.name) &&
    ((message.accepted === undefined && message.choice === undefined) ||
      (typeof message.accepted === 'boolean' && validChoice(message.choice)))
}

function validLineup(message: ControlRecord): boolean {
  const cars = message.cars
  const identities = message.identities
  const positions = message.positions
  if (!validCars(cars) || !Array.isArray(identities) ||
      identities.length !== MAX_PLAYERS || !Array.isArray(positions)) return false
  return identities.every((identity, index) => cars[index] === null
    ? identity === null : isPlayerIdentity(identity)) &&
    validLineupPositions(cars, positions) && validLineupNames(message.names, cars) &&
    validLineupPaints(message.paints, cars) && validLineupSkins(message.skins, cars) &&
    validLineupNeonColors(message.neonColors, cars) && validLineupAppearances(message.appearances, cars)
}

function validClockReply(message: ControlRecord): boolean {
  return message.round !== undefined && validProbe(message.probe) &&
    validClockTime(message.receivedAt) && validClockTime(message.sentAt) &&
    message.sentAt >= message.receivedAt
}

function validRanking(message: ControlRecord): boolean {
  if (message.round === undefined || !isIntegerInRange(message.sequence, 0, 65_535) ||
      !Array.isArray(message.order) || message.order.length > MAX_PLAYERS) return false
  const order = message.order as unknown[]
  return new Set(order).size === order.length &&
    order.every(slot => isIntegerInRange(slot, 0, MAX_PLAYERS - 1))
}

function validFinish(message: ControlRecord): boolean {
  return isIntegerInRange(message.slot, 0, MAX_PLAYERS - 1) &&
    (message.driftPoints === undefined || (message.time !== null && driftScore(message.driftPoints))) &&
    (message.time === null || (typeof message.time === 'number' &&
      Number.isFinite(message.time) && message.time > 0 && message.time < 86_400))
}

function validReaction(message: ControlRecord): boolean {
  return Object.keys(message).length === 5 && message.round !== undefined &&
    isIntegerInRange(message.slot, 0, MAX_PLAYERS - 1) &&
    isIntegerInRange(message.sequence, 1, MAX_CONTROL_SEQUENCE) && isRaceReaction(message.reaction)
}

function validLeft(message: ControlRecord): boolean {
  return isIntegerInRange(message.slot, 1, MAX_PLAYERS - 1)
}

function validLobby(message: ControlRecord): boolean {
  return message.round !== undefined && validChoice(message.revision) && validLobbyPlayers(message.players)
}

function validCountdown(message: ControlRecord): boolean {
  if (message.round === undefined) return false
  switch (message.type) {
    case 'start':
    case 'start-ready': return Object.keys(message).every(key => key === 'type' || key === 'round')
    case 'start-commit':
    case 'start-ack': return validClockTime(message.hostStartsAt)
    default: return false
  }
}

function isControl(value: unknown): value is Control {
  if (!isControlRecord(value) || !validRound(value.round)) return false
  const message = value
  switch (message.type) {
    case 'share-offer':
    case 'share-ready': return true
    case 'share-result': return ['saved', 'declined'].some(status => status === message.status)
    case 'prepare': return validPrepare(message)
    case 'ready': return validReady(message)
    case 'lobby': return validLobby(message)
    case 'lineup': return validLineup(message)
    default: return validRaceMessage(message)
  }
}

function validRaceMessage(message: ControlRecord) {
  switch (message.type) {
    case 'clock-probe': return message.round !== undefined && validProbe(message.probe)
    case 'clock-reply': return validClockReply(message)
    case 'ranking': return validRanking(message)
    case 'armed': return true
    case 'finish': return validFinish(message)
    case 'reaction': return validReaction(message)
    case 'left': return validLeft(message)
    default: return validCountdown(message) || validPartyControl(message)
  }
}

/** One bounded, validated control envelope. Unknown or malformed messages are rejected. */
export function decodeControl(bytes: Uint8Array): Control | null {
  if (bytes.length < 2 || bytes.length > MAX_CONTROL_BYTES || bytes[0] !== Packet.Control) return null
  if (bytes[1] === PARTY_PAINT_MARKER) {
    const paint = decodePartyPaint(bytes)
    return isControl(paint) ? paint : null
  }
  try {
    const value: unknown = JSON.parse(decoder.decode(bytes.subarray(1)))
    return isControl(value) ? value : null
  } catch {
    // Invalid network JSON is a rejected input, not an application exception.
    return null
  }
}
