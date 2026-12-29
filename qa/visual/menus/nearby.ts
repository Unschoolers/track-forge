import { NearbyRace, type NearbyTransport } from '@/application/multiplayer/nearbyRace'
import { DEFAULT_PLAYER_IDENTITY } from '@/application/multiplayer/playerIdentity'
import type { CarId } from '@/domain/model'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { selectNearbyConnection } from '@/infrastructure/multiplayer/selectNearbyConnection'
import { createRaceFlyover } from '@/ui/components/raceFlyover'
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
const localTime = racers[0]?.time ?? null
const geometry = new TrackGeometryService()

/** Supply only the presentation state. No room is opened and no game is started. */
class FixtureNearbyRace extends NearbyRace {
  constructor(private readonly view: 'lobby' | 'racing') {
    super(adapter, () => false, () => 0)
  }

  override snapshot(): ReturnType<NearbyRace['snapshot']> {
    const lobby = this.view === 'lobby'
    return {
      ...super.snapshot(), phase: this.view, role: 'host', room: 'Room 0421', track: track.name,
      lighting: 'night', laps: 2, players: racers.length, canRematch: !lobby,
      lobbyTrack: lobby ? track : undefined,
      lobbyPlayers: lobby ? racers.map(({ name, car }, slot) => ({ name, car, slot, accepted: slot > 0, choice: 0 })) : [],
    }
  }

  override standings(): ReturnType<NearbyRace['standings']> {
    return racers.map((racer, slot) => ({ ...racer, slot, local: slot === 0, identity: DEFAULT_PLAYER_IDENTITY, left: false }))
      .sort((a, b) => a.time - b.time)
  }
}

function nearby(): HTMLElement {
  const { transport, modes } = selectNearbyConnection(adapter, adapter)
  const race = new NearbyRace(transport ?? adapter, () => false, () => 0)
  return onDispose(createNearbyRaceModal(race, actions, modes), () => race.destroy())
}

function lobby(): HTMLElement {
  const race = new FixtureNearbyRace('lobby')
  const view = createRaceFlyover(track, geometry.get(track), 'blue', {
    lighting: 'night', ghost: false, playback: { elapsedSeconds: 0, speed: 0 },
  })
  return onDispose(createNearbyRaceModal(race, actions, undefined, view.element), () => {
    view.destroy()
    race.destroy()
  })
}

function results(showStandings = false): HTMLElement {
  const race = new FixtureNearbyRace('racing')
  const modal = createNearbyRaceResults(race, {
    mode: 'nearby', trackId: track.id, trackName: track.name, outcome: 'finished',
    playerPlace: 2, playerTime: localTime, newRecord: false, standings: [], highScores: [],
  }, { leave: noop, race: noop, selectTrack: noop, downloadDiagnostics: actions.downloadDiagnostics })
  if (showStandings) activate(modal.element, 'nearby-open-standings')
  return onDispose(modal.element, () => { modal.cleanup(); race.destroy() })
}

export const nearbyMenus = {
  nearby,
  'nearby-lobby': lobby,
  'nearby-results': () => results(),
  'nearby-standings': () => results(true),
  'nearby-pause': () => createNearbyRaceMenu(noop, noop),
  'nearby-leave': () => createNearbyLeaveConfirmation('host', { stay: noop, leave: noop }),
} satisfies Record<string, () => HTMLElement>
