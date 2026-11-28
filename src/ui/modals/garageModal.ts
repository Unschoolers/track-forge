import { CAR_IDS, type CarId } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import { createPlayerBuilds, DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES, PLAYER_STAT_BUDGET,
  PLAYER_STAT_MIN, PLAYER_STAT_MAX, type PlayerAttribute, type PlayerBuilds } from '@/domain/race/playerStatAllocation'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { element, button } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'

const labels: Record<PlayerAttribute, string> = {
  speed: 'Top speed', acceleration: 'Acceleration', handling: 'Handling', braking: 'Braking', offroad: 'Off-road',
}

export function createGarageModal(initial: PlayerBuilds | undefined, initialCar: CarId,
  actions: { close: () => void; save: (builds: PlayerBuilds, car: CarId) => void },
  notice: string | null = null): HTMLElement {
  const frame = createModalFrame('Garage', 'Performance workshop · player tuning', actions.close, 'garage-modal')
  const saved = createPlayerBuilds(initial ?? DEFAULT_PLAYER_BUILDS)
  const draft = { ...saved }
  let selected = initialCar
  const tabs = element('nav', 'garage-car-tabs')
  tabs.setAttribute('aria-label', 'Choose a garage car')
  const choices = new Map<CarId, HTMLButtonElement>()
  const choiceStates = new Map<CarId, HTMLElement>()
  for (const car of CAR_IDS) {
    const choice = button(CAR_SPECS[car].name, 'garage-car-' + car, () => { selected = car; update() }, 'garage-car-choice')
    choice.style.setProperty('--car-color', CAR_SPECS[car].color)
    const image = element('img')
    image.src = vehicleBitmapUrl(car)
    image.alt = ''
    image.draggable = false
    const indicator = element('span', 'garage-car-state')
    choice.prepend(image)
    choice.append(indicator)
    choiceStates.set(car, indicator)
    choices.set(car, choice)
    tabs.append(choice)
  }
  const hero = element('section', 'garage-hero')
  const art = element('img', 'garage-car-art')
  art.draggable = false
  const title = element('h3', 'garage-car-name')
  const role = element('p', 'garage-car-role')
  const description = element('p', 'garage-car-description')
  hero.append(art, title, role, description)
  const panel = element('section', 'garage-stat-panel')
  panel.setAttribute('aria-label', 'Player tuning points')
  const heading = element('div', 'garage-budget')
  const count = element('strong', 'garage-budget-count')
  count.setAttribute('aria-live', 'polite')
    const budgetDetails = element('div', 'garage-budget-details')
  budgetDetails.append(element('span', 'garage-budget-label', 'POINTS AVAILABLE'), element('span', 'garage-budget-help', 'Move points between stats.'))
  heading.append(budgetDetails, count)
  panel.append(heading)
  const rows = PLAYER_ATTRIBUTES.map(attribute => {
    const row = element('div', 'garage-stat-row')
    const label = element('span', 'garage-stat-label', labels[attribute])
    const value = element('strong', 'garage-stat-value')
    const meter = element('span', 'garage-stat-meter')
    meter.setAttribute('aria-hidden', 'true')
    const segments = Array.from({ length: PLAYER_STAT_MAX }, () => element('span'))
    meter.append(...segments)
    const change = (delta: number) => {
      const next = draft[selected][attribute] + delta
      if (next < PLAYER_STAT_MIN || next > PLAYER_STAT_MAX || (delta > 0 && remaining(selected) === 0)) return
      draft[selected] = { ...draft[selected], [attribute]: next }
      update()
    }
    const minus = createMenuAction('−', 'garage-minus-' + attribute, () => change(-1))
    const plus = createMenuAction('+', 'garage-plus-' + attribute, () => change(1))
    minus.setAttribute('aria-label', 'Decrease ' + labels[attribute])
    plus.setAttribute('aria-label', 'Increase ' + labels[attribute])
    row.append(label, minus, meter, value, plus)
    panel.append(row)
    return { attribute, minus, plus, value, segments }
  })
  const warning = element('p', 'garage-preview-note', 'Modified builds apply in normal AI races (unranked). Stock builds, ghosts, cups and multiplayer retain factory physics. AI opponents always remain stock.')
  const status = element('p', 'garage-draft-status')
  status.setAttribute('role', 'status')
  panel.append(status, warning)
  const layout = element('div', 'garage-layout')
  layout.append(hero, panel)
  frame.body.append(tabs, layout)
  if (notice) {
    const error = element('p', 'garage-error', notice)
    error.setAttribute('role', 'alert')
    frame.body.prepend(error)
  }
  const reset = createMenuAction('Reset selected car', 'garage-reset', () => { draft[selected] = DEFAULT_PLAYER_BUILDS[selected]; update() })
  const save = createMenuAction('Save builds', 'garage-save', () => {
    if (CAR_IDS.every(car => remaining(car) === 0)) actions.save(createPlayerBuilds(draft), selected)
  }, 'primary')
  frame.footer.append(reset, save)
  function remaining(car: CarId): number {
    return PLAYER_STAT_BUDGET - PLAYER_ATTRIBUTES.reduce((sum, attribute) => sum + draft[car][attribute], 0)
  }
  function update(): void {
    const spec = CAR_SPECS[selected]
    frame.overlay.style.setProperty('--garage-accent', spec.color)
    const source = vehicleBitmapUrl(selected)
    if (art.getAttribute('src') !== source) art.src = source
    art.alt = spec.name
    title.textContent = spec.name
    role.textContent = spec.role
    description.textContent = spec.description
    const changed = (car: CarId) => PLAYER_ATTRIBUTES.some(attribute => draft[car][attribute] !== saved[car][attribute])
    for (const [car, choice] of choices) {
      choice.setAttribute('aria-pressed', String(car === selected))
      const free = remaining(car)
      const indicator = choiceStates.get(car)
      if (indicator) indicator.textContent = free > 0 ? `+${free} free` : changed(car) ? 'Edited' : 'Ready'
      choice.dataset.draftState = free > 0 ? 'incomplete' : changed(car) ? 'edited' : 'ready'
      choice.setAttribute('aria-label', `${CAR_SPECS[car].name}, ${free > 0 ? `${free} points available` : changed(car) ? 'edited' : 'ready'}`)
    }
    const available = remaining(selected)
    count.textContent = `${available} / ${PLAYER_STAT_BUDGET}`
    count.dataset.available = String(available > 0)
    for (const { attribute, minus, plus, value, segments } of rows) {
      const points = draft[selected][attribute]
      value.textContent = String(points)
      value.setAttribute('aria-label', labels[attribute] + ': ' + points + ' of ' + PLAYER_STAT_MAX)
      minus.disabled = points <= PLAYER_STAT_MIN
      plus.disabled = points >= PLAYER_STAT_MAX || available <= 0
      for (const [index, segment] of segments.entries()) {
        segment.classList.toggle('filled', index < points)
      }
    }
    const unfinished = CAR_IDS.filter(car => remaining(car) !== 0)
    save.disabled = unfinished.length > 0
    const edits = CAR_IDS.filter(changed).length
    status.textContent = unfinished.length ? `Allocate remaining points: ${unfinished.map(car => CAR_SPECS[car].name).join(', ')}` :
      edits ? `${edits} edited car${edits === 1 ? '' : 's'} · Ready to save.` : 'All four builds ready to save.'
  }
  update()
  return frame.overlay
}
