import { NearbyRace, type NearbyTransport } from '@/application/multiplayer/nearbyRace'
import { DEFAULT_PLAYER_IDENTITY } from '@/application/multiplayer/playerIdentity'
import { createPartyArena } from '@/domain/party/arena'
import { defaultPartyTimers, type PartyMode, type PartySetup } from '@/domain/party/timers'
import type { CarId, Track } from '@/domain/model'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { selectNearbyConnection } from '@/infrastructure/multiplayer/selectNearbyConnection'
import { circuit, sprint } from '@/domain/race/driftLayouts'
import { DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { DriftTrial } from '@/domain/race/driftTrial'
import { createRace } from '@/domain/race/raceFactory'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { createDriftHeader } from '@/ui/screens/driftHud'
import { element } from '@/ui/dom'
import { trackFromDriftLayout } from '@/domain/track/driftTrack'
import { RaceFlyoverLifecycle } from '@/ui/components/raceFlyover'
import { createNearbyLeaveConfirmation, createNearbyRaceMenu, createNearbyRaceModal, createNearbyRaceResults } from '@/ui/modals/nearbyRaceModal'
import { activate, noop, onDispose, track } from './fixtures'

const resolved = async () => noop()
const adapter: NearbyTransport = {
  subscribe: () => noop, host: resolved, scan: resolved, connect: resolved,
  respond: resolved, lock: resolved, send: resolved, stop: resolved,
}
const actions = {
  close: noop, chooseTrack: noop, configureCup: noop, scan: noop, saveTrack: noop,
  declineTrack: noop, connectByIp: noop, downloadDiagnostics: async () => false, garage: noop,
}
const racers: readonly { name: string; car: CarId; time: number }[] = [
  { name: 'Racing Finch', car: 'blue', time: 74.683 },
  { name: 'Mara Velo', car: 'red', time: 73.420 },
  { name: 'Northstar', car: 'green', time: 75.802 },
]
const geometry = new TrackGeometryService()
const driftTrack = trackFromDriftLayout(circuit, 'Parking loop')

/** Supply only the presentation state. No room is opened and no game is started. */
class FixtureNearbyRace extends NearbyRace {
  constructor(private readonly view: 'hosting' | 'lobby' | 'racing', readonly previewCourse: Track = track,
    private readonly stockCup = false, private readonly partySetup?: PartySetup) {
    super(adapter, () => false, () => 0)
  }

  override snapshot(): ReturnType<NearbyRace['snapshot']> {
    const lobby = this.view === 'lobby'
    const players = this.partySetup && !lobby ? 1 : racers.length
    return {
      ...super.snapshot(), ...(this.partySetup ? { party: this.partySetup } : {}),
      phase: this.view, role: 'host', room: 'Room 0421', track: this.previewCourse.name, drift: this.previewCourse.drift,
      routeKind: this.previewCourse.routeKind, lighting: 'night', laps: this.previewCourse.drift?.laps ?? 2,
      players, canStart: this.view === 'hosting' && players > 1, canRematch: this.view === 'racing',
      cup: this.stockCup ? { index: 1, total: 3, finished: false, standings: [], nextTrack: null } : null,
      lobbyTrack: lobby ? this.previewCourse : undefined,
      lobbyPlayers: lobby ? racers.map(({ name, car }, slot) => ({ name, car, slot, accepted: slot > 0, choice: 0 })) : [],
    }
  }

  override standings(): ReturnType<NearbyRace['standings']> {
    return racers.map((racer, slot) => ({ ...racer, slot, local: slot === 0, identity: DEFAULT_PLAYER_IDENTITY, left: false,
      ...(this.previewCourse.drift ? { time: racer.time / 2, driftPoints: [1180, 1340, 980][slot] ?? 0 } : {}) }))
      .sort((a, b) => a.time - b.time)
  }
}

function nearby(): HTMLElement {
  const { transport, modes } = selectNearbyConnection(adapter, adapter)
  const race = new NearbyRace(transport ?? adapter, () => false, () => 0)
  return onDispose(createNearbyRaceModal(race, actions, modes), () => race.destroy())
}

function lobby(course: Track = track, stockCup = false, party?: PartySetup): HTMLElement {
  const race = new FixtureNearbyRace('lobby', course, stockCup, party)
  const preferences = {
    playerBuilds: { ...DEFAULT_PLAYER_BUILDS, blue: { speed: 8, acceleration: 6, handling: 4, braking: 5, offroad: 2 } },
    driftBuilds: { ...DEFAULT_DRIFT_BUILDS, blue: { steering: 8, rearGrip: 3, power: 7, braking: 2 } },
  }
  const preview = new RaceFlyoverLifecycle()
  const view = preview.get(course, geometry.get(course), 'blue', { lighting: 'night', ghost: false })
  return onDispose(createNearbyRaceModal(race, actions, undefined, view, { preferences }), () => {
    preview.destroy()
    race.destroy()
  })
}

function results(showStandings = false, course: Track = track): HTMLElement {
  const race = new FixtureNearbyRace('racing', course)
  const modal = createNearbyRaceResults(race, {
    mode: 'nearby', trackId: course.id, trackName: course.name, outcome: 'finished',
    playerPlace: 2, playerTime: race.standings().find(row => row.local)?.time ?? null, newRecord: false, standings: [], highScores: [],
  }, { leave: noop, race: noop, selectTrack: noop, downloadDiagnostics: actions.downloadDiagnostics })
  if (showStandings) activate(modal.element, 'nearby-open-standings')
  return onDispose(modal.element, () => { modal.cleanup(); race.destroy() })
}

function partyRoom(mode: PartyMode, view: 'host' | 'scores' | 'lobby') {
  const setup = { mode, seed: 0, players: racers.length, ...defaultPartyTimers(mode) }
  const course = createPartyArena(setup.seed, setup.players).track
  if (view === 'lobby') return lobby(course, false, setup)
  const race = new FixtureNearbyRace('hosting', course, false, setup)
  const modal = createNearbyRaceModal(race, actions)
  if (view === 'scores') modal.querySelector('.hide-guide details')?.setAttribute('open', '')
  return onDispose(modal, () => race.destroy())
}

function driftHosting() {
  const race = new FixtureNearbyRace('hosting', trackFromDriftLayout(sprint, 'S-bend'))
  return onDispose(createNearbyRaceModal(race, actions), () => race.destroy())
}

function driftHud() {
  const driftTrial = new DriftTrial(circuit.seconds)
  const setup = { car: 'blue', difficulty: 'normal', mode: 'nearby', laps: circuit.laps, driftTrial } as const
  const state = driftTrial.initialize(createRace({ path: geometry.get(driftTrack).path, playerCar: setup.car,
    difficulty: setup.difficulty, laps: setup.laps }))
  const snapshot: RaceSessionSnapshot = {
    track: driftTrack, state, standings: [], result: null, setup,
    telemetry: { phase: 'running', elapsed: 18, countdown: 0, positionKnown: true, position: 2,
      vehicleCount: 8, lap: 1, totalLaps: circuit.laps, routeKind: 'circuit', routeProgress: 0 },
  }
  const header = createDriftHeader({ snapshot: () => snapshot }, noop)
  header.renderRaceTiming(snapshot)
  header.minimap.update(snapshot, [])
  const screen = element('section', 'screen race-screen')
  screen.append(header.element)
  return screen
}

export const nearbyMenus = {
  nearby,
  'nearby-lobby': () => lobby(),
  'nearby-potato-host': () => partyRoom('potato', 'host'),
  'nearby-potato-lobby': () => partyRoom('potato', 'lobby'),
  'nearby-hide-host': () => partyRoom('hide', 'host'),
  'nearby-hide-scores': () => partyRoom('hide', 'scores'),
  'nearby-hide-lobby': () => partyRoom('hide', 'lobby'),
  'nearby-cup-lobby': () => lobby(track, true),
  'nearby-drift-host': driftHosting,
  'nearby-drift-hud': driftHud,
  'nearby-drift-lobby': () => lobby(driftTrack),
  'nearby-drift-results': () => results(false, driftTrack),
  'nearby-drift-standings': () => results(true, driftTrack),
  'nearby-results': () => results(),
  'nearby-standings': () => results(true),
  'nearby-pause': () => createNearbyRaceMenu(noop, noop),
  'nearby-leave': () => createNearbyLeaveConfirmation('host', { stay: noop, leave: noop }),
} satisfies Record<string, () => HTMLElement>
