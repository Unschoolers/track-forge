import { needsStudioArt } from './vehicleSkinPreview'
import { loadStudioSkin } from '@/presentation/loadStudioSkin'
import { CAR_IDS, type CarId } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import { PAINT_COLORS, type PaintChoice } from '@/domain/progression/carPaint'
import { SLEIGH_SKIN_ID, equippedVehicleSkin, vehicleSkinDefinition, type VehicleSkinOwnership, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { getVehicleBodyBitmap, vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import type { GhostSetup } from '@/application/race/ghostReplay'
import { appendGhostIndicator } from '@/ui/components/ghostIndicator'
import { button, element } from '@/ui/dom'

function carSilhouette(car: CarId, skin: VehicleSkinId | undefined): HTMLImageElement {
  const image = document.createElement('img')
  image.src = vehicleSkinUrl(car, skin)
  image.alt = ''
  image.setAttribute('aria-hidden', 'true')
  image.classList.add('car-silhouette')
  image.draggable = false
  return image
}

function carArtwork(car: CarId, skin: VehicleSkinId | undefined, paint: PaintChoice | undefined): HTMLImageElement {
  const image = carSilhouette(car, skin)
  if (paint && paint !== 'factory') {
    const bitmap = getVehicleBodyBitmap(car, skin)
    if (bitmap) image.src = createPaintedVehicleBitmap(bitmap, car, paint, { skin }).toDataURL('image/png')
    image.dataset.paint = paint
  }
  return image
}

/** Render the same equipped body and finish in every car selection surface. */
export function createCarArtwork(
  car: CarId, skin: VehicleSkinId | undefined, paint: PaintChoice | undefined, onReady?: () => void,
): HTMLImageElement {
  const image = carArtwork(car, skin, paint)
  if (needsStudioArt(car, skin)) {
    void loadStudioSkin(skin).then(() => {
      image.src = carArtwork(car, skin, paint).src
      onReady?.()
    }, () => { image.title = 'Skin preview unavailable' })
  }
  return image
}

/** Share the informational gold star between Career and race preparation. */
export function appendCarMasteryIndicator(choice: HTMLElement): void {
  const marker = element('span', 'setup-mastery-indicator', '★')
  marker.setAttribute('aria-hidden', 'true')
  choice.append(marker)
  const description = [choice.getAttribute('aria-description'), 'Won a race with this car on this course'].filter(Boolean).join('. ')
  choice.setAttribute('aria-description', description)
  choice.title = description
}

function paintLabel(choice: HTMLButtonElement, car: CarId, label: string | undefined, skin: VehicleSkinId | undefined): void {
  if (label || skin) choice.setAttribute('aria-label', [CAR_SPECS[car].name, skin && vehicleSkinDefinition(skin).label, label].filter(Boolean).join(', '))
}

export function createCarPicker(
  selected: CarId,
  select: (car: CarId) => void,
  options: { masteredCars?: readonly CarId[] | undefined; disabled?: boolean; ghostSetups?: readonly GhostSetup[] | undefined; vintage?: boolean | undefined; ownership?: VehicleSkinOwnership | undefined; paints?: Partial<Record<CarId, PaintChoice>> | undefined } = {},
): HTMLElement {
  const section = element('section', 'setup-section')
  section.append(element('h3', 'setup-label', 'CHOOSE YOUR CAR'))
  const row = element('div', 'car-picker')
  for (const car of CAR_IDS) {
    row.append(createCarChoice(car, selected, select, options))
  }
  const spec = CAR_SPECS[selected]
  const summary = element('div', 'car-summary')
  summary.append(
    element('strong', 'car-summary-title', `${spec.name} — ${spec.role}`),
    element('p', 'modal-subtitle', spec.description),
  )
  const stats = element('div', 'car-stats')
  stats.style.setProperty('--car-stat-color', spec.color)
  for (const [label, value] of [
    ['SPEED', spec.uiSpeed],
    ['GRIP', spec.uiGrip],
    ['BRAKES', spec.uiBrake],
    ['OFF-ROAD', spec.uiOffroad],
  ] as const) {
    const stat = element('div', 'car-stat')
    stat.append(
      element('strong', undefined, `${value}/5`),
      element('span', 'label', label),
    )
    const meter = element('span', 'car-stat-meter')
    meter.setAttribute('aria-hidden', 'true')
    for (let index = 0; index < 5; index++) {
      meter.append(element('span', `car-stat-segment${index < value ? ' filled' : ''}`))
    }
    stat.append(meter)
    stats.append(stat)
  }
  summary.append(stats)
  section.append(row, summary)
  return section
}

function createCarChoice(
  car: CarId,
  selected: CarId,
  select: (car: CarId) => void,
  options: NonNullable<Parameters<typeof createCarPicker>[2]>,
): HTMLButtonElement {
  const spec = CAR_SPECS[car]
  const choice = button(spec.name.toUpperCase(), `car-${car}`, () => select(car),
    `car-choice${car === selected ? ' active' : ''}`)
  choice.disabled = options.disabled ?? false
  const skin = equippedVehicleSkin(options.ownership ?? (options.vintage ? { vintageSkin: 'equipped' } : undefined), car)
  const paint = skin === SLEIGH_SKIN_ID ? 'factory' : options.paints?.[car]
  const label = paint && paint !== 'factory' ? `${PAINT_COLORS[paint].label} paint` : undefined
  const image = createCarArtwork(car, skin, paint, () => paintLabel(choice, car, label, skin))
  choice.prepend(image)
  choice.dataset.car = car
  choice.style.setProperty('--car-color', spec.color)
  choice.setAttribute('aria-pressed', String(car === selected))
  if (label) choice.append(element('span', 'car-choice-paint', label))
  paintLabel(choice, car, label, skin)
  const ghostLaps = options.ghostSetups?.filter(setup => setup.car === car).map(setup => setup.laps)
  if (ghostLaps?.length) appendAvailableGhost(choice, ghostLaps)
  if (options.masteredCars?.includes(car)) appendCarMasteryIndicator(choice)
  return choice
}

function appendAvailableGhost(choice: HTMLButtonElement, laps: readonly number[]): void {
  const unit = laps.length === 1 && laps[0] === 1 ? 'lap' : 'laps'
  appendGhostIndicator(choice, `Ghost available for ${laps.join(', ')} ${unit}`)
}
