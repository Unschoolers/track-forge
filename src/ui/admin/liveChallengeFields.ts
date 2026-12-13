import { CAR_IDS, type CarId } from '@/domain/carId'
import { decodeLiveChallenge, RED_FURY_CHALLENGE, type LiveChallenge } from '@/domain/progression/liveChallenge'
import { CAR_PALETTE, PAINT_COLORS, PAINT_IDS, PAINT_RARITIES, type PaintColor } from '@/domain/progression/carPaint'
import { element } from '@/ui/dom'

type ChallengeFields = Readonly<{
  enabled: HTMLInputElement
  objective: HTMLSelectElement
  car: HTMLSelectElement
  target: HTMLInputElement
  durationHours: HTMLInputElement
  rewardColor: HTMLSelectElement
  rewardCount: HTMLInputElement
}>

function paintDescription(color: PaintColor): string {
  const car = CAR_IDS.find(id => CAR_PALETTE[id].includes(color))
  const rarity = car ? PAINT_RARITIES[CAR_PALETTE[car].indexOf(color)] : undefined
  return [PAINT_COLORS[color].label, car && rarity ? car[0]?.toUpperCase() + car.slice(1) + ' car' : undefined, rarity]
    .filter(Boolean).join(' · ')
}

export function describeLiveChallenge(challenge: LiveChallenge): string {
  const objective = challenge.objective === 'finish' ? 'Finish' : 'Win'
  const selectedCar = challenge.car ? challenge.car[0]?.toUpperCase() + challenge.car.slice(1) + ' car' : 'any car'
  const color = PAINT_COLORS[challenge.rewardColor].label
  const earned = paintDescription(challenge.rewardColor)
  const rarity = earned.split(' · ').at(-1) ?? 'paint'
  return `${objective} ${challenge.target} races with ${selectedCar} within ${challenge.durationHours} hours. Reward: ${challenge.rewardCount} guaranteed ${rarity} ${color} paint can${challenge.rewardCount === 1 ? '' : 's'}.`
}

function makeFields() {
  const enabled = element('input')
  enabled.type = 'checkbox'
  enabled.id = 'admin-live-challenge-enabled'
  const objective = element('select', 'admin-announcement-input')
  objective.setAttribute('aria-label', 'Challenge objective')
  objective.append(new Option('Finish races', 'finish'), new Option('Win races', 'win'))
  objective.value = RED_FURY_CHALLENGE.objective
  const car = element('select', 'admin-announcement-input')
  car.setAttribute('aria-label', 'Required car')
  car.append(new Option('Any car', ''))
  for (const id of CAR_IDS) car.append(new Option(id[0]?.toUpperCase() + id.slice(1), id))
  const target = element('input', 'admin-announcement-input')
  target.type = 'number'
  target.min = '1'
  target.max = '100'
  target.step = '1'
  target.value = String(RED_FURY_CHALLENGE.target)
  target.setAttribute('aria-label', 'Race target')
  const durationHours = element('input', 'admin-announcement-input')
  durationHours.type = 'number'
  durationHours.min = '1'
  durationHours.max = '720'
  durationHours.step = '1'
  durationHours.value = String(RED_FURY_CHALLENGE.durationHours)
  durationHours.setAttribute('aria-label', 'Duration in hours')
  const rewardColor = element('select', 'admin-announcement-input')
  rewardColor.setAttribute('aria-label', 'Guaranteed reward color')
  for (const color of PAINT_IDS) rewardColor.append(new Option(paintDescription(color), color))
  rewardColor.value = RED_FURY_CHALLENGE.rewardColor
  const rewardCount = element('input', 'admin-announcement-input')
  rewardCount.type = 'number'
  rewardCount.min = '1'
  rewardCount.max = '100'
  rewardCount.step = '1'
  rewardCount.value = String(RED_FURY_CHALLENGE.rewardCount)
  rewardCount.setAttribute('aria-label', 'Guaranteed reward quantity')
  return { enabled, objective, car, target, durationHours, rewardColor, rewardCount }
}

function readChallenge(fields: ChallengeFields): LiveChallenge | null {
  return decodeLiveChallenge({
    objective: fields.objective.value,
    car: fields.car.value || null,
    target: Number(fields.target.value),
    durationHours: Number(fields.durationHours.value),
    rewardColor: fields.rewardColor.value,
    rewardCount: Number(fields.rewardCount.value),
  })
}

function challengeErrors(fields: ChallengeFields): string[] {
  const errors: string[] = []
  if (!fields.target.validity.valid || !Number.isSafeInteger(Number(fields.target.value)) || !fields.target.value) {
    errors.push('Race target must be a whole number from 1 to 100.')
  }
  if (!fields.durationHours.validity.valid || !Number.isSafeInteger(Number(fields.durationHours.value)) || !fields.durationHours.value) {
    errors.push('Duration must be a whole number from 1 to 720 hours.')
  }
  if (!fields.rewardCount.validity.valid || !Number.isSafeInteger(Number(fields.rewardCount.value)) || !fields.rewardCount.value) {
    errors.push('Guaranteed reward quantity must be a whole number from 1 to 100.')
  }
  if (!['finish', 'win'].includes(fields.objective.value)) errors.push('Choose a valid challenge objective.')
  if (fields.car.value && !CAR_IDS.includes(fields.car.value as CarId)) errors.push('Choose a valid car.')
  if (!PAINT_IDS.includes(fields.rewardColor.value as PaintColor)) errors.push('Choose a valid reward color.')
  return errors
}

export function createLiveChallengeFields() {
  const fields = makeFields()
  const root = element('div', 'admin-live-challenge')
  const toggleLabel = element('label', 'admin-announcement-field')
  const toggleText = element('span', '', 'Add a live challenge')
  toggleLabel.append(fields.enabled, toggleText)
  const fieldset = element('fieldset', 'admin-live-challenge-fields')
  const legend = element('legend', '', 'Challenge')
  fieldset.append(legend)
  const errors = new Map<HTMLInputElement | HTMLSelectElement, HTMLElement>()
  const errorId = (label: string, field: HTMLInputElement | HTMLSelectElement) => {
    const labelNode = element('label', 'admin-announcement-field', label)
    const error = element('span', 'admin-announcement-field-error')
    error.id = 'admin-live-challenge-' + errors.size + '-error'
    error.hidden = true
    field.setAttribute('aria-describedby', error.id)
    errors.set(field, error)
    labelNode.append(field, error)
    return labelNode
  }
  const objectiveField = errorId('Objective', fields.objective)
  const carField = errorId('Required car (optional)', fields.car)
  const targetField = errorId('Race target', fields.target)
  const durationField = errorId('Time limit (hours)', fields.durationHours)
  const colorField = errorId('Guaranteed paint color', fields.rewardColor)
  const countField = errorId('Guaranteed paint cans', fields.rewardCount)
  const preview = element('p', 'admin-live-challenge-preview')
  preview.setAttribute('aria-live', 'polite')
  const notice = element('p', 'admin-muted', 'Each eligible player can claim this reward once after completing the challenge.')
  fieldset.append(objectiveField, carField, targetField, durationField, colorField, countField, notice, preview)
  root.append(toggleLabel, fieldset)

  let validationShown = false
  function update() {
    const active = fields.enabled.checked
    fieldset.hidden = !active
    fieldset.disabled = !active
    if (!active) {
      preview.textContent = 'No live challenge attached.'
      validationShown = false
      applyErrors(false)
      return
    }
    const valid = readChallenge(fields)
    if (!valid) {
      preview.textContent = 'Complete the challenge settings to preview the guaranteed reward.'
    } else {
      preview.textContent = describeLiveChallenge(valid)
    }
    applyErrors(true)
  }
  function applyErrors(show: boolean) {
    for (const [field, error] of errors) {
      let message = ''
      if (show && fields.enabled.checked) {
        const issue = challengeErrors(fields).find(value =>
          (field === fields.target && value.startsWith('Race target')) ||
          (field === fields.durationHours && value.startsWith('Duration')) ||
          (field === fields.rewardCount && value.startsWith('Guaranteed reward')) ||
          (field === fields.objective && value.startsWith('Choose a valid challenge')) ||
          (field === fields.car && value.startsWith('Choose a valid car')) ||
          (field === fields.rewardColor && value.startsWith('Choose a valid reward')),
        )
        message = issue ?? ''
      }
      error.textContent = message
      error.hidden = !message
      if (message) field.setAttribute('aria-invalid', 'true')
      else field.removeAttribute('aria-invalid')
    }
  }
  fields.car.value = RED_FURY_CHALLENGE.car ?? ''
  fields.enabled.addEventListener('change', () => { update() })
  for (const field of [fields.objective, fields.car, fields.target, fields.durationHours, fields.rewardColor, fields.rewardCount]) {
    field.addEventListener('input', update)
    field.addEventListener('change', update)
  }
  update()

  function setValue(value: LiveChallenge | undefined) {
    fields.enabled.checked = Boolean(value)
    const challenge = value ?? RED_FURY_CHALLENGE
    fields.objective.value = challenge.objective
    fields.car.value = challenge.car ?? ''
    fields.target.value = String(challenge.target)
    fields.durationHours.value = String(challenge.durationHours)
    fields.rewardColor.value = challenge.rewardColor
    fields.rewardCount.value = String(challenge.rewardCount)
    update()
  }
  return {
    element: root,
    get enabled() { return fields.enabled.checked },
    getValue: () => fields.enabled.checked ? readChallenge(fields) : undefined,
    validate(showErrors = true) {
      validationShown = showErrors
      update()
      return fields.enabled.checked ? challengeErrors(fields) : []
    },
    setValue,
    setDisabled(value: boolean) {
      fields.enabled.disabled = value
      fieldset.disabled = value || !fields.enabled.checked
    },
  }
}
