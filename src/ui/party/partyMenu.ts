import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { PartyRound } from '@/application/party/partyRound'
import type { PartyMode } from '@/domain/party/rules'
import { nearbyRacerLabel } from '../components/nearbyStandings'
import { button, createUiSurface, element, statusText } from '../dom'
import { createModalFrame } from '../modals/modalFrame'
import { partyTitles } from './partyCopy'

export function partyEntry(host: (mode: PartyMode) => void, scan: () => void) {
  const group = createUiSurface('section', 'party-entry', 'dense')
  group.setAttribute('aria-label', 'Party games')
  const heading = element('h3', 'setup-label', 'Host a party · Unranked')
  const actions = element('div', 'nearby-entry-host-actions')
  for (const mode of ['hide', 'potato'] as const) {
    const control = button(partyTitles[mode], `host-party-${mode}`, () => host(mode))
    control.setAttribute('aria-label', `Host ${partyTitles[mode]}`)
    actions.append(control)
  }
  group.append(heading, actions, button('Join party', 'join-party', scan))
  return group
}

function markerLabel(index: number) { return 'ABCDEFGH'.charAt(index) }

function leaderboard(nearby: NearbyRace, round: PartyRound) {
  const { scores, slots, reveal } = round.state
  const score = (slot: number) => scores[slot] ?? 0
  const roster = nearby.standings()
  const board = createUiSurface('ol', 'party-board', 'dense')
  const ordered = [...slots].sort((a, b) => score(b) - score(a))
  for (const slot of ordered) {
    const driver = roster.find(entry => entry.slot === slot) ?? { slot, local: slot === round.local }
    const row = element('li', driver.local ? 'player' : '')
    const rank = 1 + ordered.findIndex(id => score(id) === score(slot))
    const survivor = reveal?.findIndex(item => item.slot === slot) ?? -1
    const name = survivor < 0 ? nearbyRacerLabel(driver) : `${markerLabel(survivor)} · ${nearbyRacerLabel(driver)}`
    row.append(element('strong', undefined, String(rank)), element('span', undefined, name),
      element('strong', undefined, `${score(slot)} pts`))
    board.append(row)
  }
  return board
}

function survivorMap(round: PartyRound) {
  const { bounds, islands } = round.layout
  const width = bounds.right - bounds.left
  const height = bounds.bottom - bounds.top
  const percent = 100
  const map = element('div', 'party-reveal')
  map.style.aspectRatio = String(width / height)
  function marker(name: string, x: number, y: number) {
    const pin = element('span', name ? 'party-pin' : 'party-island', name)
    pin.style.left = `${percent * (x - bounds.left) / width}%`
    pin.style.top = `${percent * (y - bounds.top) / height}%`
    map.append(pin)
    return pin
  }
  for (const lot of islands) {
    const block = marker('', lot.left, lot.top)
    block.style.width = `${percent * (lot.right - lot.left) / width}%`
    block.style.height = `${percent * (lot.bottom - lot.top) / height}%`
  }
  round.state.reveal?.forEach(({ x, y }, index) => { marker(markerLabel(index), x, y) })
  return map
}

function heading(round: PartyRound) {
  const { slots, scores, seekers, mode } = round.state
  const minimum = 2
  if (slots.length < minimum) return 'Round ended'
  if (mode === 'hide') return seekers.length === slots.length ? 'Seekers win' : 'Hiders win'
  if (round.spectating || round.place !== 1) return 'Round complete'
  return slots.filter(id => scores[id] === round.points).length > 1 ? 'Shared victory' : 'Victory!'
}

export function partyResults(nearby: NearbyRace, round: PartyRound, actions: { leave(): void; rematch(): void }) {
  const frame = createModalFrame(heading(round), partyTitles[round.state.mode], undefined, 'nearby-race-modal nearby-static-modal')
  frame.overlay.dataset.modal = 'results'
  const next = button('Play again', 'nearby-race-again', actions.rematch, 'button button-primary')
  const message = statusText('modal-subtitle')
  if (round.state.reveal?.length) {
    frame.overlay.classList.add('party-summary')
    const locations = element('div', 'party-locations')
    locations.append(element('h3', 'setup-label', 'Where they hid'), survivorMap(round))
    frame.body.append(locations)
  }
  frame.body.append(leaderboard(nearby, round), message)
  frame.footer.append(next, button('Leave room', 'nearby-leave-room', actions.leave))
  function update() {
    const status = nearby.snapshot()
    next.hidden = status.role !== 'host'
    next.disabled = !status.canRematch
    message.textContent = status.error ?? (status.role === 'guest' ? 'Waiting for the host…' : 'Each round uses a new arena.')
  }
  update()
  return { element: frame.overlay, cleanup: nearby.subscribe(update) }
}
