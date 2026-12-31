import { GAME_NAME } from '@/domain/gameBrand'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import type { PaintChoice, PaintColor } from '@/domain/progression/carPaint'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { EventBus } from '@/application/eventBus'
import { NearbyOperationQueue, type NearbyOperation } from './nearbyOperationQueue'
import { NearbyTrackShare } from './nearbyTrackShare'
import { NearbyAppearanceSelection } from './nearbyAppearance'
import { NearbyLobby } from './nearbyLobby'
import { NearbyRosterDelivery } from './nearbyRosterDelivery'
import { NearbyResultDelivery, RESULT_DELIVERY_ERROR } from './nearbyResultDelivery'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { CAR_IDS, normalizeRouteKind, type CarId, type CreatorGhostChallenge, type LightingMode, type Track } from '@/domain/model'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { raceProgress } from '@/domain/race/ranking'
import { decodeProgress, Packet } from './raceWire'
import { NearbyRaceClock } from './nearbyRaceClock'
import { NearbyCountdown } from './nearbyCountdown'
import { NearbyRanking, rankNearby } from './nearbyRanking'
import { NearbyProgressSync } from './nearbyProgressSync'
import { NearbyCupState } from './nearbyCupState'
import { NearbyPoseSync, type NearbyVehiclePose, type PoseRacer } from './nearbyPoseSync'
import { NearbyRaceDiagnostics } from './nearbyRaceDiagnostics'
import { TrackReceiver } from './trackTransfer'
import { DEFAULT_PLAYER_IDENTITY, normalizePlayerIdentity, type PlayerIdentity } from './playerIdentity'
import { createHostLineup, populateLineupRacers, type RaceLineup, type RaceVehicleFinish } from './nearbyRaceLineup'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { DEFAULT_WEATHER, isWeatherId, type WeatherId } from '@/domain/race/weather'
import { decodeControl, encodeControl, validLineupPositions, NEARBY_WIRE_PROTOCOL_VERSION, type Control, type LobbyPlayer } from './controlProtocol'

import type { Course, NearbyStart, NearbyTransport, Phase, Purpose } from './nearbyRaceContracts'
import { NearbyLobbyDelivery, LobbyDeliveryTimeoutError, nearbyErrorKind } from './nearbyLobbyDelivery'
import { NearbyRoomConnection } from './nearbyRoomConnection'
import { NearbyReactions } from './nearbyReactions'
import { NearbyControlDelivery } from './nearbyControlDelivery'
export type { NearbyEvent, NearbyStart, NearbyTransport } from './nearbyRaceContracts'
export { LOBBY_DELIVERY_TIMEOUT_MS } from './nearbyLobbyDelivery'

const LOBBY_ACK_TIMEOUT_MS = 30_000

const INCOMPATIBLE_RACE_VERSION = `Multiplayer version mismatch. Update ${GAME_NAME} on every device.`
export { validLanIp } from './nearbyRoomConnection'

export class NearbyRace {
  private readonly changes = new EventBus<void>()
  private readonly starts = new EventBus<NearbyStart>()
  private readonly countdownStarts = new EventBus<number>()
  private readonly unsubscribe: () => void
  private phase: Phase = 'idle'
  private role: 'host' | 'guest' | null = null
  private purpose: Purpose = 'race'
  private round = 0
  private readonly cup = new NearbyCupState()
  private lightingOverride: LightingMode | null = null
  private unlockedCar: CarId | undefined
  private readonly share: NearbyTrackShare
  private readonly diagnostic: NearbyRaceDiagnostics
  private readonly operations = new NearbyOperationQueue()
  private get generation(): number { return this.operations.generation }
  private error: string | null = null
  private readonly connection: NearbyRoomConnection
  private get room() { return this.connection.roomName }
  private get hostId() { return this.connection.host }
  private get rooms() { return this.connection.discoveredRooms }
  private get pendingPairs() { return this.connection.pendingPeers }
  private get guests() { return this.connection.connectedGuests }
  private course: Course | null = null
  private localCar: CarId = CAR_IDS[0]
  private localIdentity: PlayerIdentity = DEFAULT_PLAYER_IDENTITY
  private readonly appearance = new NearbyAppearanceSelection()
  private localDisplayName: string | undefined
  readonly reactions = new NearbyReactions({
    state: () => ({ phase: this.phase, round: this.round, slot: this.slot, role: this.role }),
    finished: slot => this.racers.get(slot)?.time !== undefined && !this.racers.get(slot)?.left &&
      (this.role !== 'guest' || !this.resultDelivery.blocksRematch(this.round)),
    endpoints: () => this.connection.endpoints(), now: () => this.now(),
    send: (ids, message) => this.sendControl(ids, message),
  })
  private readonly lobby = new NearbyLobby()
  private readonly rosterDelivery = new NearbyRosterDelivery()
  private readonly armed = new Set<string>()
  private localSceneReady = false
  private readonly countdown: NearbyCountdown
  private readonly racers = new Map<number, PoseRacer>()
  private receiver: TrackReceiver | null = null
  private prepared: Pick<Course, 'laps' | 'lighting' | 'weather' | 'hostCar'> | null = null
  private readonly raceClock: NearbyRaceClock
  private readonly ranking = new NearbyRanking()
  private localProgress: number | null = null
  private slot = 0
  private readonly poseSync: NearbyPoseSync
  private readonly progressSync: NearbyProgressSync
  private readonly resultDelivery: NearbyResultDelivery
  private readonly controlDelivery: NearbyControlDelivery
  private readonly lobbyDelivery: NearbyLobbyDelivery
  private timeout: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly transport: NearbyTransport,
    private readonly validateTrack: (track: Track) => boolean,
    private readonly now = () => performance.now(),
    serializeSharedTrack: (track: Track, challenge?: CreatorGhostChallenge) => Promise<string> = async () => {
      throw new Error('Track signing is unavailable on this device.')
    },
  ) {
    this.connection = new NearbyRoomConnection({
      transport, phase: () => this.phase, purpose: () => this.purpose, role: () => this.role,
      generation: () => this.generation, setPhase: phase => this.setPhase(phase),
      setError: error => { this.error = error },
      armTimeout: message => this.armTimeout(message), clearTimeout: () => this.clearTimeout(),
      perform: (operation, action, active) => this.perform(operation, action, active),
      record: (event, details) => this.record(event, details), errorKind: nearbyErrorKind,
      changed: () => this.changed(), sendControl: (ids, message) => this.sendControl(ids, message),
      sendShareToReadyPeer: id => this.sendShareToReadyPeer(id),
      disconnected: id => this.disconnected(id), receive: (id, bytes) => this.receive(id, bytes),
      peerFailure: () => this.diagnostic.failure('peer_event', 'flow_error'), fail: message => this.fail(message),
    })
    this.share = new NearbyTrackShare(serializeSharedTrack)
    this.diagnostic = new NearbyRaceDiagnostics(this.now, () => ({
      phase: this.phase, purpose: this.purpose, role: this.role, round: this.round,
      cupTotal: this.cup.total, cupIndex: this.cup.index, slot: this.slot, hostId: this.hostId,
      course: this.course, localCar: this.localCar, localIdentity: this.localIdentity,
      localDisplayName: this.localDisplayName, rooms: this.rooms.size, pendingPairs: this.pendingPairs.size,
      guests: this.guests, racers: this.racers, lobby: this.lobby, progressSync: this.progressSync,
    }))
    this.poseSync = new NearbyPoseSync((ids, bytes) => transport.send(ids, bytes), this.now,
      (slot, sequence, accepted, at) => this.diagnostic.recordPose(slot, sequence, accepted, at))
    this.progressSync = new NearbyProgressSync((ids, bytes) => transport.send(ids, bytes), this.now)
    this.raceClock = new NearbyRaceClock({
      hostId: () => this.hostId,
      phase: () => this.phase,
      round: () => this.round,
      localSceneReady: () => this.localSceneReady,
      now: this.now,
      record: (event, details) => this.record(event, details),
      sendControl: (ids, message) => this.sendControl(ids, message),
      fail: (message, source) => this.fail(message, source),
    })
    this.countdown = new NearbyCountdown({
      now: this.now, send: (ids, bytes) => transport.send(ids, bytes),
      begin: startsAt => this.beginCountdown(startsAt),
      record: (event, details) => this.record(event, details),
      errorKind: nearbyErrorKind, fail: (message, source, error) => this.fail(message, source, error),
    })
    this.resultDelivery = new NearbyResultDelivery({
      generation: () => this.generation,
      round: () => this.round,
      isRacing: () => this.phase === 'racing',
      isConnected: peer => peer === this.hostId || this.guests.has(peer),
      send: (ids, bytes) => transport.send(ids, bytes),
      record: (event, details) => this.record(event, details),
      errorKind: nearbyErrorKind,
      changed: () => this.changed(),
      failed: () => { this.error = RESULT_DELIVERY_ERROR },
    })
    this.controlDelivery = new NearbyControlDelivery({
      transport, resultDelivery: this.resultDelivery, generation: () => this.generation,
      reactionRound: () => this.phase === 'racing' ? this.round : undefined,
      obsoleteReady: (round, choice) => round !== this.round || this.phase !== 'lobby' ||
        choice < this.lobby.localChoice || this.lobby.acknowledgedChoice(this.slot, choice),
      record: (event, details) => this.record(event, details), errorKind: nearbyErrorKind,
      fail: (message, source, error) => this.fail(message, source, error),
    })
    this.lobbyDelivery = new NearbyLobbyDelivery({
      transport,
      guests: this.guests,
      currentLobby: (active, round) => this.currentLobby(active, round),
      round: () => this.round,
      cupMetadata: () => this.cup.total ? { cupIndex: this.cup.index, cupTotal: this.cup.total } : {},
      record: (event, details) => this.record(event, details),
      errorKind: nearbyErrorKind,
      subscribe: listener => this.subscribe(listener),
      completeTransfer: () => { this.lobby.completeTransfer(); this.startHost() },
    })
    this.unsubscribe = transport.subscribe(event => this.connection.onEvent(event))
  }

  private canConfigure(): boolean {
    return this.role === 'host' && this.purpose === 'race' && (this.phase === 'hosting' || this.canRematch())
  }

  private configurableLapCount(): number | null {
    if (!this.course || !this.canConfigure()) return null
    if (this.cup.total > 0) {
      const track = this.phase === 'hosting' ? this.course.track : this.cup.next
      return track?.routeKind === 'point-to-point' ? null : this.cup.laps
    }
    return this.course.track.routeKind === 'point-to-point' ? null : this.course.laps
  }

  private roundSettings() {
    const next = this.canRematch() ? this.cup.next : undefined
    return {
      lighting: this.lightingOverride ?? next?.lighting ?? this.course?.lighting ?? null,
      weather: this.course?.weather ?? DEFAULT_WEATHER,
      hostCar: this.course?.hostCar ?? null,
      laps: this.course?.laps ?? null,
      configurableLaps: this.configurableLapCount(),
    }
  }

  snapshot() {
    return {
      phase: this.phase, purpose: this.purpose, role: this.role,
      error: this.error, room: this.room, track: this.course?.track.name,
      ...this.roundSettings(),
      lobbyTrack: this.phase === 'lobby' ? this.course?.track : undefined,
      incomingTrack: this.share.incoming?.name ?? null, sharedCount: this.share.sharedCount,
      shareStatus: this.share.status,
      rooms: [...this.rooms], players: this.phase === 'lobby' && this.role === 'guest' ? this.lobbyPlayers().length : 1 + this.guests.size,
      localCar: this.localCar, localReady: this.lobby.localAccepted, unlockPending: this.lobby.unlockPending,
      readyPending: this.phase === 'lobby' && this.role === 'guest' && this.lobby.readyPending(this.slot),
      lobbyPlayers: this.phase === 'lobby' ? this.lobbyPlayers() : [],
      canStart: this.purpose === 'race' && this.phase === 'hosting' &&
        this.guests.size > 0 && this.pendingPairs.size === 0,
      canRematch: this.canRematch(),
      cup: this.cup.snapshot(this.racers.keys()),
    }
  }

  setPerformanceCapture(capture: () => unknown): void { this.diagnostic.setPerformanceCapture(capture) }

  private diagnosticCounters() {
    return this.diagnostic.counters(this.poseSync, this.progressSync,
      { ...this.raceClock.diagnostics(), ranking: this.ranking.diagnostics() })
  }

  private archiveRace(): void { this.diagnostic.archiveWithPerformance(() => this.diagnosticCounters()) }

  diagnostics(): Promise<Record<string, unknown>> {
    return this.diagnostic.reportWithNative(this.diagnosticCounters(), this.transport, nearbyErrorKind)
  }

  subscribe(listener: () => void) { return this.changes.subscribe(listener) }
  onStart(listener: (start: NearbyStart) => void) { return this.starts.subscribe(listener) }
  onCountdown(listener: (startsAt: number) => void) { return this.countdownStarts.subscribe(listener) }
  localSlot(): number { return this.slot }

  /** Updated from the saved preference; sent only with reliable lobby setup. */
  setIdentity(identity: unknown): void {
    this.localIdentity = normalizePlayerIdentity(identity)
  }

  /** Read the equipped paint for the actual lobby car, including car changes and rematches. */
  setPaintProvider(provider: (car: CarId) => PaintChoice): void { this.appearance.paint = provider }

  setSkinProvider(provider: (car: CarId) => VehicleSkinId | undefined): void { this.appearance.skin = provider }

  setNeonColorProvider(provider: () => PaintColor | undefined): void { this.appearance.neon = provider }
  setAppearanceProvider(provider: (car: CarId) => ShopAppearance | undefined): void { this.appearance.committed = provider }

  paintChoices(): readonly RaceVehicleFinish[] {
    return [...this.racers].map(([slot, racer]) => ({
      slot, local: slot === this.slot, car: racer.ghost.car, paint: racer.paint ?? 'factory',
      ...(racer.skin ? { skin: racer.skin } : {}), ...(racer.nearbyAppearance ? { nearbyAppearance: racer.nearbyAppearance } : {}),
    }))
  }

  setDisplayName(name: unknown): void {
    this.localDisplayName = normalizeDisplayName(name)
  }

  host(course: Course): void {
    this.cup.reset()
    this.openHost(course, 'race')
  }

  /** All selected tracks run in order in the same room; no saved multiplayer presets. */
  hostCup(tracks: readonly Track[], car: CarId, laps: number): void {
    if (this.phase !== 'idle' || !isRaceLapCount(laps) || tracks.length < 1 || tracks.length > 12 ||
        !tracks.every(track => this.canRaceTrack(track))) return
    const first = tracks[0]
    if (!first) return
    this.cup.reset(tracks, laps)
    this.openHost({ track: first, car, lighting: first.lighting,
      laps: first.routeKind === 'point-to-point' ? 1 : laps }, 'race')
  }

  private configure(course: Course): boolean {
    this.course = course
    this.changed()
    return true
  }

  setLaps(laps: number): boolean {
    if (!this.course || !isRaceLapCount(laps) || this.configurableLapCount() === null) return false
    if (this.cup.total) this.cup.laps = laps
    return this.configure({ ...this.course, laps: this.course.track.routeKind === 'point-to-point' ? 1 : laps })
  }

  setLighting(lighting: LightingMode): boolean {
    if (!this.course || !this.canConfigure() || (lighting !== 'day' && lighting !== 'night')) return false
    this.lightingOverride = lighting
    return this.configure({ ...this.course, lighting })
  }

  setWeather(weather: WeatherId): boolean {
    if (!this.course || !this.canConfigure() || !isWeatherId(weather)) return false
    return this.configure({ ...this.course, weather })
  }

  setMatchHostCar(enabled: boolean): boolean {
    if (!this.course || !this.canConfigure()) return false
    const { hostCar, ...course } = this.course
    return this.configure(enabled ? { ...course, hostCar: course.car } : course)
  }

  hostShare(track: Track, challenge?: CreatorGhostChallenge): void {
    if (this.phase !== 'idle') return
    this.share.setChallenge(challenge)
    this.openHost({ track, laps: 1, lighting: track.lighting, car: this.localCar }, 'share')
  }

  private openHost(course: Course, purpose: Purpose): void {
    if (this.phase !== 'idle' || (purpose === 'race' && course.track.drift)) return
    this.purpose = purpose
    this.lightingOverride = null
    this.role = 'host'
    this.course = { ...course, weather: course.weather ?? DEFAULT_WEATHER }
    this.localCar = course.car
    const room = this.connection.createRoom(purpose)
    const active = this.begin('opening')
    this.perform('host', () => this.transport.host(room), active, () => this.setPhase('hosting'))
  }

  scan(car: CarId, purpose: Purpose = 'race'): void {
    if (this.phase !== 'idle') return
    this.purpose = purpose
    this.role = 'guest'
    this.cup.reset()
    this.localCar = car
    const active = this.begin('scanning')
    this.perform('scan', () => this.transport.scan(), active)
  }

  connect(id: string): void { this.connection.connect(id) }

  /** Direct local IPv4 fallback: UDP discovery can be filtered on phones and routers. */
  connectByIp(rawIp: string): void { this.connection.connectByIp(rawIp) }

  /** The host can select the next circuit without releasing any peer connection. */
  selectNextTrack(track: Track): boolean {
    if (!this.canRematch() || this.cup.total > 0 || !this.course || !this.canRaceTrack(track)) return false
    this.archiveRace()
    this.course = {
      ...this.course, track, lighting: this.lightingOverride ?? track.lighting,
      laps: track.routeKind === 'point-to-point' ? 1 : this.course.laps,
    }
    this.changed()
    return true
  }

  private canRaceTrack(track: Track): boolean { return !track.drift && this.validateTrack(track) }

  private canRematch(): boolean {
    return this.role === 'host' && this.purpose === 'race' && this.phase === 'racing' &&
      this.guests.size > 0 && this.pendingPairs.size === 0 && this.racers.size > 0 &&
      [...this.racers.values()].every(racer => racer.time !== undefined || racer.left) &&
      !this.resultDelivery.blocksRematch(this.round) &&
      (this.cup.total === 0 || this.cup.index < this.cup.total - 1)
  }

  /** All cars are done; keep the room open and stage another round. */
  start(): void {
    const first = this.snapshot().canStart
    const rematch = this.canRematch()
    if ((!first && !rematch) || !this.course) return
    // Save the previous circuit before switching to the next cup track.
    if (rematch) {
      this.clearRound()
      this.round = (this.round + 1) & 0xffff
      this.poseSync.setRound(this.round)
      this.progressSync.setRound(this.round)
    }
    if (rematch && this.cup.total > 0) {
      const next = this.cup.next
      if (!next) return
      this.cup.index++
      this.course = { ...this.course, track: next, lighting: this.lightingOverride ?? next.lighting,
        laps: next.routeKind === 'point-to-point' ? 1 : this.cup.laps }
    }
    const course = this.course
    const active = this.generation
    this.lobby.reset()
    this.appearance.reset()
    this.rosterDelivery.reset()
    this.setPhase('lobby')
    this.armTimeout('A player did not load the track in time.')
    void this.lobbyDelivery.prepareGuests(course, active, first).catch((error: unknown) => {
      if (active === this.generation) this.fail(error instanceof Error ? error.message : 'Could not share the track.', 'prepare', error)
    })
  }

  /** Once a round is proposed, the host owns the track and players own their consent. */
  selectLobbyCar(car: CarId): void {
    if (this.course?.hostCar || this.phase !== 'lobby' || this.lobby.unlockPending || !CAR_IDS.includes(car) || car === this.localCar) return
    if (this.lobby.localAccepted) return
    this.localCar = car
    this.unlockedCar = car
    if (this.course) this.course = { ...this.course, car }
    this.setLobbyReady(false)
  }

  setLobbyReady(accepted: boolean): void {
    if (this.phase !== 'lobby' || this.lobby.unlockPending || !this.course) return
    this.appearance.select(this.localCar, accepted)
    this.lobby.setLocalReady(accepted, this.role === 'guest')
    if (this.role === 'host') {
      this.publishLobby()
      this.startHost()
    } else {
      if (this.lobby.readyPending(this.slot) || this.lobby.unlockPending) {
        this.armTimeout('The host did not confirm your lobby readiness.', LOBBY_ACK_TIMEOUT_MS)
      }
      this.sendLobbyChoice()
      this.changed()
    }
  }

  private lobbyPlayers(): LobbyPlayer[] {
    const { appearance } = this.appearance.forCar(this.localCar)
    return this.lobby.players(this.role === 'guest', this.slot, { car: this.localCar, name: this.localDisplayName ?? null,
      ...(appearance ? { appearance } : {}) }, this.guests)
  }

  private publishLobby(): void {
    const active = this.generation
    const round = this.round
    const revision = this.lobby.nextRevision()
    const bytes = encodeControl({ type: 'lobby', round, revision, players: this.lobbyPlayers() })
    const ids = this.lobby.peerIds().filter(id => this.guests.has(id))
    this.rosterDelivery.publish(ids, {
      revision,
      send: id => this.lobbyDelivery.deliverLobbyPeer(id, bytes, active, round, 'roster'),
      settled: () => { if (this.currentLobby(active, round)) this.startHost() },
      failed: error => {
        if (this.currentLobby(active, round)) this.fail(error instanceof LobbyDeliveryTimeoutError
        ? 'Lobby synchronization timed out. Rejoin the room.'
        : 'Could not update a connected player’s lobby.', 'lobby_roster', error)
      },
      superseded: () => {
        if (this.currentLobby(active, round)) this.record('lobby_roster_delivery_superseded', { revision })
      },
    })
    this.changed()
  }

  private sendLobbyChoice(): void {
    if (!this.hostId) return
    this.sendControl([this.hostId], {
      type: 'ready', car: this.localCar, identity: this.localIdentity, round: this.round,
      ...this.appearance.forCar(this.localCar),
      protocolVersion: NEARBY_WIRE_PROTOCOL_VERSION, accepted: this.lobby.localAccepted, choice: this.lobby.localChoice,
      ...(this.localDisplayName ? { name: this.localDisplayName } : {}),
    })
  }

  private clearRound(): void {
    this.archiveRace()
    this.diagnostic.finishRound()
    this.clearRoundState()
  }

  /** Clear state shared by round changes and room teardown. */
  private clearRoundState(): void {
    this.reactions.reset()
    this.resultDelivery.reset()
    this.lobby.reset()
    this.appearance.reset()
    this.rosterDelivery.reset()
    this.armed.clear()
    this.racers.clear()
    this.countdown.reset()
    this.localSceneReady = false
    this.raceClock.reset()
    this.ranking.reset()
    this.localProgress = null
    this.receiver = null
    this.prepared = null
    this.poseSync.reset()
    this.progressSync.reset()
  }

  private currentLobby(active: number, round: number): boolean {
    return active === this.generation && round === this.round && this.phase === 'lobby'
  }


  update(vehicle: RaceVehicle, state?: RaceState): void {
    if (this.phase !== 'racing') return
    this.raceClock.advanceClockAudit()
    if (state) this.diagnostic.captureTraceFrame(vehicle, state)
    const recipients = this.connection.endpoints()
    this.poseSync.update(vehicle, this.slot, this.hostId, recipients, this.racers)
    if (state) {
      this.raceClock.recordSimulationElapsed(state.elapsed)
      this.localProgress = raceProgress(vehicle, state.path.points.length, state.startPathIndex,
        state.reversed, normalizeRouteKind(state.routeKind))
      if (state.path.splits?.length) this.localProgress = Math.fround(this.localProgress)
      this.progressSync.update(this.slot, this.localProgress, recipients)
      if (this.role === 'host') this.publishRanking()
    }
  }

  /** The finishing sample remains available after the room stops sending poses. */
  captureFinalFrame(vehicle: RaceVehicle, state: RaceState): void {
    if (this.phase === 'racing') {
      this.raceClock.captureFinal(state.elapsed)
      this.diagnostic.captureTraceFrame(vehicle, state, true)
    }
  }

  /** Unknown peers keep the HUD on LIVE instead of showing a fabricated rank. */
  livePosition(_vehicle: RaceVehicle, _state: RaceState): { position: number; vehicleCount: number } | null {
    if (this.phase !== 'racing' || !this.racers.has(this.slot)) return null
    if (this.role === 'guest' && !this.hostId) return null
    return this.ranking.position(this.slot, this.now())
  }

  private publishRanking(): void {
    if (this.role !== 'host' || this.phase !== 'racing') return
    const order = rankNearby([...this.racers].map(([slot, racer]) => ({
      slot, progress: slot === this.slot ? this.localProgress : this.progressSync.latest(slot),
      finish: racer.time, left: !!racer.left,
    })))
    const round = this.round
    this.ranking.publish(order, this.now(), (sequence, order) =>
      this.transport.send(this.connection.endpoints(), encodeControl({ type: 'ranking', round, sequence, order })),
    () => this.record('ranking_delivery_failed'))
  }

  /** Real elapsed race time; independent of capped physics catch-up. */
  synchronizedElapsed(): number | null { return this.raceClock.synchronizedElapsed() }

  recovered(): void { this.poseSync.recovered() }

  pendingSharedTrack(): Track | null { return this.share.incoming }

  /** A local storage rejection is retryable and must not tear down the room. */
  recordShareSaveFailure(reason: string): void {
    if (this.phase === 'share-review') this.diagnostic.failure('save_shared_track', reason)
  }

  respondToShare(saved: boolean): void {
    if (this.purpose !== 'share' || this.phase !== 'share-review' ||
        !this.share.incoming || !this.hostId) return
    const status = this.share.respond(saved)
    this.sendControl([this.hostId], { type: 'share-result', status })
    this.setPhase('waiting')
  }

  private sendShareToReadyPeer(id: string): void {
    if (!this.guests.has(id) || !this.share.isReady(id)) return
    const active = this.generation
    void this.share.send(id, this.course?.track,
      () => active === this.generation && this.guests.has(id),
      (ids, bytes) => this.transport.send(ids, bytes),
      chunks => this.record('track_shared', { chunks }),
    ).catch((error: unknown) => {
      if (active === this.generation) this.fail(
        error instanceof Error ? error.message : 'Could not send the nearby track.', 'send_track', error)
    })
  }

  /** Called only when Phaser has created the race scene and bound its controls. */
  sceneReady(): void {
    if (this.phase !== 'staging' || this.localSceneReady) return
    this.localSceneReady = true
    this.record('scene_ready')
    if (this.role === 'guest' && this.hostId) {
      this.raceClock.probeClock()
    } else if (this.role === 'host') {
      this.scheduleHostCountdown()
    }
  }

  remotePoses(): NearbyVehiclePose[] {
    return this.poseSync.remotePoses(this.racers, this.slot)
  }

  finish(time: number | null): void {
    if (this.phase !== 'racing' || !this.canRecordFinish(this.slot)) return
    this.sendControl(this.connection.endpoints(), { type: 'finish', slot: this.slot, time, round: this.round })
    this.recordFinish(this.slot, time)
  }

  cupStandings(): { slot: number; points: number }[] {
    return this.cup.standings(this.racers.keys())
  }

  standings() {
    return [...this.racers].map(([slot, racer]) => ({
      slot, car: racer.ghost.car, identity: racer.identity, name: racer.name, local: slot === this.slot,
      time: racer.time, left: racer.left ?? false,
    })).sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || a.slot - b.slot)
  }

  close(): void {
    if (this.phase === 'idle' && this.error === null) return
    const wasActive = this.phase !== 'idle'
    this.reset(null)
    if (wasActive) this.queueStop()
  }

  destroy(): void {
    this.close()
    this.unsubscribe()
    this.changes.clear()
    this.starts.clear()
    this.countdownStarts.clear()
  }

  private receive(id: string, bytes: Uint8Array<ArrayBuffer>): void {
    const fromHost = this.hostId === id
    const guestSlot = this.guests.get(id)
    if (!fromHost && guestSlot === undefined &&
        !(this.purpose === 'share' && this.role === 'host' && this.pendingPairs.has(id))) return
    if (this.receiveProgress(id, bytes, fromHost, guestSlot)) return
    if (this.receivePose(bytes, fromHost, guestSlot)) return
    if (this.receiveTrack(bytes, fromHost)) return
    if (bytes[0] !== Packet.Control) return
    const message = decodeControl(bytes)
    if (!message) return
    if (this.purpose === 'share') this.receiveShareControl(id, message, fromHost, guestSlot)
    else this.receiveRaceControl(id, message, fromHost, guestSlot)
  }

  private receiveProgress(id: string, bytes: Uint8Array<ArrayBuffer>, fromHost: boolean, guestSlot: number | undefined): boolean {
    if (this.phase !== 'racing' || bytes[0] !== Packet.Progress) return false
      const packet = decodeProgress(bytes)
      const racer = packet && this.racers.get(packet.slot)
      if (packet && racer && packet.slot !== this.slot && !racer.left &&
          racer.time === undefined && (fromHost || guestSlot === packet.slot)) {
        const accepted = this.progressSync.receive(packet)
        this.diagnostic.recordProgress(packet.slot, packet.sequence, accepted, this.now())
        if (accepted && !fromHost) {
          this.progressSync.relay(bytes, this.connection.endpoints(id))
          this.publishRanking()
        }
      }
    return true
  }

  private receivePose(bytes: Uint8Array<ArrayBuffer>, fromHost: boolean, guestSlot: number | undefined): boolean {
    if (this.phase !== 'racing' || !this.poseSync.receive(bytes, fromHost, guestSlot, this.slot, this.racers)) return false
      // Once the host has finished, its RaceSession no longer calls update().
      // Keep relaying active guest poses even while the results overlay is open.
      if (this.role === 'host' && guestSlot !== undefined && bytes[0] === Packet.Pose &&
          this.racers.get(this.slot)?.time !== undefined) {
        this.poseSync.relayRemaining(this.connection.endpoints(), this.racers)
      }
    return true
  }

  private receiveTrack(bytes: Uint8Array<ArrayBuffer>, fromHost: boolean): boolean {
    if (bytes[0] !== Packet.Track || !fromHost || this.phase !== 'preparing' || !this.receiver) return false
    const active = this.generation
    const receiver = this.receiver
    void receiver.receive(bytes).then((track) => {
        if (!track || active !== this.generation || this.receiver !== receiver) return
        this.receiver = null
        if (this.purpose === 'share') {
          this.share.receive(track)
          this.clearTimeout()
          this.setPhase('share-review')
          return
        }
        if (!this.prepared) throw new Error('Nearby race was not prepared.')
        if (!this.canRaceTrack(track)) throw new Error('The nearby track is not ready to race.')
        this.course = { ...this.prepared, track, car: this.localCar }
        this.clearTimeout()
        this.setPhase('lobby')
        this.sendLobbyChoice()
      }).catch((error: unknown) => {
        if (active === this.generation) this.fail(error instanceof Error ? error.message : 'Could not load the nearby track.', 'receive_track', error)
    })
    return true
  }

  private receiveShareControl(id: string, message: Control, fromHost: boolean, guestSlot: number | undefined): void {
    if (fromHost && this.phase === 'waiting' && message.type === 'share-offer') {
      this.receiver = new TrackReceiver()
      this.setPhase('preparing')
      this.armTimeout('The nearby track was not received in time.')
    } else if (this.role === 'host' && this.phase === 'hosting' && message.type === 'share-ready' &&
        (guestSlot !== undefined || this.pendingPairs.has(id))) {
      this.share.markReady(id)
      this.sendShareToReadyPeer(id)
    } else if (guestSlot !== undefined && this.phase === 'hosting' && message.type === 'share-result') {
      if (message.status === 'saved') this.share.markSaved(id)
      this.changed()
    }
  }

  private receiveRaceControl(id: string, message: Control, fromHost: boolean, guestSlot: number | undefined): void {
    const incomingRound = 'round' in message ? message.round ?? 0 : 0
    if (this.receivePrepare(message, fromHost, incomingRound)) return
    if (this.receiveReady(id, message, guestSlot, incomingRound)) return
    if (this.receiveRoster(message, fromHost, incomingRound)) return
    if (this.receiveLineup(message, fromHost, incomingRound)) return
    if (this.raceClock.receiveClockProbe(id, message, guestSlot, incomingRound)) return
    if (this.raceClock.receiveClockReply(message, fromHost, incomingRound)) return
    if (this.receiveRanking(message, fromHost, incomingRound)) return
    if (this.receiveArmed(id, message, guestSlot, incomingRound)) return
    if (this.phase === 'staging' && incomingRound === this.round) this.receiveCountdown(id, message, fromHost)
    if (message.type === 'reaction') this.reactions.receive(message, fromHost, guestSlot)
    else this.receiveResult(id, message, fromHost, guestSlot, incomingRound)
  }

  private receivePrepare(message: Control, fromHost: boolean, incomingRound: number): boolean {
    if (!fromHost || message.type !== 'prepare' ||
        !(this.phase === 'waiting' && incomingRound === this.round ||
          this.phase === 'racing' && incomingRound === ((this.round + 1) & 0xffff))) return false
    if (message.protocolVersion !== NEARBY_WIRE_PROTOCOL_VERSION || !message.weather) {
      this.fail(INCOMPATIBLE_RACE_VERSION, 'protocol')
      return true
    }
    if (this.phase === 'racing') {
      this.clearRound()
      this.round = incomingRound
      this.poseSync.setRound(this.round)
      this.progressSync.setRound(this.round)
    }
    this.cup.index = message.cupIndex ?? 0
    this.cup.total = message.cupTotal ?? 0
    this.slot = message.slot
    this.unlockedCar ??= this.localCar
    this.localCar = message.hostCar ?? this.unlockedCar
    this.prepared = { laps: message.laps, lighting: message.lighting, weather: message.weather,
      ...(message.hostCar ? { hostCar: message.hostCar } : {}) }
    this.receiver = new TrackReceiver()
    this.setPhase('preparing')
    this.armTimeout('The host did not start the race in time.')
    return true
  }

  private receiveReady(id: string, message: Control, guestSlot: number | undefined, incomingRound: number): boolean {
    if (guestSlot === undefined || this.phase !== 'lobby' || message.type !== 'ready' || incomingRound !== this.round) return false
      if (message.protocolVersion !== NEARBY_WIRE_PROTOCOL_VERSION) {
        this.fail(INCOMPATIBLE_RACE_VERSION, 'protocol')
        return true
      }
      if (message.accepted === undefined || message.choice === undefined) {
        this.fail(INCOMPATIBLE_RACE_VERSION, 'protocol')
        return true
      }
      if (!this.lobby.receiveChoice(id, { car: message.car, identity: message.identity,
        ...(message.name ? { name: message.name } : {}),
        ...(message.paint ? { paint: message.paint } : {}),
        ...(message.skin ? { skin: message.skin } : {}),
        ...(message.neonColor ? { neonColor: message.neonColor } : {}),
        ...(message.appearance ? { appearance: message.appearance } : {}),
        accepted: message.accepted, choice: message.choice })) return true
      if (this.lobby.peerCount === this.guests.size) this.clearTimeout()
      this.publishLobby()
      this.startHost()
    return true
  }

  private receiveRoster(message: Control, fromHost: boolean, incomingRound: number): boolean {
    if (!fromHost || this.phase !== 'lobby' || message.type !== 'lobby' || incomingRound !== this.round) return false
      if (this.lobby.receiveRoster(message.revision, message.players, this.slot)) {
        if (!this.lobby.readyPending(this.slot) && !this.lobby.unlockPending) this.clearTimeout()
        this.changed()
      }
    return true
  }

  private receiveLineup(message: Control, fromHost: boolean, incomingRound: number): boolean {
    if (!fromHost || this.phase !== 'lobby' || message.type !== 'lineup' || incomingRound !== this.round ||
        !this.course || !(this.lobby.localAccepted || this.lobby.unlockPending) ||
        !message.cars[0] || message.cars[this.slot] !== this.localCar) return false
      this.stage(this.course, message)
    return true
  }


  private receiveRanking(message: Control, fromHost: boolean, incomingRound: number): boolean {
    if (!fromHost || this.phase !== 'racing' || message.type !== 'ranking' || incomingRound !== this.round) return false
    if (message.order.length && (message.order.length !== this.racers.size ||
        message.order.some(slot => !this.racers.has(slot)))) return true
      this.ranking.receive(message.sequence, message.order, this.now())
    return true
  }

  private receiveArmed(id: string, message: Control, guestSlot: number | undefined, incomingRound: number): boolean {
    if (guestSlot === undefined || this.phase !== 'staging' || message.type !== 'armed' || incomingRound !== this.round) return false
      this.armed.add(id)
      this.scheduleHostCountdown()
    return true
  }

  private receiveCountdown(id: string, message: Control, fromHost: boolean): void {
    if (!fromHost) this.countdown.receiveFromGuest(id, message)
    else if (this.localSceneReady && this.raceClock.estimate) {
      this.countdown.receiveFromHost(id, message, this.raceClock.estimate.offsetMs)
    }
  }

  private receiveResult(id: string, message: Control, fromHost: boolean, guestSlot: number | undefined, incomingRound: number): void {
    if (this.phase === 'racing' && incomingRound === this.round && message.type === 'finish' &&
        message.slot !== this.slot && (fromHost || message.slot === guestSlot)) {
      if (this.canRecordFinish(message.slot)) {
        if (!fromHost) this.sendControl(this.connection.endpoints(id), message)
        this.recordFinish(message.slot, message.time)
      }
    } else if (this.phase === 'racing' && incomingRound === this.round && fromHost && message.type === 'left' && message.slot !== this.slot) {
      this.markLeft(message.slot)
    }
  }

  private localCosmetics() {
    return { name: this.localDisplayName, paint: (car: CarId) => this.appearance.forCar(car).paint,
      skin: (car: CarId) => this.appearance.forCar(car).skin, neonColor: () => this.appearance.forCar(this.localCar).neonColor,
      appearance: (car: CarId) => this.appearance.forCar(car).appearance }
  }

  private startHost(): void {
    if (!this.course || this.phase !== 'lobby' || this.rosterDelivery.pending || !this.lobby.canStage(this.guests)) return
    const lineup = createHostLineup({ ...this.localCosmetics(), car: this.course.car, identity: this.localIdentity }, this.guests, this.lobby, !!this.course.hostCar)
    if (!lineup) return
    this.stage(this.course, lineup)
    const { names, ...rest } = lineup
    this.sendControl([...this.guests.keys()], { type: 'lineup', ...rest, round: this.round,
      ...(names.some(name => name !== null) ? { names } : {}) })
  }

  private stage(course: Course, lineup: RaceLineup): void {
    const gridSlot = lineup.positions[this.slot]
    if (gridSlot === null || gridSlot === undefined || !validLineupPositions(lineup.cars, lineup.positions)) {
      this.fail('The multiplayer starting grid is invalid.')
      return
    }
    populateLineupRacers(lineup, { ...this.localCosmetics(), slot: this.slot }, this.racers)
    this.setPhase('staging')
    this.armTimeout('A player did not finish loading the race scene.')
    this.starts.publish({ ...course, weather: course.weather ?? DEFAULT_WEATHER, gridSlot })
  }

  private scheduleHostCountdown(): void {
    if (this.role !== 'host' || this.phase !== 'staging' || !this.localSceneReady ||
        this.armed.size !== this.guests.size) return
    this.countdown.propose([...this.armed], this.round)
  }

  private beginCountdown(startsAt: number): void {
    if (this.phase !== 'staging') return
    this.clearTimeout()
    this.raceClock.begin(startsAt)
    this.poseSync.setStartAt(startsAt)
    this.setPhase('racing')
    this.record('countdown_scheduled', { remainingMs: Math.round(startsAt - this.now()) })
    this.countdownStarts.publish(startsAt)
  }

  private recordFinish(slot: number, time: number | null): boolean {
    const racer = this.racers.get(slot)
    if (!racer || racer.time !== undefined || racer.left) return false
    racer.time = time
    this.publishStandings()
    return true
  }

  private publishStandings(): void {
    this.publishRanking()
    this.cup.score(this.standings())
    this.changed()
  }

  private canRecordFinish(slot: number): boolean {
    const racer = this.racers.get(slot)
    return !!racer && racer.time === undefined && !racer.left
  }

  private disconnected(id: string): void {
    if (this.resultDelivery.disconnect(id) && this.error === RESULT_DELIVERY_ERROR) {
      this.error = null
    }
    this.connection.removePending(id)
    this.share.disconnect(id)
    if (id === this.hostId) { this.hostDisconnected(); return }
    const slot = this.connection.removeGuest(id)
    if (slot === undefined) { this.changed(); return }
    switch (this.phase) {
      case 'preparing':
      case 'staging': this.fail('A player left while the race was loading.'); return
      case 'lobby': this.lobbyGuestDisconnected(id); return
      case 'racing':
        if (this.raceClock.waitingForGo()) { this.fail('A player left before the race started.'); return }
        this.sendControl(this.connection.endpoints(), { type: 'left', slot, round: this.round })
        this.markLeft(slot)
        return
      default: this.changed()
    }
  }

  private hostDisconnected(): void {
    if (this.phase !== 'racing' || this.raceClock.waitingForGo()) {
      this.fail('The host left the nearby room.')
      return
    }
    this.connection.clearHost()
    for (const [slot, racer] of this.racers) {
      if (slot !== this.slot && racer.time === undefined) racer.left = true
    }
    this.publishStandings()
  }

  private lobbyGuestDisconnected(id: string): void {
    this.lobby.removePeer(id)
    this.rosterDelivery.removePeer(id)
    if (!this.guests.size) { this.fail('All other players left the room.'); return }
    if (this.lobby.peerCount === this.guests.size) this.clearTimeout()
    this.publishLobby()
    this.startHost()
  }

  private markLeft(slot: number): void {
    const racer = this.racers.get(slot)
    if (!racer) return
    racer.left = true
    this.publishStandings()
  }

  private sendControl(ids: string[], message: Control): void { this.controlDelivery.send(ids, message) }


  private begin(phase: Phase): number {
    this.diagnostic.begin()
    this.poseSync.resetCounts()
    this.error = null
    this.setPhase(phase)
    return this.operations.invalidate()
  }

  private perform(operation: string, action: NearbyOperation, active: number, complete?: () => void): void {
    this.operations.perform(active, action, () => {
      this.record('operation', { operation, result: 'started' })
    }, (outcome) => {
      this.record('operation', { operation, result: outcome ?? 'succeeded' })
      if (!outcome) complete?.()
    }, (error) => {
      this.record('operation', { operation, result: 'failed', error: nearbyErrorKind(error) })
      this.fail(error instanceof Error ? error.message : 'Nearby connection failed.', operation, error)
    })
  }

  private queueStop(): void {
    this.operations.stop(async () => {
      this.record('operation', { operation: 'stop', result: 'started' })
      await this.transport.stop()
      this.record('operation', { operation: 'stop', result: 'succeeded' })
    }, (error) => {
      this.record('operation', { operation: 'stop', result: 'failed', error: nearbyErrorKind(error) })
    })
  }

  private fail(message: string, source = 'flow', error?: unknown): void {
    this.diagnostic.failure(source, error === undefined ? 'flow_error' : nearbyErrorKind(error))
    this.reset(message)
    this.queueStop()
  }

  private reset(error: string | null): void {
    this.archiveRace()
    this.diagnostic.finishRoom()
    this.operations.invalidate()
    this.clearTimeout()
    this.course = null
    this.unlockedCar = undefined
    this.share.reset()
    this.round = 0
    this.cup.reset()
    this.lightingOverride = null
    this.purpose = 'race'
    this.connection.reset()
    this.clearRoundState()
    this.slot = 0
    this.error = error
    this.setPhase('idle')
  }

  private armTimeout(message: string, duration = 30_000): void {
    this.clearTimeout()
    this.timeout = setTimeout(() => this.fail(message), duration)
  }

  private clearTimeout(): void { clearTimeout(this.timeout) }
  private changed(): void { this.changes.publish() }
  private record(event: string, details: Record<string, unknown> = {}): void {
    this.diagnostic.record(event, details)
  }

  private setPhase(phase: Phase): void {
    const from = this.phase
    this.phase = phase
    this.record('phase', { from, to: phase, role: this.role })
    this.changed()
  }
}
