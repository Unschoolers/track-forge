import { createCupDriftRound } from './cupDriftRound'
import type { MixedCupCalibration } from '@/domain/race/mixedCup'
import { GAME_NAME } from '@/domain/gameBrand'
import { MAX_CUP_ROUNDS, moveCupTrack, removeCupTrack } from '@/domain/race/cupLineup'
import { type CupRoundSettings, decodeCupRoundSettings, MAX_CUP_ROUND_LAPS } from '@/domain/race/cupRoundSettings'
import { RACE_LAP_COUNTS } from '@/domain/race/raceLaps'
import { LIGHTING_MODES } from '@/domain/race/ghostRaceConditions'
import { WEATHER_IDS, WEATHER_DEFINITIONS } from '@/domain/race/weather'
import { button, createUiSurface, element } from '@/ui/dom'
import { createCupTrackPicker, type CupTrackRequest } from './cupTrackPicker'

interface Round {
  file: HTMLInputElement
  picker: ReturnType<typeof createCupTrackPicker>
  importDetails: HTMLDetailsElement
  laps: HTMLSelectElement
  lighting: HTMLSelectElement
  weather: HTMLSelectElement
  frozen?: string
  name?: string
}
function select(label: string, options: readonly (readonly [string, string])[], changed: () => void) {
  const control = element('select', 'admin-announcement-input')
  control.setAttribute('aria-label', label)
  for (const [value, title] of options) {
    const option = element('option', '', title)
    option.value = value
    control.append(option)
  }
  control.addEventListener('change', changed)
  return control
}
function field(label: string, control: HTMLElement) {
  const wrapper = element('label', 'admin-announcement-field', label)
  wrapper.append(control)
  return wrapper
}
function createRound(changed: () => void, request: CupTrackRequest, settings?: CupRoundSettings): Round {
  const file = element('input', 'admin-announcement-input')
  file.type = 'file'
  file.accept = '.json,.trackforge'
  const importDetails = element('details', 'admin-cup-track-import')
  const importSummary = element('summary', 'admin-muted', 'Import a track file instead')
  importDetails.append(importSummary, field(`${GAME_NAME} export`, file))
  const picker = createCupTrackPicker(request, changed, () => {
    file.value = ''
    importSummary.textContent = 'Import a track file instead'
    importDetails.open = false
  })
  file.addEventListener('change', () => {
    const selected = file.files?.[0]
    if (selected) picker.clear()
    importSummary.textContent = selected?.name ?? 'Import a track file instead'
    changed()
  })
  const laps = select('Laps', RACE_LAP_COUNTS.filter(count => count <= MAX_CUP_ROUND_LAPS).map(count => [String(count), String(count)] as const), changed)
  const lighting = select('Lighting', LIGHTING_MODES.map(mode => [mode, mode === 'day' ? 'Day' : 'Night'] as const), changed)
  const weather = select('Weather', WEATHER_IDS.map(id => [id, WEATHER_DEFINITIONS[id].label] as const), changed)
  laps.value = String(settings?.laps ?? 1)
  lighting.value = settings?.lighting ?? 'day'
  weather.value = settings?.weather ?? 'clear'
  return { file, picker, importDetails, laps, lighting, weather }
}
const MAX_DRAFT_BYTES = 1_500_000

interface RoundControls { mixed: boolean; busy: boolean; count: number; move: (index: number, direction: -1 | 1) => void; remove: (index: number) => void }
function renderRound(round: Round, index: number, { mixed, busy, count, move, remove }: RoundControls) {
  const card = createUiSurface('section', 'admin-cup-round-card', 'dense')
  card.append(element('p', 'admin-kicker', mixed ? 'ROUND 1 · RACE · 50%' : `ROUND ${index + 1}`))
  if (round.frozen !== undefined) card.append(element('strong', '', round.name ?? 'Frozen track'))
  else card.append(round.picker.root, round.importDetails)
  round.picker.setBusy(busy)
  const settings = element('div', 'admin-cup-round-settings')
  settings.append(field('Laps', round.laps), field('Lighting', round.lighting), field('Weather', round.weather))
  const actions = element('div', 'admin-actions')
  const up = button('Move up', `admin-cup-round-up-${index}`, () => move(index, -1), 'tf-menu-action')
  const down = button('Move down', `admin-cup-round-down-${index}`, () => move(index, 1), 'tf-menu-action')
  const discard = button('Remove', `admin-cup-round-remove-${index}`, () => remove(index), 'tf-menu-action')
  up.disabled = busy || index === 0
  down.disabled = busy || index === count - 1
  discard.disabled = busy || count <= 1
  for (const input of [round.file, round.laps, round.lighting, round.weather]) input.disabled = busy
  actions.append(up, down, discard)
  card.append(settings)
  if (!mixed) card.append(actions)
  return card
}

function validateRounds(rounds: readonly Round[]): string | undefined {
  if (rounds.some(round => !round.laps.value || Number(round.laps.value) > MAX_CUP_ROUND_LAPS)) return 'Select 1–5 laps for every round.'
  if (rounds.some(round => round.picker.pending())) return 'Wait for the selected track to finish validating.'
  return rounds.some(round => round.frozen === undefined && !round.picker.content() && !round.file.files?.[0]) ? 'Choose a track export or catalog track for each round.' : undefined
}
async function readRounds(rounds: readonly Round[]) {
  const problem = validateRounds(rounds)
  if (problem) throw new Error(problem)
  const settings = decodeCupRoundSettings(rounds.map(round => ({
    laps: Number(round.laps.value), lighting: round.lighting.value, weather: round.weather.value,
  })), rounds.length)
  if (!settings) throw new Error('Invalid race conditions.')
  const tracks = await Promise.all(rounds.map(round => {
    if (round.frozen !== undefined) return round.frozen
    const selected = round.picker.content()
    if (selected !== undefined) return selected
    const file = round.file.files?.[0]
    if (!file || file.size > MAX_DRAFT_BYTES) throw new Error('Track export exceeds the upload limit.')
    return file.text()
  }))
  if (new TextEncoder().encode(JSON.stringify({ tracks, roundSettings: settings })).length > MAX_DRAFT_BYTES)
    throw new Error('The combined track exports exceed 1.5 MB.')
  return { tracks, roundSettings: settings }
}

export function createCupRoundEditor(changed: () => void, request: CupTrackRequest) {
  let rounds = Array.from({ length: 3 }, () => createRound(changed, request))
  let busy = false
  const root = element('div', 'admin-cup-lineup')
  const format = select('Cup format', [['race', 'Race'], ['mixed', 'Race + Drift · 50 / 50']], update)
  const mixed = () => format.value === 'mixed'
  const drift = createCupDriftRound(changed)
  const active = () => mixed() ? rounds.slice(0, 1) : rounds
  const count = element('p', 'admin-muted')
  const list = element('div', 'admin-cup-round-list')
  const add = button('+ Add round', 'admin-cup-add-round', () => {
    if (busy || rounds.length >= MAX_CUP_ROUNDS) return
    rounds.push(createRound(changed, request))
    update()
  }, 'tf-menu-action')
  const status = element('p', 'admin-muted')
  const clear = button('Start a new lineup', 'admin-cup-clear-reused', () => reset(), 'tf-menu-action')
  root.append(field('Cup format', format), count, status, list, add, clear)
  function update() { changed(); render() }
  function move(index: number, direction: -1 | 1) {
    const next = moveCupTrack(rounds, index, direction)
    if (busy || !next) return
    rounds = next
    update()
  }
  function remove(index: number) {
    const next = removeCupTrack(rounds, index)
    if (busy || rounds.length <= 1 || !next) return
    rounds[index]?.picker.dispose()
    rounds = next
    update()
  }
  function render() {
    format.disabled = busy
    drift.setBusy(busy)
    add.hidden = mixed()
    count.textContent = mixed() ? 'Same stock car for both rounds. Match either target for 500 Cup points.' : `${rounds.length} of ${MAX_CUP_ROUNDS} rounds · individual race conditions`
    list.replaceChildren(...active().map((round, index) => renderRound(round, index, { mixed: mixed(), busy, count: rounds.length, move, remove })))
    if (mixed()) list.append(drift.root)
    add.disabled = busy || rounds.length >= MAX_CUP_ROUNDS
    clear.disabled = busy
    clear.hidden = !rounds.some(round => round.frozen !== undefined)
  }
  function reset() {
    for (const round of rounds) round.picker.dispose()
    rounds = Array.from({ length: 3 }, () => createRound(changed, request))
    drift.reset()
    format.value = 'race'
    status.textContent = ''
    update()
  }
  function loadFrozen(exports: readonly string[], names: readonly string[], settings?: readonly CupRoundSettings[], calibration?: MixedCupCalibration) {
    for (const round of rounds) round.picker.dispose()
    format.value = calibration ? 'mixed' : 'race'
    if (calibration && settings?.[1] && exports[1]) {
      drift.reset([{ content: exports[1], name: names[1] ?? 'Drift', seconds: calibration.driftSeconds, settings: settings[1] }])
    } else drift.reset()
    rounds = exports.slice(0, calibration ? 1 : exports.length).map((content, index) => ({ ...createRound(changed, request, settings?.[index]), frozen: content, name: names[index] ?? 'Frozen track' }))
    status.textContent = `Reusing frozen rounds: ${names.join(' · ')}${settings ? '' : '. Review race conditions: legacy rounds used their original track lighting.'}`
    update()
  }
  function validate() { return validateRounds(active()) ?? (mixed() ? drift.validate() : undefined) }
  async function read() {
    const race = await readRounds(active())
    const round = mixed() ? drift.selected() : undefined
    if (mixed() && !round) throw new Error('Choose a Drift course.')
    if (!round) return { ...race, driftSeconds: undefined }
    const tracks = [...race.tracks, round.content]
    const roundSettings = [...race.roundSettings, round.settings]
    if (new TextEncoder().encode(JSON.stringify({ tracks, roundSettings })).length > MAX_DRAFT_BYTES)
      throw new Error('The combined track exports exceed 1.5 MB.')
    return { tracks, roundSettings, driftSeconds: round.seconds }
  }
  render()
  return { root, validate, read, loadFrozen, reset,
    hasFrozen: () => rounds.some(round => round.frozen !== undefined),
    setBusy(value: boolean) { busy = value; render() } }
}
