import { distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { NEARBY_START_GRID_SIZE } from '@/domain/race/startGrid'

export type PartyMode = 'hide' | 'potato'
const HIDE_PREP_SECONDS = { short: 30, standard: 60, long: 90, maximum: 120 } as const
export const HIDE_TIMES = [HIDE_PREP_SECONDS.short, HIDE_PREP_SECONDS.standard, HIDE_PREP_SECONDS.long, HIDE_PREP_SECONDS.maximum] as const
export type HideSeconds = typeof HIDE_TIMES[number]
export const DEFAULT_HIDE_SECONDS: HideSeconds = HIDE_PREP_SECONDS.standard

export function isHideSeconds(value: unknown): value is HideSeconds {
  return HIDE_TIMES.some(seconds => seconds === value)
}

export interface PartySetup {
  readonly mode: PartyMode
  readonly seed: number
  readonly players: number
  readonly hideSeconds?: HideSeconds
}
export interface PartyReveal extends Vector2 {
  readonly slot: number
}
export interface PartyTap extends Vector2 {
  readonly slot: number
  readonly target: number
}
export interface PartyState {
  readonly mode: PartyMode
  readonly phase: 'hiding' | 'hunt' | 'fuse' | 'finished'
  readonly remaining: number
  readonly fuse: number
  readonly carrier: number
  readonly blast: number
  readonly blastSlot: number
  readonly seekers: readonly number[]
  readonly slots: readonly number[]
  readonly scores: readonly number[]
  readonly reveal?: readonly PartyReveal[]
}

const HUNT_SECONDS: Readonly<Record<number, number>> = { 2: 60, 3: 75, 4: 90, 5: 105, 6: 105, 7: 120, 8: 120 }
const MIN_PLAYERS = 2
const PARTY_COORDINATE_BOUND = 2048
const PARKED = { close: 90, range: 180, closePoints: 2, tolerance: 5, maxGap: .4 }
const FUSE_MIX = 0x9e3779b1
const FUSE_SHIFT = 16
const POTATO_SECONDS = 90
const PASS_LOCK_SECONDS = 2
export const HORN_LOCK_SECONDS = 2
const CONTACT_RADIUS = 36
const TAP_TOLERANCE = 36
const HORN_MIN_RANGE = 36
const HORN_RANGE = 450
const MAX_HONK = 10
const TAG_POINTS = 15
const SURVIVE_POINTS = 20
const FUSE_MIN = 8
const FUSE_RANGE = 6
const LIMIT = 10000
const MAX_TIME = 120
const SLOT_COUNT = NEARBY_START_GRID_SIZE

function slotId(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < SLOT_COUNT
}

function uniqueSlots(slots: unknown): slots is number[] {
  if (!Array.isArray(slots) || slots.length > SLOT_COUNT) return false
  for (const slot of slots) if (!slotId(slot)) return false
  return new Set(slots).size === slots.length
}

function validTime(n: unknown): n is number {
  return typeof n === 'number' && n >= 0 && n <= MAX_TIME
}

function validScores(scores: unknown) {
  if (!Array.isArray(scores) || scores.length !== SLOT_COUNT) return false
  for (const points of scores) if (!Number.isInteger(points) || Math.abs(points) > LIMIT) return false
  return true
}

function validClock(s: Partial<PartyState>, players: number) {
  if (!validTime(s.remaining) || !validTime(s.fuse) || s.fuse > s.remaining) return false
  if (s.phase === 'finished') return players > 0 && s.remaining === 0
  return players >= MIN_PLAYERS && s.remaining > 0
}

function validPotato(s: Partial<PartyState>, slots: number[]) {
  if (!validTime(s.blast) || !Number.isInteger(s.blast)) return false
  if (s.blast ? !slotId(s.blastSlot) : s.blastSlot !== -1) return false
  if (s.phase === 'finished') return s.carrier === -1
  return s.phase === 'fuse' && s.fuse !== 0 && slots.includes(s.carrier ?? -1)
}

function validHide(s: Partial<PartyState>, players: number, seekers: number) {
  if (s.carrier !== -1 || s.fuse !== 0 || s.blast !== 0 || s.blastSlot !== -1) return false
  if (s.phase === 'hiding') return seekers === 1
  return s.phase === 'finished' || (s.phase === 'hunt' && seekers > 0 && seekers < players)
}

export function isPartyCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Math.abs(value) <= PARTY_COORDINATE_BOUND
}

function validPoint(point: Partial<Vector2> | undefined): point is Vector2 {
  return point !== undefined && isPartyCoordinate(point.x) && isPartyCoordinate(point.y)
}

function revealPoint(value: unknown): value is PartyReveal {
  if (!value || typeof value !== 'object') return false
  const point: Partial<PartyReveal> = value
  return slotId(point.slot) && validPoint(point)
}

function validReveal(s: Partial<PartyState>, slots: number[], seekers: number[]) {
  if (s.reveal === undefined) return true
  if (s.mode !== 'hide' || s.phase !== 'finished' || !Array.isArray(s.reveal)) return false
  if (s.reveal.length > slots.length - seekers.length) return false
  const seen = new Set(seekers)
  for (const point of s.reveal) {
    if (!revealPoint(point) || !slots.includes(point.slot) || seen.has(point.slot)) return false
    seen.add(point.slot)
  }
  return true
}

export function isPartyState(value: unknown): value is PartyState {
  if (!value || typeof value !== 'object') return false
  const s: Partial<PartyState> = value
  const { slots, seekers } = s
  if (!uniqueSlots(slots) || !uniqueSlots(seekers) || !seekers.every(slot => slots.includes(slot))) return false
  if (!validClock(s, slots.length) || !validScores(s.scores) || !validReveal(s, slots, seekers)) return false
  if (s.mode === 'potato') return !seekers.length && validPotato(s, slots)
  return s.mode === 'hide' && validHide(s, slots.length, seekers.length)
}

export function initialParty(setup: PartySetup, slots: readonly number[]): PartyState {
  const first = slots[setup.seed % slots.length] ?? 0
  const hide = setup.mode === 'hide'
  return {
    mode: setup.mode, phase: hide ? 'hiding' : 'fuse', remaining: hide ? (setup.hideSeconds ?? DEFAULT_HIDE_SECONDS) : POTATO_SECONDS,
    fuse: hide ? 0 : fuseLength(setup.seed, 0), carrier: hide ? -1 : first, blast: 0, blastSlot: -1,
    slots: [...slots], seekers: hide ? [first] : [], scores: Array<number>(SLOT_COUNT).fill(0),
  }
}

function fuseLength(seed: number, blast: number) {
  const mix = Math.imul(seed + blast, FUSE_MIX) >>> 0
  return FUSE_MIN + (mix >>> FUSE_SHIFT) % FUSE_RANGE
}

export type PartyPoses = (slot: number) => Vector2 | undefined

function closest(from: number, candidates: readonly number[], pose: PartyPoses) {
  const origin = pose(from)
  let nearest = -1
  let range = Infinity
  for (const id of candidates) {
    if (id === from) continue
    const target = pose(id)
    if (!origin || !target) continue
    const d = distance(origin, target)
    if (d < range) { range = d; nearest = id }
  }
  return { origin, nearest, range }
}

export function honkPoints(range: number) {
  if (!Number.isFinite(range) || range <= HORN_MIN_RANGE || range >= HORN_RANGE) return 0
  return Math.ceil(MAX_HONK * (HORN_RANGE - range) / (HORN_RANGE - HORN_MIN_RANGE))
}

function award(s: PartyState, slot: number, delta: number): PartyState {
  const scores = s.scores.slice()
  scores[slot] = (scores[slot] ?? 0) + delta
  return { ...s, scores }
}

function finish(s: PartyState): PartyState {
  return { ...s, phase: 'finished', carrier: -1, fuse: 0, remaining: 0 }
}

function endHunt(s: PartyState): PartyState {
  let result = finish(s)
  for (const slot of s.slots) {
    if (!s.seekers.includes(slot)) result = award(result, slot, SURVIVE_POINTS)
  }
  return result
}

function withRoster(s: PartyState, active: readonly number[]): PartyState {
  if (s.slots.every(slot => active.includes(slot))) return s
  const slots = s.slots.filter(slot => active.includes(slot))
  const seekers = s.seekers.filter(slot => slots.includes(slot))
  if (slots.length < MIN_PLAYERS) return finish({ ...s, seekers, slots })
  const next = slots[0] ?? 0
  if (s.mode === 'hide' && !seekers.length) seekers.push(next)
  const carrier = s.mode === 'potato' && !slots.includes(s.carrier) ? next : s.carrier
  return { ...s, slots, seekers, carrier }
}

interface ParkingSample {
  x: number
  y: number
  start: number
  last: number
  travel: number
  points: number
}

/** Only the room host advances scores. Time is seconds since synchronized GO. */
export class PartyReferee {
  state: PartyState
  private lastTime = 0
  private nextPass = 0
  private readonly lastHorn = new Map<number, number>()
  private readonly parking = new Map<number, ParkingSample>()
  private readonly hideSeconds: number
  private readonly huntDeadline: number
  private detonateAt: number

  constructor(private readonly setup: PartySetup, slots: readonly number[]) {
    this.state = initialParty(setup, slots)
    this.hideSeconds = this.state.mode === 'hide' ? this.state.remaining : 0
    this.huntDeadline = this.hideSeconds + (HUNT_SECONDS[setup.players] ?? MAX_TIME)
    this.detonateAt = this.state.fuse
  }

  private liveHunt(at: number): boolean {
    return this.state.phase === 'hunt' && Number.isFinite(at) && at >= this.lastTime && at < this.huntDeadline
  }

  /** Horn callbacks can arrive between physics ticks. Score against synchronized host time. */
  honk(slot: number, pose: PartyPoses, at = this.lastTime): number {
    const s = this.state
    if (!this.liveHunt(at) || !s.slots.includes(slot) || s.seekers.includes(slot)) return 0
    if (at < (this.lastHorn.get(slot) ?? -Infinity) + HORN_LOCK_SECONDS) return 0
    this.lastHorn.set(slot, at)
    const points = honkPoints(closest(slot, s.seekers, pose).range)
    if (points) this.state = award(s, slot, points)
    return points
  }

  /** Accept a selected hider near the world point using the host's fresh poses. */
  tap(tap: PartyTap, pose: PartyPoses, at = this.lastTime): boolean {
    const s = this.state
    const { slot, target } = tap
    if (!this.liveHunt(at) || !s.slots.includes(slot) || !s.seekers.includes(slot) ||
        !s.slots.includes(target) || s.seekers.includes(target) || !validPoint(tap)) return false
    const car = pose(target)
    if (!validPoint(pose(slot)) || !validPoint(car) || distance(tap, car) > TAP_TOLERANCE) return false

    this.parking.delete(target)
    const next = award({ ...s, seekers: [...s.seekers, target] }, slot, TAG_POINTS)
    this.state = next.seekers.length === s.slots.length ? finish(next) : next
    return true
  }

  advance(seconds: number, slots: readonly number[], pose: PartyPoses): PartyState {
    if (this.state.phase === 'finished' || !Number.isFinite(seconds) || seconds < this.lastTime) return this.state
    this.lastTime = seconds
    const current = withRoster(this.state, slots)
    if (current !== this.state) this.parking.clear()
    if (current.phase === 'finished') this.state = current
    else if (current.mode === 'potato') this.state = this.potato(current, pose)
    else this.state = this.hide(current, pose)
    return this.state
  }

  private hide(s: PartyState, pose: PartyPoses): PartyState {
    if (this.lastTime < this.hideSeconds) return { ...s, remaining: this.hideSeconds - this.lastTime }
    if (this.lastTime >= this.huntDeadline) return endHunt(s)
    let next: PartyState = { ...s, phase: 'hunt', remaining: this.huntDeadline - this.lastTime }
    for (const slot of s.slots) {
      if (s.seekers.includes(slot)) continue
      const { range, origin } = closest(slot, s.seekers, pose)
      const bonus = this.parkedBonus(slot, origin, range)
      if (bonus) next = award(next, slot, bonus)
    }
    return next.seekers.length === s.slots.length ? finish(next) : next
  }

  private parkedBonus(slot: number, car: Vector2 | undefined, range: number): number {
    if (!car || range > PARKED.range) {
      this.parking.delete(slot)
      return 0
    }
    const at = this.lastTime
    const points = range <= PARKED.close ? PARKED.closePoints : 1
    const last = this.parking.get(slot)
    const travel = last ? last.travel + distance(last, car) : 0
    if (!last || at - last.last > PARKED.maxGap || travel > PARKED.tolerance) {
      this.parking.set(slot, { x: car.x, y: car.y, start: at, last: at, travel: 0, points })
      return 0
    }
    const earned = Math.min(points, last.points)
    const due = at - last.start >= 1
    last.x = car.x
    last.y = car.y
    last.last = at
    if (due) last.start++
    last.travel = due ? 0 : travel
    last.points = due ? points : earned
    return due ? earned : 0
  }

  private potato(s: PartyState, pose: PartyPoses): PartyState {
    const at = Math.min(this.lastTime, POTATO_SECONDS)
    // Catch up deterministically after a host frame gap. At most one round's fuses can expire.
    while (this.detonateAt <= at) {
      const blast = s.blast + 1
      const blastSlot = s.carrier
      const index = (s.slots.indexOf(blastSlot) + 1) % s.slots.length
      const carrier = s.slots[index] ?? 0
      s = award({ ...s, blast, blastSlot, carrier }, blastSlot, -1)
      if (at === POTATO_SECONDS && this.detonateAt === at) return finish(s)
      this.nextPass = this.detonateAt + PASS_LOCK_SECONDS
      this.detonateAt = Math.min(POTATO_SECONDS, this.detonateAt + fuseLength(this.setup.seed, blast))
    }
    if (at >= this.nextPass) {
      const { nearest, range } = closest(s.carrier, s.slots, pose)
      if (range <= CONTACT_RADIUS) {
        this.nextPass = at + PASS_LOCK_SECONDS
        s = { ...s, carrier: nearest }
      }
    }
    return { ...s, remaining: POTATO_SECONDS - at, fuse: this.detonateAt - at }
  }
}
