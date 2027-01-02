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
import { NearbyRanking, nearbyStandings, rankNearby, validDriftProgress, validRoundResult } from './nearbyRanking'
import { NearbyProgressSync } from './nearbyProgressSync'
import type { PartyMode, PartyTimer } from '@/domain/party/timers'
import { NearbyParty } from './nearbyParty'
import { freshPartyCourse, NearbyCourseSettings, partyCourse } from './nearbyCourseSettings'
import { NearbyPoseSync, type NearbyVehiclePose, type PoseRacer } from './nearbyPoseSync'
import { NearbyRaceDiagnostics } from './nearbyRaceDiagnostics'
import { TrackReceiver } from './trackTransfer'
import { DEFAULT_PLAYER_IDENTITY, normalizePlayerIdentity, type PlayerIdentity } from './playerIdentity'
import { createHostLineup, lineupPaints, populateLineupRacers, type RaceLineup, type RaceVehicleFinish } from './nearbyRaceLineup'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { DEFAULT_WEATHER, type WeatherId } from '@/domain/race/weather'
import { decodeControl, encodeControl, validLineupPositions, nearbyProtocol, NEARBY_DRIFT_PROTOCOL_VERSION, supportedNearbyProtocol, type Control, type LobbyPlayer } from './controlProtocol'

import type { Course, NearbyStart, NearbyTransport, Phase, Purpose } from './nearbyRaceContracts'
import { NearbyLobbyDelivery, LobbyDeliveryTimeoutError, nearbyErrorKind } from './nearbyLobbyDelivery'
import { NearbyRoomConnection } from './nearbyRoomConnection'
import { NearbyReactions } from './nearbyReactions'
import { NearbyControlDelivery } from './nearbyControlDelivery'
export type { NearbyEvent, NearbyStart, NearbyTransport } from './nearbyRaceContracts'
export { LOBBY_DELIVERY_TIMEOUT_MS } from './nearbyLobbyDelivery'

const PARTY_POSE_MAX_AGE_MS = 400
const PARTY_HOST_TIMEOUT_MS = 10_000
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
  private readonly settings = new NearbyCourseSettings(() => this.canConfigure(), () => this.changed())
  private get cup() { return this.settings.cup }
  private get course() { return this.settings.course }
  private set course(course: Course | null) { this.settings.course = course }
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
  private localCar: CarId = CAR_IDS[0]
  private localIdentity: PlayerIdentity = DEFAULT_PLAYER_IDENTITY
  private readonly appearance = new NearbyAppearanceSelection()
  private localDisplayName: string | undefined
  readonly party = new NearbyParty({
    round: () => this.round, slot: () => this.slot, host: () => this.role === 'host', now: () => this.now(),
    active: slot => this.phase === 'racing' && !this.raceClock.waitingForGo() && !!this.activeRacer(slot),
    send: (message, except) => this.sendControl(this.connection.endpoints(except), message),
  })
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
  private prepared: (Pick<Course, 'laps' | 'lighting' | 'weather' | 'hostCar'> & { drift: boolean }) | null = null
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
    this.party.onState(() => this.watchPartyHost())
    this.unsubscribe = transport.subscribe(event => this.connection.onEvent(event))
  }

  private canConfigure(): boolean {
    return this.role === 'host' && this.purpose === 'race' && (this.phase === 'hosting' || this.canRematch())
  }

  private get drift() { return this.course?.track.drift }

  private canStart() {
    return this.purpose === 'race' && this.phase === 'hosting' && this.guests.size > 0 && this.pendingPairs.size === 0
  }

  snapshot() {
    const canRematch = this.canRematch()
    return {
      phase: this.phase, purpose: this.purpose, role: this.role,
      error: this.error, room: this.room, track: this.course?.track.name,
      ...this.settings.snapshot(canRematch),
      lobbyTrack: this.phase === 'lobby' ? this.course?.track : undefined,
      incomingTrack: this.share.incoming?.name ?? null, sharedCount: this.share.sharedCount,
      shareStatus: this.share.status,
      rooms: [...this.rooms], players: this.phase === 'lobby' && this.role === 'guest' ? this.lobbyPlayers().length : 1 + this.guests.size,
      localCar: this.localCar, localReady: this.lobby.localAccepted, unlockPending: this.lobby.unlockPending,
      readyPending: this.phase === 'lobby' && this.role === 'guest' && this.lobby.readyPending(this.slot),
      lobbyPlayers: this.phase === 'lobby' ? this.lobbyPlayers() : [],
      canStart: this.canStart(), canRematch,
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
    return lineupPaints(this.racers, this.slot)
  }

  setDisplayName(name: unknown): void {
    this.localDisplayName = normalizeDisplayName(name)
  }

  hostParty(mode: PartyMode, car: CarId): void {
    if (this.phase === 'idle') this.host(freshPartyCourse(mode, car))
  }

  host(course: Course): void {
    if (this.phase !== 'idle' || (course.track.drift && !this.validateTrack(course.track))) return
    this.cup.reset()
    this.openHost(course, 'race')
  }

  /** All selected tracks run in order in the same room; no saved multiplayer presets. */
  hostCup(tracks: readonly Track[], car: CarId, laps: number): void {
    if (this.phase !== 'idle' || !isRaceLapCount(laps) || tracks.length < 1 || tracks.length > 12 ||
        !tracks.every(track => !track.drift && this.validateTrack(track))) return
    const first = tracks[0]
    if (!first) return
    this.cup.reset(tracks, laps)
    this.openHost({ track: first, car, lighting: first.lighting,
      laps: first.routeKind === 'point-to-point' ? 1 : laps }, 'race')
  }

  setLaps(laps: number) { return this.settings.setLaps(laps, this.canRematch()) }
  setPartyTimer(key: PartyTimer, value: unknown): boolean { return this.settings.setPartyTimer(key, value) }
  setHideSeconds(seconds: number) { return this.setPartyTimer('hideSeconds', seconds) }
  setLighting(lighting: LightingMode) { return this.settings.setLighting(lighting) }
  setWeather(weather: WeatherId) { return this.settings.setWeather(weather) }
  setMatchHostCar(enabled: boolean) { return this.settings.setMatchHostCar(enabled) }

  hostShare(track: Track, challenge?: CreatorGhostChallenge): void {
    if (this.phase !== 'idle') return
    this.share.setChallenge(challenge)
    this.openHost({ track, laps: 1, lighting: track.lighting, car: this.localCar }, 'share')
  }

  private openHost(course: Course, purpose: Purpose): void {
    this.purpose = purpose
    this.role = 'host'
    this.course = { ...course, laps: course.track.drift?.laps ?? course.laps, weather: course.weather ?? DEFAULT_WEATHER }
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
    if (!this.canRematch() || this.cup.total > 0 || !this.course || this.course.party || !this.validateTrack(track)) return false
    this.archiveRace()
    this.settings.select(track)
    return true
  }

  private settled(): boolean {
    return this.course?.party ? this.party.finished : [...this.racers.values()].every(racer => racer.time !== undefined || racer.left)
  }

  private canRematch(): boolean {
    return this.role === 'host' && this.purpose === 'race' && this.phase === 'racing' &&
      this.guests.size > 0 && this.pendingPairs.size === 0 && this.racers.size > 0 &&
      this.settled() && !this.resultDelivery.blocksRematch(this.round) &&
      (this.cup.total === 0 || this.cup.index < this.cup.total - 1)
  }

  /** All cars are done; keep the room open and stage another round. */
  start(): void {
    const first = this.canStart()
    const rematch = this.canRematch()
    if ((!first && !rematch) || !this.course) return
    // Save the previous circuit before switching to the next cup track.
    if (rematch) {
      this.clearRound()
      this.round = (this.round + 1) & 0xffff
      this.poseSync.setRound(this.round)
      this.progressSync.setRound(this.round)
    }
    const course = this.settings.prepare(rematch, this.guests.size + 1)
    if (!course) return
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
      protocolVersion: nearbyProtocol(!!this.drift, this.course?.party), accepted: this.lobby.localAccepted, choice: this.lobby.localChoice,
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
    this.party.reset()
    this.controlDelivery.setPartyActive(false)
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

  update(vehicle: RaceVehicle, state?: RaceState, driftPoints?: number): void {
    if (this.phase !== 'racing') return
    this.raceClock.advanceClockAudit()
    if (state) this.diagnostic.captureTraceFrame(vehicle, state)
    const recipients = this.connection.endpoints()
    this.poseSync.update(vehicle, this.slot, this.hostId, recipients, this.racers)
    if (state) this.raceClock.recordSimulationElapsed(state.elapsed)
    if (state && !this.course?.party) {
      this.localProgress = driftPoints ?? raceProgress(vehicle, state.path.points.length, state.startPathIndex,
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
    if (this.role !== 'host' || this.phase !== 'racing' || this.course?.party) return
    const order = rankNearby([...this.racers].map(([slot, racer]) => ({
      slot, progress: racer.driftPoints ?? (slot === this.slot ? this.localProgress : this.progressSync.latest(slot)),
      finish: racer.time, left: !!racer.left,
    })), !!this.drift)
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

  partySlots() { return [...this.racers.keys()].filter(slot => !!this.activeRacer(slot)) }
  partyCar(slot: number) { return this.racers.get(slot)?.ghost.car }
  partyPose(slot: number) { return this.activeRacer(slot)?.ghost.latestMeasured(this.now(), PARTY_POSE_MAX_AGE_MS) }
  partyComplete() { if (this.party.finished) this.changed() }

  remotePoses(): NearbyVehiclePose[] {
    return this.poseSync.remotePoses(this.racers, this.slot)
  }

  finish(time: number | null, driftPoints?: number): void {
    if (this.phase !== 'racing') return
    this.recordFinish({ type: 'finish', slot: this.slot, time, round: this.round,
      ...(driftPoints !== undefined ? { driftPoints } : {}) }, this.connection.endpoints())
  }

  cupStandings(): { slot: number; points: number }[] {
    return this.cup.standings(this.racers.keys())
  }

  standings() { return nearbyStandings(this.racers, this.slot) }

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
    this.party.destroy()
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

  private acceptsProgress() { return this.phase === 'racing' && !this.course?.party }

  private receiveProgress(id: string, bytes: Uint8Array<ArrayBuffer>, fromHost: boolean, guestSlot: number | undefined): boolean {
    if (bytes[0] !== Packet.Progress) return false
    if (!this.acceptsProgress()) return true
    const packet = decodeProgress(bytes)
    if (!packet || packet.slot === this.slot || (!fromHost && guestSlot !== packet.slot)) return true
    if (!this.activeRacer(packet.slot) || (this.drift && !validDriftProgress(packet.progress, this.drift.seconds))) return true
    const accepted = this.progressSync.receive(packet)
    this.diagnostic.recordProgress(packet.slot, packet.sequence, accepted, this.now())
    if (accepted && !fromHost) {
      this.progressSync.relay(bytes, this.connection.endpoints(id))
      this.publishRanking()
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
        const { drift, ...settings } = this.prepared
        if (drift !== !!track.drift || (track.drift && settings.laps !== track.drift.laps) || !this.validateTrack(track))
          throw new Error('The nearby track is not ready to race.')
        this.course = { ...settings, track, car: this.localCar }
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
    if (this.party.receive(message, id, fromHost, guestSlot)) return
    const incomingRound = 'round' in message ? message.round ?? 0 : 0
    if (this.receivePrepare(message, fromHost, incomingRound)) return
    if (this.receiveReady(id, message, guestSlot, incomingRound)) return
    if (this.receiveRoster(message, fromHost, incomingRound)) return
    if (this.receiveLineup(message, fromHost, incomingRound)) return
    if (this.raceClock.receiveClockProbe(id, message, guestSlot, incomingRound)) return
    if (this.raceClock.receiveClockReply(message, fromHost, incomingRound)) return
    this.receiveRoundControl(id, message, fromHost, guestSlot, incomingRound)
  }

  private receiveRoundControl(id: string, message: Control, fromHost: boolean, guestSlot: number | undefined, incomingRound: number) {
    if (this.receiveRanking(message, fromHost, incomingRound)) return
    if (this.receiveArmed(id, message, guestSlot, incomingRound)) return
    if (this.phase === 'staging' && incomingRound === this.round) this.receiveCountdown(id, message, fromHost)
    if (message.type === 'reaction') this.reactions.receive(message, fromHost, guestSlot)
    else this.receiveResult(id, message, fromHost, guestSlot, incomingRound)
  }

  private expectsRound(round: number): boolean {
    return this.phase === 'waiting' && round === this.round ||
      this.phase === 'racing' && round === ((this.round + 1) & 0xffff)
  }

  private receivePrepare(message: Control, fromHost: boolean, incomingRound: number): boolean {
    if (!fromHost || message.type !== 'prepare' || !this.expectsRound(incomingRound)) return false
    const drift = message.protocolVersion === NEARBY_DRIFT_PROTOCOL_VERSION
    const version = supportedNearbyProtocol(message.protocolVersion) && !(drift && message.cupTotal)
    if (!version || !message.weather) {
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
    this.applyHostCar(message.hostCar)
    this.prepareCourse(message, drift, message.weather)
    return true
  }

  private prepareCourse(message: Extract<Control, { type: 'prepare' }>, drift: boolean, weather: WeatherId) {
    const settings = { laps: message.laps, lighting: message.lighting, weather,
      ...(message.hostCar ? { hostCar: message.hostCar } : {}) }
    if (message.party) {
      this.course = { ...partyCourse(message.party, this.localCar), ...settings }
      this.clearTimeout()
      this.setPhase('lobby')
      this.sendLobbyChoice()
      return
    }
    this.prepared = { drift, ...settings }
    this.receiver = new TrackReceiver()
    this.setPhase('preparing')
    this.armTimeout('The host did not start the race in time.')
  }

  private applyHostCar(hostCar: CarId | undefined): void {
    this.unlockedCar ??= this.localCar
    this.localCar = hostCar ?? this.unlockedCar
  }

  private receiveReady(id: string, message: Control, guestSlot: number | undefined, incomingRound: number): boolean {
    if (guestSlot === undefined || this.phase !== 'lobby' || message.type !== 'ready' || incomingRound !== this.round) return false
    if (message.protocolVersion !== nearbyProtocol(!!this.drift, this.course?.party) || message.accepted === undefined || message.choice === undefined) {
      this.fail(INCOMPATIBLE_RACE_VERSION, 'protocol')
      return true
    }
    if (!this.lobby.receiveChoice(id, { ...message, accepted: message.accepted, choice: message.choice })) return true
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
    if (!fromHost || this.phase !== 'racing' || message.type !== 'ranking' || incomingRound !== this.round || this.course?.party) return false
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
    if (this.phase !== 'racing' || incomingRound !== this.round) return
    if (message.type === 'finish' && message.slot !== this.slot && (fromHost || message.slot === guestSlot)) {
      this.recordFinish(message, fromHost ? [] : this.connection.endpoints(id))
    } else if (message.type === 'left' && fromHost && message.slot !== this.slot) {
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
    if (course.party) {
      if (this.racers.size > course.party.players) {
        this.fail('The party roster is too large for this arena.')
        return
      }
      this.party.begin(course.party, this.partySlots())
      this.controlDelivery.setPartyActive(true)
    }
    this.setPhase('staging')
    this.armTimeout('A player did not finish loading the race scene.')
    this.starts.publish({ ...course, weather: course.weather ?? DEFAULT_WEATHER, gridSlot,
      ...(this.cup.total ? { stockCup: true } : {}) })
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
    if (this.role === 'guest' && this.course?.party) this.watchPartyHost(Math.max(0, startsAt - this.now()))
    this.countdownStarts.publish(startsAt)
  }

  private watchPartyHost(delay = 0) {
    if (this.party.finished) this.clearTimeout()
    else this.armTimeout('The nearby host stopped sending party updates.', PARTY_HOST_TIMEOUT_MS + delay)
  }

  private activeRacer(slot: number): PoseRacer | undefined {
    const racer = this.racers.get(slot)
    return racer && racer.time === undefined && !racer.left ? racer : undefined
  }

  private recordFinish(message: Extract<Control, { type: 'finish' }>, recipients: string[]): void {
    const { slot, time, driftPoints } = message
    const racer = this.activeRacer(slot)
    if (!racer || this.course?.party || !validRoundResult(this.drift, time, driftPoints)) return
    if (recipients.length) this.sendControl(recipients, message)
    racer.time = time
    if (driftPoints !== undefined) racer.driftPoints = driftPoints
    this.publishStandings()
  }

  private publishStandings(): void {
    this.publishRanking()
    this.cup.score(this.standings())
    this.changed()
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
    if (this.phase !== 'racing' || this.raceClock.waitingForGo() || (this.course?.party && !this.party.finished)) {
      this.fail('The host left the nearby room.')
      return
    }
    if (this.course?.party) this.error = 'The host left the nearby room.'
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
    this.settings.reset()
    this.unlockedCar = undefined
    this.share.reset()
    this.round = 0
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
