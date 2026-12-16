import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { button, createUiSurface, element } from '@/ui/dom'
import { adminStatus } from '../adminComponents'
import type { ConfirmedRace, RaceList } from './raceEvidence'
import type { CarId } from '@/domain/carId'

export function carLabel(car: CarId | undefined): string {
  return car ? `${car.charAt(0).toUpperCase()}${car.slice(1)} car` : 'Car not recorded'
}

export function modeLabel(mode: string | undefined): string {
  if (mode === 'ghost') return 'Ghost race'
  if (mode === 'normal') return 'AI race'
  if (mode === 'time-trial') return 'Time trial'
  return 'Mode not recorded'
}

export function vehicleArt(car: CarId): HTMLElement {
  const art = createUiSurface('div', 'admin-race-art', 'artwork')
  const image = element('img')
  image.src = vehicleBitmapUrl(car)
  image.alt = ''
  image.loading = 'lazy'
  art.append(image)
  return art
}

export function receiptHeader(race: ConfirmedRace): HTMLElement {
  const root = createUiSurface('section', 'admin-race-hero', 'dense')
  const identity = element('div', 'admin-race-identity')
  identity.append(adminStatus('Confirmed receipt', 'healthy'), element('h2', '', carLabel(race.car)),
    element('p', 'admin-muted', `${modeLabel(race.mode)} · ${race.difficulty ?? 'Difficulty not recorded'}`))
  root.append(identity)
  if (race.car) root.append(vehicleArt(race.car))
  return root
}

export function receiptRow(item: RaceList['receipts'][number], date: string, inspect: (id: string) => void): HTMLElement {
  const row = createUiSurface('article', 'admin-case admin-race-row', 'dense')
  const identity = element('div', 'admin-race-identity')
  identity.append(element('strong', '', item.car ? carLabel(item.car) : 'Legacy receipt'),
    element('p', 'admin-muted', `${modeLabel(item.mode)} · ${item.difficulty ?? 'Difficulty not recorded'}`),
    element('time', 'admin-muted', date))
  const result = element('div', 'admin-race-row-result')
  result.append(element('strong', '', `+${item.xp} XP`), element('span', 'admin-muted', `${item.newStars} new stars`))
  if (item.car) row.append(vehicleArt(item.car))
  row.append(identity, result)
  const open = button('Inspect receipt', 'admin-race-inspect', () => inspect(item.raceId), 'tf-menu-action')
  open.setAttribute('aria-label', `Inspect receipt · ${carLabel(item.car)} · ${date}`)
  row.append(open)
  return row
}
