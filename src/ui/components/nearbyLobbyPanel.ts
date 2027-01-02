import { DEFAULT_FUSE_RANGE, DEFAULT_HIDE_SECONDS, DEFAULT_ROUND_SECONDS, huntDuration, type PartySetup } from '@/domain/party/timers'
import { hideGuide } from '../party/hideGuide'
import { fuseCaption, partyBrief } from '../party/partyCopy'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { weatherDefinition } from '@/domain/race/weather'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { CAR_SPECS } from '@/domain/config'
import { nearbyGarageAvailable, nearbyGarageDiscipline } from '@/application/multiplayer/nearbyGaragePolicy'
import { createPreparationCarPicker, mountRacePreparation, type PreparationCars } from '@/ui/components/racePreparationLayout'
import { button, createUiSurface, element, statusText } from '@/ui/dom'
import { describeDrift } from '@/ui/modals/driftSolo'
import type { ModalFrame } from '@/ui/modals/modalFrame'

type LobbySnapshot = ReturnType<NearbyRace['snapshot']>

function lobbyRoster(snapshot: LobbySnapshot, localSlot: ReturnType<NearbyRace['localSlot']>) {
  return snapshot.lobbyPlayers.map(player => {
    const local = player.slot === localSlot
    const car = local ? snapshot.localCar : player.car
    const status = local && snapshot.unlockPending ? 'updating'
      : local && snapshot.readyPending ? 'confirming'
      : player.accepted ? 'ready' : car ? 'choosing' : 'loading'
    return { player, local, car, status } as const
  })
}

function lobbyPlayerName(player: LobbySnapshot['lobbyPlayers'][number], local: boolean): string {
  if (player.name) return player.name + (local ? ' (You)' : '')
  return local ? 'You' : `Player ${player.slot + 1}`
}

function lobbyFeedback(snapshot: LobbySnapshot): string {
  if (snapshot.unlockPending) return 'Waiting for the host to unlock your car.'
  if (snapshot.readyPending) return 'Confirming your readiness with the host…'
  if (snapshot.hostCar) return snapshot.localReady ? 'You’re ready. Waiting for the other players.' : 'Everyone races the host’s car and paint. Confirm when ready.'
  if (snapshot.localReady) return 'You’re ready. Waiting for the other players. Cancel Ready to change your car.'
  if (snapshot.party) return partyBrief[snapshot.party.mode]
  if (snapshot.drift) return 'Highest score wins. Beat the clock.'
  return 'Choose your car. The race starts when everyone is ready.'
}

function partyMetadata(party: PartySetup): string[] {
  const timers = party.mode === 'hide'
    ? [`${party.hideSeconds ?? DEFAULT_HIDE_SECONDS}s to hide`, `${huntDuration(party)}s to seek`]
    : [`${party.roundSeconds ?? DEFAULT_ROUND_SECONDS}s round`, `${fuseCaption(party.fuseRange ?? DEFAULT_FUSE_RANGE)} fuse`]
  return ['Unranked', 'Stock cars', ...timers]
}

function lobbyMetadata(snapshot: LobbySnapshot): string[] {
  if (snapshot.party) return partyMetadata(snapshot.party)
  const laps = snapshot.laps ?? 1
  const routeKind = snapshot.lobbyTrack?.routeKind ?? 'circuit'
  const metadata = [
    snapshot.drift ? describeDrift({ routeKind, ...snapshot.drift })
      : routeKind === 'point-to-point' ? 'Single run' : laps + (laps === 1 ? ' lap' : ' laps'),
    snapshot.lighting === 'night' ? 'Night race' : 'Day race',
    weatherDefinition(snapshot.weather).label,
    ...(snapshot.hostCar ? ['Host car'] : []),
    ...(snapshot.cup ? [`Cup ${snapshot.cup.index + 1}/${snapshot.cup.total} · Stock`] : []),
  ]
  return metadata
}

function lobbyPlayerRow(
  entry: ReturnType<typeof lobbyRoster>[number],
): HTMLLIElement {
  const { player, local, car, status } = entry
  const row = element('li', `nearby-lobby-player${local ? ' player' : ''}`)
  row.dataset.slot = String(player.slot)
  row.dataset.status = status
  const swatch = element('span', 'nearby-lobby-car-color')
  swatch.setAttribute('aria-hidden', 'true')
  if (car) swatch.style.setProperty('--lobby-car-color', CAR_SPECS[car].color)
  const copy = element('div', 'nearby-lobby-player-copy')
  const name = lobbyPlayerName(player, local)
  const label = element('strong', 'nearby-lobby-player-name', name)
  label.title = name
  const meta = [player.slot === 0 ? 'Host' : null, car ? vehicleBodyLabel(car) : 'No car yet']
    .filter(Boolean).join(' · ')
  copy.append(label, element('span', 'nearby-lobby-player-meta', meta))
  const state = element('span', 'nearby-lobby-player-status')
  const mark = element('span', 'nearby-lobby-status-icon', status === 'ready' ? '✓' : '·')
  mark.setAttribute('aria-hidden', 'true')
  const captions = { ready: 'READY', choosing: 'CHOOSING', loading: 'LOADING', confirming: 'CONFIRMING', updating: 'UPDATING' }
  state.append(mark, element('span', undefined, captions[status]))
  row.append(swatch, copy, state)
  return row
}

export type NearbyGarage = (restoreTab?: 'paint') => void

export function populateNearbyLobby(frame: ModalFrame, nearby: NearbyRace, snapshot: LobbySnapshot, {
  preview, garage, cars,
}: { preview: HTMLElement | undefined; garage: NearbyGarage | undefined; cars: PreparationCars }): void {
  const localSlot = nearby.localSlot()
  const metadata = lobbyMetadata(snapshot)
  const rosterPanel = createUiSurface('section', 'setup-section nearby-lobby-roster')
  const heading = element('div', 'nearby-lobby-roster-header')
  const players = lobbyRoster(snapshot, localSlot)
  const accepted = players.filter(player => player.status === 'ready').length
  const count = element('span', 'nearby-lobby-count', `${accepted}/${players.length} READY`)
  count.setAttribute('role', 'status')
  count.dataset.pending = String(snapshot.readyPending || snapshot.unlockPending)
  heading.append(element('h3', 'setup-label', 'PLAYERS'), count)
  const roster = element('ol', 'nearby-lobby-players')
  for (const player of players) roster.append(lobbyPlayerRow(player))
  rosterPanel.append(heading, roster)
  const locked = !nearbyGarageAvailable(snapshot)
  const picker = createPreparationCarPicker(snapshot.localCar, cars, {
    discipline: snapshot.party ? 'stock' : nearbyGarageDiscipline(snapshot),
    select: car => nearby.selectLobbyCar(car),
    carLocked: Boolean(snapshot.hostCar) || locked,
    garage: !snapshot.party && garage ? {
      tune: { action: 'nearby-garage', activate: () => garage() },
      appearance: { action: 'nearby-appearance', activate: () => garage('paint') },
      disabled: locked,
    } : undefined,
  })
  const details = element('p', 'modal-subtitle race-preparation-meta', metadata.join(' · '))
  const sections = [rosterPanel]
  if (snapshot.party?.mode === 'hide') sections.push(hideGuide('lobby'))
  mountRacePreparation(frame.body, picker.vehicles, sections, preview, details)

  appendLobbyActions(frame, nearby, snapshot)
}

function appendLobbyActions(frame: ModalFrame, nearby: NearbyRace, snapshot: LobbySnapshot) {
  const message = lobbyFeedback(snapshot)
  const feedback = statusText('nearby-lobby-feedback', message)
  feedback.dataset.ready = String(snapshot.localReady && !snapshot.readyPending && !snapshot.unlockPending)
  frame.footer.append(feedback)
  const ready = button(snapshot.unlockPending ? 'UPDATING…' : snapshot.localReady ? 'CANCEL READY' : 'I’M READY',
    'nearby-ready', () => nearby.setLobbyReady(!snapshot.localReady),
    snapshot.localReady || snapshot.unlockPending ? 'button nearby-ready-cancel' : 'button button-primary nearby-ready-action')
  ready.disabled = snapshot.unlockPending
  frame.footer.append(ready)
}
