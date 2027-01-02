import { decodeRecoveryTrack, type CupRoundCopy, type RecoveredCupDraft } from './cupDraftRecovery'
import { adminField } from './adminComponents'
import { createCupDriftRound } from './cupDriftRound'
import { cupDriftSeconds, type MixedCupCalibration } from '@/domain/race/mixedCup'
import { GAME_NAME } from '@/domain/gameBrand'
import { MAX_CUP_ROUNDS, moveCupTrack, removeCupTrack } from '@/domain/race/cupLineup'
import { type CupRoundSettings, decodeCupRoundSettings, MAX_CUP_ROUND_LAPS } from '@/domain/race/cupRoundSettings'
import { RACE_LAP_COUNTS } from '@/domain/race/raceLaps'
import { LIGHTING_MODES } from '@/domain/race/ghostRaceConditions'
import { WEATHER_IDS, WEATHER_DEFINITIONS } from '@/domain/race/weather'
import { button, createUiSurface, element, selectWithOptions } from '@/ui/dom'
import { createCupTrackPicker, type CupTrackRequest } from './cupTrackPicker'

interface Round {
  refresh?: () => void
  drift: ReturnType<typeof createCupDriftRound>
  timer?: number | undefined
  file: HTMLInputElement
  picker: ReturnType<typeof createCupTrackPicker>
  importDetails: HTMLDetailsElement
  laps: HTMLSelectElement
  lighting: HTMLSelectElement
  weather: HTMLSelectElement
  frozen?: string
  name?: string
  recovered?: { content: string; name: string; timer: number | null }
  recoveryCheck?: { content: string; valid: Promise<boolean> }
}
function select(label: string, options: readonly (readonly [string, string])[], changed: () => void) {
  const control = selectWithOptions('admin-announcement-input', options, label)
  control.addEventListener('change', changed)
  return control
}
function createRound(notify: () => void, request: CupTrackRequest, settings?: CupRoundSettings): Round {
  function changed() { round.refresh?.(); notify() }
  const file = element('input', 'admin-announcement-input')
  file.type = 'file'
  file.accept = '.json,.trackforge'
  const importDetails = element('details', 'admin-cup-track-import')
  const importSummary = element('summary', 'admin-muted', 'Import a track file instead')
  importDetails.append(importSummary, adminField(`${GAME_NAME} export`, file))
  const drift = createCupDriftRound(() => {
    delete round.recovered
    picker.clear()
    if (drift.selected()) picker.root.open = false
    file.value = ''
    importSummary.textContent = 'Import a track file instead'
    changed()
  })
  const picker = createCupTrackPicker(request, changed, () => {
    delete round.recovered
    drift.reset()
    file.value = ''
    importSummary.textContent = 'Import a track file instead'
    importDetails.open = false
  })
  file.addEventListener('change', () => {
    const selected = file.files?.[0]
    if (selected) { delete round.recovered; picker.clear(); drift.reset(); picker.root.open = false }
    importSummary.textContent = selected?.name ?? 'Import a track file instead'
    changed()
  })
  const laps = select('Laps', RACE_LAP_COUNTS.filter(count => count <= MAX_CUP_ROUND_LAPS).map(count => [String(count), String(count)] as const), changed)
  const lighting = select('Lighting', LIGHTING_MODES.map(mode => [mode, mode === 'day' ? 'Day' : 'Night'] as const), changed)
  const weather = select('Weather', WEATHER_IDS.map(id => [id, WEATHER_DEFINITIONS[id].label] as const), changed)
  laps.value = String(settings?.laps ?? 1)
  lighting.value = settings?.lighting ?? 'day'
  weather.value = settings?.weather ?? 'clear'
  const round: Round = { drift, file, picker, importDetails, laps, lighting, weather }
  return round
}
const MAX_DRAFT_BYTES = 1_500_000
const recoveryFiles = new WeakMap<File, Promise<string>>()

function driftRules(round: Round) {
  const timer = round.timer ?? round.recovered?.timer
  if (typeof timer === 'number') return { seconds: timer, laps: Number(round.laps.value) }
  const preset = round.drift.selected()
  return preset ? { seconds: preset.seconds, laps: preset.laps } : round.picker.drift()
}
interface RoundControls { busy: boolean; count: number; move: (index: number, direction: -1 | 1) => void; remove: (index: number) => void }
function renderRound(round: Round, index: number, { busy, count, move, remove }: RoundControls) {
  const card = createUiSurface('section', 'admin-cup-round-card', 'dense')
  const heading = element('p', 'admin-kicker')
  card.append(heading)
  if (round.frozen !== undefined) card.append(element('strong', '', round.name ?? 'Frozen track'))
  else {
    round.picker.root.append(round.importDetails, round.drift.root)
    card.append(round.picker.root)
  }
  round.picker.setBusy(busy)
  round.drift.setBusy(busy)
  const settings = element('div', 'admin-cup-round-settings')
  const lapsField = adminField('Laps', round.laps)
  settings.append(lapsField, adminField('Lighting', round.lighting), adminField('Weather', round.weather))
  const actions = element('div', 'admin-actions')
  const up = button('Move up', `admin-cup-round-up-${index}`, () => move(index, -1), 'tf-menu-action')
  const down = button('Move down', `admin-cup-round-down-${index}`, () => move(index, 1), 'tf-menu-action')
  const discard = button('Remove', `admin-cup-round-remove-${index}`, () => remove(index), 'tf-menu-action')
  up.disabled = busy || index === 0
  down.disabled = busy || index === count - 1
  discard.disabled = busy || count <= 1
  for (const input of [round.file, round.laps, round.lighting, round.weather]) input.disabled = busy
  actions.append(up, down, discard)
  const detail = element('p', 'admin-muted')
  round.refresh = () => {
    const rules = driftRules(round)
    const type = rules ? ' · DRIFT' : hasTrack(round) ? ' · RACE' : ''
    const preset = round.drift.selected()
    if (round.recovered) round.picker.summary.textContent = round.recovered.name
    else if (preset) round.picker.summary.textContent = preset.name
    else if (round.file.files?.[0]) round.picker.summary.textContent = round.file.files[0].name
    heading.textContent = `ROUND ${index + 1}${type}`
    lapsField.hidden = Boolean(rules)
    round.laps.disabled = busy || Boolean(rules)
    settings.classList.toggle('admin-cup-round-settings--drift', Boolean(rules))
    detail.hidden = !rules
    if (rules) detail.textContent = `${rules.laps} lap${rules.laps === 1 ? '' : 's'} · ${rules.seconds}s limit`
  }
  round.refresh()
  card.append(detail, settings, actions)
  return card
}

function hasTrack(round: Round) {
  return Boolean(round.frozen || round.recovered || round.picker.content() || round.file.files?.[0] || round.drift.selected())
}
function validateRounds(rounds: readonly Round[]): string | undefined {
  if (rounds.some(round => round.picker.pending() || round.drift.pending())) return 'Wait for the selected track to finish validating.'
  if (rounds.some(round => !hasTrack(round))) return 'Choose a track export or catalog track for each round.'
  if (rounds.some(round => !round.laps.value || Number(round.laps.value) > MAX_CUP_ROUND_LAPS)) return 'Select 1–5 laps for every round.'
}
async function readTrack(round: Round) {
  const content = round.frozen ?? round.recovered?.content ?? round.picker.content() ?? round.drift.selected()?.content
  if (content !== undefined) return content
  const file = round.file.files?.[0]
  if (!file || file.size > MAX_DRAFT_BYTES) throw new Error('Track export exceeds the upload limit.')
  return file.text()
}
async function readRounds(rounds: readonly Round[]) {
  const problem = validateRounds(rounds)
  if (problem) throw new Error(problem)
  const rules = rounds.map(driftRules)
  const settings = decodeCupRoundSettings(rounds.map((round, index) => {
    return { laps: rules[index]?.laps ?? Number(round.laps.value), lighting: round.lighting.value, weather: round.weather.value }
  }), rounds.length)
  if (!settings) throw new Error('Invalid race conditions.')
  const tracks = await Promise.all(rounds.map(readTrack))
  if (new TextEncoder().encode(JSON.stringify({ tracks, roundSettings: settings })).length > MAX_DRAFT_BYTES)
    throw new Error('The combined track exports exceed 1.5 MB.')
  return { tracks, roundSettings: [...settings], roundTimers: rules.map(rule => rule?.seconds ?? null) }
}

async function snapshotRound(round: Round): Promise<CupRoundCopy> {
  const rules = driftRules(round)
  const settings = decodeCupRoundSettings([{ laps: rules?.laps ?? Number(round.laps.value),
    lighting: round.lighting.value, weather: round.weather.value }], 1)?.[0]
  if (!settings) throw new Error('Invalid Cup round settings.')
  if (!hasTrack(round)) return { settings, track: null, timer: null }
  const track = await recoverableTrack(round)
  return track === undefined ? { settings, track: null, timer: null, incomplete: true }
    : { settings, track, timer: rules?.seconds ?? null }
}

function readRecoveryTrack(round: Round) {
  const file = round.file.files?.[0]
  if (!file) return readTrack(round)
  const content = recoveryFiles.get(file)
  if (content !== undefined) return content
  const pending = readTrack(round).catch((error: unknown) => { recoveryFiles.delete(file); throw error })
  recoveryFiles.set(file, pending)
  return pending
}

async function recoverableTrack(round: Round) {
  try {
    const content = await readRecoveryTrack(round)
    if (round.recoveryCheck?.content !== content)
      round.recoveryCheck = { content, valid: decodeRecoveryTrack(content).then(Boolean) }
    if (await round.recoveryCheck.valid) return content
  } catch { return undefined }
}

function recoveredRound(copy: RecoveredCupDraft['rounds'][number], changed: () => void, request: CupTrackRequest) {
  const round = createRound(changed, request, copy.settings)
  if (copy.track && copy.name) round.recovered = { content: copy.track, name: copy.name, timer: copy.timer }
  return round
}

export function createCupRoundEditor(changed: () => void, request: CupTrackRequest) {
  let rounds = Array.from({ length: 3 }, () => createRound(changed, request))
  let busy = false
  const root = element('div', 'admin-cup-lineup')
  const count = element('p', 'admin-muted')
  const list = element('div', 'admin-cup-round-list')
  const add = button('+ Add round', 'admin-cup-add-round', () => {
    if (busy || rounds.length >= MAX_CUP_ROUNDS) return
    rounds.push(createRound(changed, request))
    update()
  }, 'tf-menu-action')
  const status = element('p', 'admin-muted')
  const clear = button('Start a new lineup', 'admin-cup-clear-reused', () => reset(), 'tf-menu-action')
  root.append(count, status, list, add, clear)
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
    count.textContent = `${rounds.length} of ${MAX_CUP_ROUNDS} rounds · Match any target for 500 Cup points.`
    list.replaceChildren(...rounds.map((round, index) => renderRound(round, index, { busy, count: rounds.length, move, remove })))
    add.disabled = busy || rounds.length >= MAX_CUP_ROUNDS
    clear.disabled = busy
    clear.hidden = !rounds.some(round => round.frozen !== undefined)
  }
  function reset() {
    for (const round of rounds) round.picker.dispose()
    rounds = Array.from({ length: 3 }, () => createRound(changed, request))
    status.textContent = ''
    update()
  }
  function loadFrozen(exports: readonly string[], names: readonly string[], settings?: readonly CupRoundSettings[], calibration?: MixedCupCalibration) {
    for (const round of rounds) round.picker.dispose()
    rounds = exports.map((frozen, index) => Object.assign(createRound(changed, request, settings?.[index]),
      { frozen, timer: cupDriftSeconds(calibration, index), name: names[index] ?? 'Frozen track' }))
    status.textContent = `Reusing frozen rounds: ${names.join(' · ')}${settings ? '' : '. Review race conditions: legacy rounds used their original track lighting.'}`
    update()
  }
  function restoreCopy(copy: RecoveredCupDraft['rounds']) {
    for (const round of rounds) round.picker.dispose()
    rounds = copy.map(item => recoveredRound(item, changed, request))
    status.textContent = copy.some(item => item.incomplete) ? 'Reselect any track that could not be included in the device copy.' : ''
    render()
  }
  render()
  return { root, validate: () => validateRounds(rounds), read: () => readRounds(rounds), loadFrozen, reset, restoreCopy,
    snapshot: () => Promise.all(rounds.map(snapshotRound)),
    hasFrozen: () => rounds.some(round => round.frozen !== undefined),
    setBusy(value: boolean) { busy = value; render() } }
}
