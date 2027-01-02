import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { partyLayout, isArenaPosition } from '@/domain/party/arena'
import { PartyDrive } from '@/domain/party/drive'
import { initialParty, PartyReferee, type PartyReveal, type PartySetup, type PartyState } from '@/domain/party/rules'
import type { Vector2 } from '@/domain/model'
import type { RaceStep } from '@/domain/race/raceEngine'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'

type Room = Pick<NearbyRace, 'localSlot' | 'party' | 'partySlots' | 'partyPose' | 'partyComplete' | 'synchronizedElapsed'>
const HOST_SLOT = 0
const SEND_INTERVAL = .1
const MIN_PLAYERS = 2
const STARTUP_GRACE_SECONDS = 5
const POSE_GRACE_SECONDS = 2

/** One round, including temporary paint and horn cues. Never stored in the Garage. */
export class PartyRound {
  readonly layout: ReturnType<typeof partyLayout>
  readonly local: number
  readonly paints = new Map<number, string>()
  private readonly drive: PartyDrive
  private readonly referee?: PartyReferee
  private readonly cleanups: (() => void)[]
  private player?: RaceVehicle
  private nextSend = 0
  private readonly sightings: { x: number; y: number; at: number; fresh: boolean }[] = []
  private readonly active: number[] = []
  private time = 0
  private current: PartyState
  parked = false
  painting = false
  sample?: (x: number, y: number, picked: (color: string) => void) => void

  constructor(private readonly room: Room, setup: PartySetup, private readonly grid: number) {
    this.local = room.localSlot()
    this.layout = partyLayout(setup.seed, setup.players)
    this.drive = new PartyDrive(this.layout)
    const slots = room.partySlots()
    this.current = initialParty(setup, slots)
    if (this.local === HOST_SLOT) this.referee = new PartyReferee(setup, slots)
    this.cleanups = [
      room.party.onState(state => { if (!this.referee && state.mode === setup.mode) this.current = state }),
      room.party.onHorn(slot => this.referee?.honk(slot, this.pose, room.synchronizedElapsed() ?? this.time)),
      room.party.onTap(tap => this.referee?.tap(tap, this.pose, room.synchronizedElapsed() ?? this.time)),
      room.party.onPaint((slot, data) => { this.paints.set(slot, data) }),
    ]
  }

  get state() { return this.current }
  get spectating() { return !this.current.slots.includes(this.local) }
  get seeker() { return this.current.seekers.includes(this.local) }
  get waiting() { return this.seeker && this.current.phase === 'hiding' }
  get canSeek() { return this.current.phase === 'hunt' && this.seeker && !this.spectating }
  get canPaint() {
    return this.current.mode === 'hide' && !this.seeker && !this.spectating && this.current.phase !== 'finished'
  }
  get points() { return this.current.scores[this.local] ?? 0 }
  get place() { return 1 + this.current.slots.filter(slot => (this.current.scores[slot] ?? 0) > this.points).length }

  tap(target: number, point: Vector2) {
    return this.canSeek && this.room.party.sendTap(target, point)
  }

  sendPaint(data: string) {
    if (!this.canPaint) return
    this.paints.set(this.local, data)
    this.room.party.sendPaint(data)
  }

  private readonly pose = (slot: number) => {
    const car = slot === this.local ? this.player : this.room.partyPose(slot)
    return car && isArenaPosition(this.layout, car) ? car : undefined
  }

  private readonly freshPose = (slot: number) => {
    const last = this.sightings[slot]
    return last?.fresh ? last : undefined
  }

  /** One measurement per player per step. A brief gap keeps the slot but never grants contact. */
  private present(slot: number, seconds: number) {
    const car = this.pose(slot)
    const last = this.sightings[slot]
    if (!car) {
      if (last) last.fresh = false
      return slot === HOST_SLOT || seconds <= STARTUP_GRACE_SECONDS || seconds - (last?.at ?? 0) <= POSE_GRACE_SECONDS
    }
    if (last) {
      last.x = car.x
      last.y = car.y
      last.at = seconds
      last.fresh = true
    } else this.sightings[slot] = { x: car.x, y: car.y, at: seconds, fresh: true }
    return true
  }

  private activeSlots(seconds: number) {
    this.active.length = 0
    for (const slot of this.room.partySlots()) {
      if (this.current.slots.includes(slot) && this.present(slot, seconds)) this.active.push(slot)
    }
    return this.active
  }

  initialize(state: RaceState) { return this.drive.initialize(state, this.grid) }

  private revealSurvivors(state: PartyState): PartyState {
    if (state.slots.length < MIN_PLAYERS) return state
    const reveal: PartyReveal[] = []
    for (const slot of state.slots) {
      if (state.seekers.includes(slot)) continue
      const last = this.sightings[slot]
      if (!last) continue
      reveal.push({ slot, x: last.x, y: last.y })
    }
    return reveal.length ? { ...state, reveal } : state
  }

  private advanceHost(seconds: number) {
    if (!this.referee) return
    const state = this.referee.advance(seconds, this.activeSlots(seconds), this.freshPose)
    const next = state.phase === 'finished' && state.mode === 'hide' ? this.revealSurvivors(state) : state
    if (seconds >= this.nextSend || next.phase !== this.current.phase || next.carrier !== this.current.carrier ||
      next.slots.length !== this.current.slots.length || next.blast !== this.current.blast ||
      next.seekers.length !== this.current.seekers.length) {
      this.room.party.sendState(next)
      this.nextSend = seconds + SEND_INTERVAL
    }
    this.current = next
  }

  readonly step: RaceStep = (state, input, dt, random) => {
    this.time = state.elapsed + dt
    this.drive.carrying = this.current.carrier === this.local
    this.drive.parked = this.spectating || this.waiting || ((this.parked || this.painting) && this.canPaint)
    const frame = this.drive.step(state, input, dt, random)
    const player = frame.state.vehicles[0]
    if (!player) throw new Error('Missing Party driver')
    this.player = player
    this.advanceHost(this.room.synchronizedElapsed() ?? this.time)
    if (this.current.phase !== 'finished') return frame
    this.room.partyComplete()
    return { ...frame, state: { ...frame.state, phase: 'finished', vehicles: [{ ...player, finishedAt: this.time }] } }
  }

  destroy() {
    for (const dispose of this.cleanups.splice(0)) dispose()
    this.paints.clear()
    this.sightings.length = 0
    delete this.sample
  }
}
