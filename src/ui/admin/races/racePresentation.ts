import { adminIcon } from '../adminIcons'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { button, createUiSurface, element } from '@/ui/dom'
import { adminStatus } from '../adminComponents'
import type { ConfirmedRace, RaceList } from './raceEvidence'
import type { CarId } from '@/domain/carId'

export function carLabel(car: CarId | undefined): string {
  return car ? vehicleBodyLabel(car) : 'Car not recorded'
}

export function modeLabel(mode: string | undefined): string {
  if (mode === 'ghost') return 'Ghost race'
  if (mode === 'normal') return 'AI race'
  if (mode === 'time-trial') return 'Time trial'
  return 'Mode not recorded'
}

export function vehicleArt(car: CarId | undefined) {
  const art = element('span', 'admin-race-art')
  if (!car) return art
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
  const row = button('', 'admin-race-inspect', () => inspect(item.raceId), 'tf-menu-action admin-race-row')
  const identity = element('span', 'admin-race-identity')
  const time = element('time', 'admin-muted', date)
  if (item.at !== undefined && date !== 'Not recorded') {
    time.dateTime = date
    time.title = date
    time.textContent = new Date(item.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  }
  identity.append(element('strong', '', item.car ? carLabel(item.car) : 'Legacy receipt'),
    element('span', 'admin-muted', `${modeLabel(item.mode)} · ${item.difficulty ?? 'Difficulty not recorded'}`),
    time)
  const result = element('span', 'admin-race-row-result')
  result.append(element('strong', '', `+${item.xp} XP`), element('span', 'admin-muted', `${item.newStars} new ${item.newStars === 1 ? 'star' : 'stars'}`))
  row.append(vehicleArt(item.car), identity, result, adminIcon('next'))
  const label = [carLabel(item.car), modeLabel(item.mode), time.textContent, result.firstElementChild?.textContent].join(' · ')
  row.setAttribute('aria-label', `Inspect receipt · ${label}`)
  return row
}
