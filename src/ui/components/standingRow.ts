import type { CarId } from '@/domain/model'
import type { ProfileAvatar } from '@/domain/progression/profileAvatars'
import { playerTuningLabel } from '@/domain/race/playerTuning'
import type { PlayerTuning } from '@/domain/race/playerTuningContract'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { element } from '@/ui/dom'
import { createRacerPortrait } from './racerPortrait'

interface Racer {
  readonly name: string
  readonly car: CarId
  readonly mine: boolean
  readonly avatar?: ProfileAvatar
  readonly playerTuning?: PlayerTuning
}

export const PODIUM = { first: 1, second: 2, third: 3 } as const

export function podiumTone(rank: number | undefined): string {
  switch (rank) {
    case PODIUM.first: return 'gold'
    case PODIUM.second: return 'silver'
    case PODIUM.third: return 'bronze'
    default: return 'field'
  }
}

function racerCar(entry: Racer, label: string): HTMLElement {
  const car = element('small', 'cup-racer-car')
  const image = element('img', 'cup-racer-car-art')
  image.src = vehicleBitmapUrl(entry.car, false)
  image.alt = ''
  image.loading = 'lazy'
  image.decoding = 'async'
  image.addEventListener('error', () => { image.hidden = true }, { once: true })
  car.append(image, label)
  return car
}

export function createStandingRow(entry: Racer, rank: number | undefined, values: { score: string; detail?: string; car?: string }) {
  const row = element('li', `cup-track-row${entry.mine ? ' cup-rank-own' : ''}`)
  row.dataset.podium = podiumTone(rank)
  const identity = element('span', 'cup-track-name')
  const name = rank === undefined ? entry.name : `${rank.toLocaleString('en-US')}. ${entry.name}${entry.mine ? ' (You)' : ''}`
  identity.title = name
  identity.append(element('span', 'cup-racer-name', name), racerCar(entry, values.car ?? ` · ${entry.car}`))
  if (entry.playerTuning) identity.append(element('small', 'cup-format-note cup-racer-tuning', playerTuningLabel(entry.playerTuning)))
  const metrics = element('span', 'cup-lineup-count')
  metrics.append(element('span', 'cup-racer-score', values.score))
  if (values.detail) metrics.append(element('span', 'cup-racer-time', values.detail))
  row.append(createRacerPortrait(entry.name, entry.avatar), identity, metrics)
  return row
}
