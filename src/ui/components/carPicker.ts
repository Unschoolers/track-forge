import { needsStudioArt } from './vehicleSkinPreview'
import { loadStudioSkin } from '@/presentation/loadStudioSkin'
import { CAR_IDS, type CarId } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import { PAINT_COLORS } from '@/domain/progression/carPaint'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { SLEIGH_SKIN_ID, vehicleSkinDefinition } from '@/domain/progression/vehicleSkins'
import { getVehicleBodyBitmap, vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { canApplyVehicleFinish, createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import type { GhostSetup } from '@/application/race/ghostReplay'
import type { PlayerBuilds, PlayerStatAllocation } from '@/domain/race/playerStatAllocation'
import type { DriftBuild, DriftBuilds } from '@/domain/race/driftBuild'
import { createCompactTuningMeter } from '@/ui/components/tuningStatPresentation'
import { appendGhostIndicator } from '@/ui/components/ghostIndicator'
import { SHOP_ITEM_DETAILS } from '@/ui/components/shopPreview'
import { button, element } from '@/ui/dom'

export function carArtworkKey({ car, skin, paint, finish }: ShopAppearance): string {
  return JSON.stringify([car, skin, paint, finish])
}

function fixedArtwork(appearance: ShopAppearance, bitmap: HTMLImageElement | undefined): boolean {
  return appearance.skin === SLEIGH_SKIN_ID || Boolean(bitmap && !canApplyVehicleFinish(bitmap))
}

/** Labels describe the actual visible body rather than a saved finish hidden by fixed artwork. */
export function carAppearanceLabels(appearance: ShopAppearance) {
  const { car, skin, paint, finish } = appearance
  const bitmap = skin ? getVehicleBodyBitmap(car, skin) : undefined
  const fixed = fixedArtwork(appearance, bitmap)
  return {
    skin: skin ? vehicleSkinDefinition(skin).label : undefined,
    paint: !fixed && paint !== 'factory' ? `${PAINT_COLORS[paint].label} paint` : undefined,
    finish: !fixed && finish !== 'matte' ? SHOP_ITEM_DETAILS[finish].label : undefined,
  }
}

function renderCarArtwork(image: HTMLImageElement, appearance: ShopAppearance): void {
  const { car, skin, paint, finish } = appearance
  const custom = skin !== SLEIGH_SKIN_ID && (paint !== 'factory' || finish !== 'matte')
  const bitmap = custom ? getVehicleBodyBitmap(car, skin) : undefined
  const fixed = fixedArtwork(appearance, bitmap)
  image.src = bitmap && !fixed ? createPaintedVehicleBitmap(bitmap, appearance).toDataURL('image/png') : vehicleSkinUrl(car, skin)
  if (!fixed && paint !== 'factory') image.dataset.paint = paint
  else delete image.dataset.paint
  image.dataset.finish = fixed ? 'matte' : finish
}

/** Render the same equipped body and finish in every car selection surface. */
export function createCarArtwork(appearance: ShopAppearance, onReady?: () => void): HTMLImageElement {
  const image = document.createElement('img')
  image.alt = ''
  image.setAttribute('aria-hidden', 'true')
  image.classList.add('car-silhouette')
  image.draggable = false
  renderCarArtwork(image, appearance)
  if (needsStudioArt(appearance.car, appearance.skin)) {
    void loadStudioSkin(appearance.skin).then(() => {
      renderCarArtwork(image, appearance)
      onReady?.()
    }, () => { image.title = 'Skin preview unavailable' })
  }
  return image
}

/** Share the informational gold star between Career and race preparation. */
export function appendCarMasteryIndicator(choice: HTMLElement, label = 'Won a race with this car on this course'): void {
  const marker = element('span', 'setup-mastery-indicator', '★')
  marker.setAttribute('aria-hidden', 'true')
  choice.append(marker)
  const description = [choice.getAttribute('aria-description'), label].filter(Boolean).join('. ')
  choice.setAttribute('aria-description', description)
  choice.title = description
}

function updateAppearanceLabels(choice: HTMLButtonElement, appearance: ShopAppearance): void {
  const { skin, paint, finish } = carAppearanceLabels(appearance)
  const details = [paint, finish].filter(Boolean).join(' · ')
  const previous = choice.querySelector('.car-choice-paint')
  if (details) {
    if (previous) previous.textContent = details
    else choice.append(element('span', 'car-choice-paint', details))
  } else previous?.remove()
  const cosmetics = [skin, paint, finish].filter(Boolean)
  if (cosmetics.length) choice.setAttribute('aria-label', [CAR_SPECS[appearance.car].name, ...cosmetics].join(', '))
  else choice.removeAttribute('aria-label')
}

const currentArtwork = new WeakMap<HTMLButtonElement, string>()

/** Preserve the mounted choice and refresh its actual image only when body equipment changes. */
export function updateCarChoiceAppearance(choice: HTMLButtonElement, appearance: ShopAppearance): void {
  const key = carArtworkKey(appearance)
  if (currentArtwork.get(choice) === key) return
  currentArtwork.set(choice, key)
  const updateLabels = () => {
    if (currentArtwork.get(choice) === key) updateAppearanceLabels(choice, appearance)
  }
  const image = createCarArtwork(appearance, updateLabels)
  choice.querySelector('.car-silhouette')?.remove()
  choice.prepend(image)
  updateLabels()
}

export interface CarPickerOptions {
  readonly showSummary?: boolean
  readonly tuning?: PlayerBuilds | DriftBuilds | undefined
  readonly masteryLabel?: string
  readonly masteredCars?: readonly CarId[] | undefined
  readonly disabled?: boolean
  readonly ghostSetups?: readonly GhostSetup[] | undefined
  readonly appearances?: Readonly<Partial<Record<CarId, ShopAppearance>>> | undefined
}

export function createCarPicker(
  selected: CarId,
  select: (car: CarId) => void,
  options: CarPickerOptions = {},
): HTMLElement {
  const section = element('section', 'setup-section')
  section.append(element('h3', 'setup-label', 'CHOOSE YOUR CAR'), createCarChoiceRow(select))
  updateCarPicker(section, selected, options)
  return section
}

export function createCarChoiceRow(select: (car: CarId) => void, choiceClass = 'car-choice'): HTMLElement {
  const row = element('div', 'car-picker')
  for (const car of CAR_IDS) {
    const spec = CAR_SPECS[car]
    const choice = button(spec.name.toUpperCase(), `car-${car}`, () => select(car), choiceClass)
    choice.dataset.car = car
    choice.style.setProperty('--car-color', spec.color)
    row.append(choice)
  }
  return row
}

function carSummary(selected: CarId): HTMLElement {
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
  return summary
}

function updateIndicators(choice: HTMLButtonElement, car: CarId, options: CarPickerOptions): void {
  choice.querySelector('.setup-ghost-indicator')?.remove()
  choice.querySelector('.setup-mastery-indicator')?.remove()
  choice.removeAttribute('aria-description')
  choice.removeAttribute('title')
  const ghostLaps = options.ghostSetups?.filter(setup => setup.car === car).map(setup => setup.laps)
  if (ghostLaps?.length) appendAvailableGhost(choice, ghostLaps)
  if (options.masteredCars?.includes(car)) appendCarMasteryIndicator(choice, options.masteryLabel)
}

/** Keep selection, accessible indicators and actual mounted images in sync. */
export function updateCarPicker(picker: HTMLElement, selected: CarId, options: CarPickerOptions): void {
  for (const car of CAR_IDS) {
    const choice = picker.querySelector<HTMLButtonElement>(`[data-car="${car}"]`)
    if (!choice) continue
    choice.disabled = options.disabled ?? false
    choice.classList.toggle('active', car === selected)
    choice.setAttribute('aria-pressed', String(car === selected))
    updateCarChoiceAppearance(choice, options.appearances?.[car] ?? { car, paint: 'factory', finish: 'matte' })
    updateIndicators(choice, car, options)
    updateTuningMeter(choice, options.tuning?.[car])
  }
  const previous = picker.querySelector('.car-summary')
  if (options.showSummary === false) previous?.remove()
  else if (previous) previous.replaceWith(carSummary(selected))
  else picker.append(carSummary(selected))
}

type TuningMeter = ReturnType<typeof createCompactTuningMeter> & { allocation: PlayerStatAllocation | DriftBuild }
const currentTuning = new WeakMap<HTMLButtonElement, TuningMeter>()

function updateTuningMeter(choice: HTMLButtonElement, allocation?: PlayerStatAllocation | DriftBuild): void {
  const previous = currentTuning.get(choice)
  if (!allocation) {
    previous?.meter.remove()
    currentTuning.delete(choice)
    return
  }
  const current = previous && previous.allocation === allocation ? previous : { ...createCompactTuningMeter(allocation), allocation }
  if (current !== previous) {
    previous?.meter.remove()
    choice.append(current.meter)
    currentTuning.set(choice, current)
  }
  const description = [choice.getAttribute('aria-description'), current.description].filter(Boolean).join('. ')
  choice.setAttribute('aria-description', description)
  choice.title = description
}

function appendAvailableGhost(choice: HTMLButtonElement, laps: readonly number[]): void {
  const unit = laps.length === 1 && laps[0] === 1 ? 'lap' : 'laps'
  appendGhostIndicator(choice, `Ghost available for ${laps.join(', ')} ${unit}`)
}
