import { CAR_IDS, isCarId } from '@/domain/carId'
import { decodeLiveChallenge, RED_FURY_CHALLENGE, type LiveChallenge } from '@/domain/progression/liveChallenge'
import { PAINT_COLORS, PAINT_IDS, isPaintColor, paintOwner, paintRarity, type PaintColor } from '@/domain/progression/carPaint'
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
  const car = paintOwner(color)
  const name = car[0]?.toUpperCase() + car.slice(1)
  return `${name} • ${paintRarity(car, color)} • ${PAINT_COLORS[color].label}`
}

export function describeLiveChallenge(challenge: LiveChallenge): string {
  const objective = challenge.objective === 'finish' ? 'Finish' : 'Win'
  const selectedCar = challenge.car ? `${challenge.car[0]?.toUpperCase() + challenge.car.slice(1)} car` : 'any car'
  const color = PAINT_COLORS[challenge.rewardColor].label
  const rarity = paintRarity(paintOwner(challenge.rewardColor), challenge.rewardColor)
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
  if (fields.car.value && !isCarId(fields.car.value)) errors.push('Choose a valid car.')
  if (!isPaintColor(fields.rewardColor.value)) errors.push('Choose a valid reward color.')
  return errors
}

export function createLiveChallengeFields() {
  const fields = makeFields()
  const root = element('div', 'admin-live-challenge')
  const errors = new Map<HTMLInputElement | HTMLSelectElement, HTMLElement>()
  const fieldset = createFieldset(fields, errors)
  const preview = element('p', 'admin-live-challenge-preview')
  preview.setAttribute('aria-live', 'polite')
  fieldset.append(preview, element('p', 'admin-muted', 'Each eligible player can claim this reward once after completing the challenge.'))
  const toggleLabel = element('label', 'admin-announcement-field')
  toggleLabel.append(fields.enabled, element('span', '', 'Add a live challenge'))
  root.append(toggleLabel, fieldset)

  const update = () => updateChallengeView(fields, fieldset, preview, errors)
  bindChallengeInputs(fields, update)
  update()

  return {
    element: root,
    get enabled() { return fields.enabled.checked },
    getValue: () => fields.enabled.checked ? readChallenge(fields) : undefined,
    validate(showErrors = true) {
      update()
      if (showErrors) applyErrors(fields, errors, true)
      return fields.enabled.checked ? challengeErrors(fields) : []
    },
    setValue(value: LiveChallenge | undefined) { setChallengeValue(fields, value, update) },
    setDisabled(value: boolean) { fields.enabled.disabled = value; update() },
  }
}

function createFieldset(fields: ChallengeFields, errors: Map<HTMLInputElement | HTMLSelectElement, HTMLElement>): HTMLFieldSetElement {
  const fieldset = element('fieldset', 'admin-live-challenge-fields')
  fieldset.append(element('legend', '', 'Challenge'),
    ...[
      ['Objective', fields.objective], ['Required car (optional)', fields.car], ['Race target', fields.target],
      ['Time limit (hours)', fields.durationHours], ['Guaranteed paint color', fields.rewardColor], ['Guaranteed paint cans', fields.rewardCount],
    ].map(([label, control]) => errorField(label as string, control as HTMLInputElement | HTMLSelectElement, errors)))
  return fieldset
}

function errorField(label: string, field: HTMLInputElement | HTMLSelectElement, errors: Map<HTMLInputElement | HTMLSelectElement, HTMLElement>): HTMLElement {
  const labelNode = element('label', 'admin-announcement-field', label)
  const error = element('span', 'admin-announcement-field-error')
  error.id = `admin-live-challenge-${errors.size}-error`
  error.hidden = true
  field.setAttribute('aria-describedby', error.id)
  errors.set(field, error)
  labelNode.append(field, error)
  return labelNode
}

function updateChallengeView(fields: ChallengeFields, fieldset: HTMLFieldSetElement, preview: HTMLElement, errors: Map<HTMLInputElement | HTMLSelectElement, HTMLElement>): void {
  const active = fields.enabled.checked
  fieldset.hidden = !active
  fieldset.disabled = fields.enabled.disabled || !active
  for (const field of [fields.objective, fields.car, fields.target, fields.durationHours, fields.rewardColor, fields.rewardCount]) field.disabled = fieldset.disabled
  const challenge = active ? readChallenge(fields) : undefined
  preview.textContent = !active ? 'No live challenge attached.' : challenge ? describeLiveChallenge(challenge) : 'Complete the challenge settings to preview the guaranteed reward.'
  applyErrors(fields, errors, active)
}

function bindChallengeInputs(fields: ChallengeFields, update: () => void): void {
  fields.car.value = RED_FURY_CHALLENGE.car ?? ''
  fields.enabled.addEventListener('change', update)
  for (const field of [fields.objective, fields.car, fields.target, fields.durationHours, fields.rewardColor, fields.rewardCount]) {
    field.addEventListener('input', update)
    field.addEventListener('change', update)
  }
}

function setChallengeValue(fields: ChallengeFields, value: LiveChallenge | undefined, update: () => void): void {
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

function applyErrors(fields: ChallengeFields, errors: Map<HTMLInputElement | HTMLSelectElement, HTMLElement>, show: boolean): void {
  const issues = show && fields.enabled.checked ? challengeErrors(fields) : []
  for (const [field, error] of errors) {
    const message = issues.find(issue => issueForField(issue, field, fields)) ?? ''
    error.textContent = message
    error.hidden = !message
    if (message) field.setAttribute('aria-invalid', 'true')
    else field.removeAttribute('aria-invalid')
  }
}

function issueForField(issue: string, field: HTMLInputElement | HTMLSelectElement, fields: ChallengeFields): boolean {
  return (field === fields.target && issue.startsWith('Race target')) ||
    (field === fields.durationHours && issue.startsWith('Duration')) ||
    (field === fields.rewardCount && issue.startsWith('Guaranteed reward')) ||
    (field === fields.objective && issue.startsWith('Choose a valid challenge')) ||
    (field === fields.car && issue.startsWith('Choose a valid car')) ||
    (field === fields.rewardColor && issue.startsWith('Choose a valid reward'))
}
