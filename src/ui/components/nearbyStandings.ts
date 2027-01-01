import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { createTopperMarker } from '@/ui/components/playerTopperPicker'
import { createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'

export function nearbyRacerLabel(racer: { readonly slot: number; readonly name?: string | undefined; readonly local: boolean }): string {
  return racer.name ? `${racer.name}${racer.local ? ' (You)' : ''}` : racer.local ? 'You' : `Player ${racer.slot + 1}`
}

type NearbyStanding = ReturnType<NearbyRace['standings']>[number]

interface PlayerTile {
  readonly row: HTMLLIElement
  readonly name: HTMLElement
  readonly car: HTMLElement
  readonly status: HTMLElement
  readonly topper: HTMLElement
}

function createPlayerTile(racer: NearbyStanding, stage: HTMLElement): PlayerTile {
  const row = element('li', 'nearby-player-tile')
  row.dataset.slot = String(racer.slot)
  const topper = createTopperMarker(racer.identity)
  topper.title = `${racer.identity.color} ${racer.identity.icon} topper`
  topper.classList.add('nearby-reaction-idle')
  stage.prepend(topper)
  const name = element('strong', 'nearby-scoreboard-name')
  const car = element('small', 'nearby-player-car')
  const status = element('span', 'nearby-player-time')
  row.append(name, stage, car, status)
  return { row, name, car, status, topper }
}

function resultText({ time, left, driftPoints }: NearbyStanding): string {
  if (driftPoints !== undefined) return `${driftPoints} pts`
  if (typeof time === 'number') return formatRaceTime(time)
  if (left) return 'LEFT'
  return time === null ? 'UNFINISHED' : 'RACING…'
}

function updateText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text
}

function updatePlayerTile(tile: PlayerTile, racer: NearbyStanding, index: number): void {
  const label = nearbyRacerLabel(racer)
  tile.row.classList.toggle('player', racer.local)
  updateText(tile.name, typeof racer.time === 'number' ? `${index + 1}. ${label}` : label)
  if (tile.name.title !== label) tile.name.title = label
  const tieBreak = racer.driftPoints !== undefined && typeof racer.time === 'number' ? ` · ${formatRaceTime(racer.time)}` : ''
  updateText(tile.car, vehicleBodyLabel(racer.car) + tieBreak)
  updateText(tile.status, resultText(racer))
}

/** Preserve the player tile and reaction stage when ranks change. */
export function createNearbyStandings(stageFor: (slot: number) => HTMLElement) {
  const list = createUiSurface('ol', 'nearby-player-tiles', 'dense')
  list.setAttribute('aria-label', 'Race standings')
  const tiles = new Map<number, PlayerTile>()

  function update(standings: readonly NearbyStanding[]): void {
    const remaining = new Set(tiles.keys())
    list.dataset.count = String(standings.length)
    for (const [index, racer] of standings.entries()) {
      let tile = tiles.get(racer.slot)
      if (!tile) {
        tile = createPlayerTile(racer, stageFor(racer.slot))
        tiles.set(racer.slot, tile)
      }
      remaining.delete(racer.slot)
      updatePlayerTile(tile, racer, index)
      if (list.children[index] !== tile.row) list.insertBefore(tile.row, list.children[index] ?? null)
    }
    for (const slot of remaining) {
      const tile = tiles.get(slot)
      // The reaction view owns its stage, which may be reused if a slot returns.
      tile?.topper.remove()
      tile?.row.remove()
      tiles.delete(slot)
    }
  }

  return { element: list, update }
}
