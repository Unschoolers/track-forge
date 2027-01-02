import { distance } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { NEARBY_START_GRID_SIZE } from '@/domain/race/startGrid'
import {
  DEFAULT_HIDE_SECONDS, DEFAULT_ROUND_SECONDS, DEFAULT_FUSE_RANGE, FUSE_RANGES,
  huntDuration, type PartyMode, type PartySetup,
} from './timers'

export type { PartyMode, PartySetup } from './timers'
export { DEFAULT_HIDE_SECONDS, PARTY_TIMES as HIDE_TIMES, isPartySeconds as isHideSeconds } from './timers'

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

const MIN_PLAYERS = 2
const PARTY_COORDINATE_BOUND = 2048
const MAX_SAMPLE_GAP = .4
const PARKED = { close: 90, range: 180, closePoints: 2, tolerance: 5 }
const FUSE_MIX = 0x9e3779b1
const FUSE_SHIFT = 16
const PASS_LOCK_SECONDS = 2
const CONTACT_RADIUS = 36
const TAP_TOLERANCE = 36
// Tighter than bumper contact so parked neighbours remain hidden.
const OVERLAP_RADIUS = 16
const OVERLAP_SECONDS = 1
const TAG_POINTS = 15
const SURVIVE_POINTS = 20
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
  const remaining = hide ? setup.hideSeconds ?? DEFAULT_HIDE_SECONDS : setup.roundSeconds ?? DEFAULT_ROUND_SECONDS
  return {
    mode: setup.mode, phase: hide ? 'hiding' : 'fuse', remaining,
    fuse: hide ? 0 : fuseLength(setup, 0, remaining), carrier: hide ? -1 : first, blast: 0, blastSlot: -1,
    slots: [...slots], seekers: hide ? [first] : [], scores: Array<number>(SLOT_COUNT).fill(0),
  }
}

function fuseLength(setup: PartySetup, blast: number, remaining: number) {
  const { min, max } = FUSE_RANGES[setup.fuseRange ?? DEFAULT_FUSE_RANGE]
  // Leave enough time for a whole number of legal fuses, including the final blast.
  const options: number[] = []
  for (let duration = min; duration <= max && duration <= remaining; duration++) {
    const left = remaining - duration
    if (Math.ceil(left / max) <= Math.floor(left / min)) options.push(duration)
  }
  const mix = Math.imul(setup.seed + blast, FUSE_MIX) >>> 0
  const chosen = options[(mix >>> FUSE_SHIFT) % options.length]
  if (!chosen) throw new RangeError('Round length cannot be filled with the selected fuses.')
  return chosen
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
  private readonly overlaps = new Map<number, number>()
  private readonly parking = new Map<number, ParkingSample>()
  private readonly hideSeconds: number
  private readonly deadline: number
  private detonateAt: number

  constructor(private readonly setup: PartySetup, slots: readonly number[]) {
    this.state = initialParty(setup, slots)
    this.hideSeconds = this.state.mode === 'hide' ? this.state.remaining : 0
    this.deadline = setup.mode === 'hide' ? this.hideSeconds + huntDuration(setup) : this.state.remaining
    this.detonateAt = this.state.fuse
  }

  private liveHunt(at: number): boolean {
    return this.state.phase === 'hunt' && Number.isFinite(at) && at >= this.lastTime && at < this.deadline
  }

  /** Accept a selected hider near the world point using the host's fresh poses. */
  tap(tap: PartyTap, pose: PartyPoses, at = this.lastTime): boolean {
    const s = this.state
    const { slot, target } = tap
    if (!this.liveHunt(at) || !s.slots.includes(slot) || !s.seekers.includes(slot) ||
        !s.slots.includes(target) || s.seekers.includes(target) || !validPoint(tap)) return false
    const car = pose(target)
    if (!validPoint(pose(slot)) || !validPoint(car) || distance(tap, car) > TAP_TOLERANCE) return false

    this.state = this.catchHider(s, slot, target)
    return true
  }

  private catchHider(s: PartyState, seeker: number, target: number): PartyState {
    this.parking.delete(target)
    const next = award({ ...s, seekers: [...s.seekers, target] }, seeker, TAG_POINTS)
    return next.seekers.length === s.slots.length ? finish(next) : next
  }

  advance(seconds: number, slots: readonly number[], pose: PartyPoses): PartyState {
    if (this.state.phase === 'finished' || !Number.isFinite(seconds) || seconds < this.lastTime) return this.state
    if (seconds - this.lastTime > MAX_SAMPLE_GAP) this.overlaps.clear()
    this.lastTime = seconds
    const current = withRoster(this.state, slots)
    if (current !== this.state) {
      this.parking.clear()
      this.overlaps.clear()
    }
    if (current.phase === 'finished') this.state = current
    else if (current.mode === 'potato') this.state = this.potato(current, pose)
    else this.state = this.hide(current, pose)
    return this.state
  }

  private hide(s: PartyState, pose: PartyPoses): PartyState {
    if (this.lastTime < this.hideSeconds) return { ...s, remaining: this.hideSeconds - this.lastTime }
    if (s.seekers.length === s.slots.length) return finish(s)
    if (this.lastTime >= this.deadline) return endHunt(s)
    let next: PartyState = { ...s, phase: 'hunt', remaining: this.deadline - this.lastTime }
    for (const slot of s.slots) {
      if (s.seekers.includes(slot)) continue
      next = this.checkHider(next, slot, s.seekers, pose)
    }
    return next
  }

  // Only seekers active at the start of this tick can catch someone.
  private checkHider(s: PartyState, slot: number, seekers: readonly number[], pose: PartyPoses): PartyState {
    const car = pose(slot)
    let nearest = Infinity
    for (const seeker of seekers) {
      const other = pose(seeker)
      const range = car && other ? distance(car, other) : Infinity
      nearest = Math.min(nearest, range)
      if (this.heldOverlap(seeker, slot, range)) return this.catchHider(s, seeker, slot)
    }
    const bonus = this.parkedBonus(slot, car, nearest)
    return bonus ? award(s, slot, bonus) : s
  }

  private heldOverlap(seeker: number, hider: number, range: number): boolean {
    const pair = seeker * SLOT_COUNT + hider
    if (!(range <= OVERLAP_RADIUS)) {
      this.overlaps.delete(pair)
      return false
    }
    const start = this.overlaps.get(pair)
    if (start === undefined) this.overlaps.set(pair, this.lastTime)
    return start !== undefined && this.lastTime - start >= OVERLAP_SECONDS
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
    if (!last || at - last.last > MAX_SAMPLE_GAP || travel > PARKED.tolerance) {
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
    const at = Math.min(this.lastTime, this.deadline)
    // Catch up deterministically after a host frame gap. At most one round's fuses can expire.
    while (this.detonateAt <= at) {
      const blast = s.blast + 1
      const blastSlot = s.carrier
      const index = (s.slots.indexOf(blastSlot) + 1) % s.slots.length
      const carrier = s.slots[index] ?? 0
      s = award({ ...s, blast, blastSlot, carrier }, blastSlot, -1)
      if (this.detonateAt === this.deadline) return finish(s)
      this.nextPass = this.detonateAt + PASS_LOCK_SECONDS
      this.detonateAt += fuseLength(this.setup, blast, this.deadline - this.detonateAt)
    }
    if (at >= this.nextPass) {
      const { nearest, range } = closest(s.carrier, s.slots, pose)
      if (range <= CONTACT_RADIUS) {
        this.nextPass = at + PASS_LOCK_SECONDS
        s = { ...s, carrier: nearest }
      }
    }
    return { ...s, remaining: this.deadline - at, fuse: this.detonateAt - at }
  }
}
