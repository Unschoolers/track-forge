import { CAR_IDS } from '@/domain/carId'
import { CAR_SPECS } from '@/domain/config'
import { VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { button, createUiSurface, element } from '@/ui/dom'

type Request = (body?: Record<string, unknown>) => Promise<unknown>
interface Summary {
  id: string
  definition: { title: string; date: string; id: string; car: string; extraReward?: { skinId: string; topRank: number } }
  tracks: { name: string; revision: string }[]
}
export function decodeCupSummary(value: unknown): Summary {
  if (!value || typeof value !== 'object') throw new Error('Invalid draft response.')
  const row = value as Partial<Summary>
  if (typeof row.id !== 'string' || !/^[a-f0-9]{64}$/.test(row.id) || !row.definition ||
      typeof row.definition.title !== 'string' || typeof row.definition.date !== 'string' ||
      typeof row.definition.id !== 'string' || typeof row.definition.car !== 'string' ||
      !Array.isArray(row.tracks) || row.tracks.length !== 3 ||
      row.tracks.some(track => typeof track?.name !== 'string' || typeof track?.revision !== 'string')) throw new Error('Invalid draft response.')
  return { id: row.id, definition: row.definition, tracks: row.tracks }
}
function field(label: string, control: HTMLElement) {
  const wrapper = element('label', 'admin-announcement-field', label)
  wrapper.append(control)
  return wrapper
}
function option(label: string, value: string) {
  const node = element('option', '', label)
  node.value = value
  return node
}
function draftDetails(row: Summary) {
  const detail = createUiSurface('section', 'admin-case', 'dense')
  const date = new Date(row.definition.date + 'T00:00:00Z')
  detail.append(element('h3', '', row.definition.title),
    element('p', 'admin-muted', 'Private draft · ' + row.definition.car + ' · ' + row.definition.date + ' 00:00 UTC'),
    element('p', '', 'Local start: ' + date.toLocaleString()),
    element('p', '', 'Standard ranked card and podium rewards' + (row.definition.extraReward ? ' · Top ' + row.definition.extraReward.topRank + ': ' + row.definition.extraReward.skinId : '')))
  const list = element('ol')
  for (const track of row.tracks) list.append(element('li', '', track.name))
  detail.append(list, element('p', 'admin-muted', 'Revision ' + row.id.slice(0, 12)))
  return detail
}
export function createCupDraftPanel(request: Request, current: () => boolean) {
  const panel = element('div', 'admin-list')
  const form = createUiSurface('section', 'admin-case', 'dense')
  const title = element('input', 'admin-announcement-input')
  title.maxLength = 80
  const eventId = element('input', 'admin-announcement-input')
  eventId.maxLength = 64
  const date = element('input', 'admin-announcement-input')
  date.type = 'date'
  const car = element('select', 'admin-announcement-input')
  car.append(...CAR_IDS.map(id => option(CAR_SPECS[id].name, id)))
  const skin = element('select', 'admin-announcement-input')
  const rank = element('select', 'admin-announcement-input')
  rank.append(...[1, 2, 3].map(value => option('Top ' + value, String(value))))
  const files = Array.from({ length: 3 }, () => {
    const input = element('input', 'admin-announcement-input')
    input.type = 'file'
    input.accept = '.json,.trackforge'
    return input
  })
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const review = element('div')
  const history = element('div', 'admin-list')
  const schedule = element('div', 'admin-list')
  let busy = false
  let prepared: { row: Summary; draft: Record<string, unknown> } | undefined
  function resetReview() { prepared = undefined; review.replaceChildren(); save.hidden = true }
  function updateSkins() {
    skin.replaceChildren(option('No extra skin', ''), ...Object.entries(VEHICLE_SKINS)
      .filter(([, definition]) => definition.car === car.value).map(([id, definition]) => option(definition.label, id)))
    rank.disabled = !skin.value
  }
  const controls = [title, eventId, date, car, skin, rank, ...files]
  const preview = button('Validate and review', 'admin-cup-preview', () => { void validateDraft() }, 'tf-menu-action')
  const save = button('Confirm & save private draft', 'admin-cup-save', () => { void saveDraft() }, 'tf-menu-action tf-menu-action--primary')
  save.hidden = true
  for (const control of controls) control.addEventListener('change', resetReview)
  for (const control of [title, eventId]) control.addEventListener('input', resetReview)
  car.addEventListener('change', updateSkins)
  skin.addEventListener('change', () => { rank.disabled = !skin.value })
  updateSkins()
  form.append(element('h2', '', 'Create a Cup draft'),
    field('Cup title', title), field('Unique event ID (lowercase, hyphens)', eventId),
    field('Start date (Monday UTC)', date), field('Featured vehicle', car),
    ...files.map((file, index) => field('Round ' + (index + 1) + ' · Track Forge export', file)),
    field('Extra podium skin', skin), field('Podium placement', rank), preview, review, save)
  panel.append(element('p', 'admin-muted', 'Private staging. No player can see or race these drafts. Publishing is not enabled until the game supports private testing and versioned Cups.'),
    status, form, element('h2', '', 'Draft schedule'), schedule, element('h2', '', 'Saved private drafts'), history)
  function setBusy(value: boolean) {
    busy = value
    for (const control of controls) control.disabled = value
    rank.disabled = value || !skin.value
    preview.disabled = save.disabled = value
    for (const control of history.querySelectorAll('button')) control.disabled = value
  }
  async function run(work: () => Promise<void>) {
    if (busy || !current()) return
    setBusy(true)
    try { await work() }
    catch (error) { if (current()) status.textContent = error instanceof Error ? error.message : 'Draft operation failed.' }
    finally { setBusy(false) }
  }
  async function validateDraft() {
    resetReview()
    await run(async () => {
      const selected = files.map(file => file.files?.[0])
      if (selected.some(file => !file)) throw new Error('Choose three exported tracks.')
      if (selected.reduce((sum, file) => sum + (file?.size ?? 0), 0) > 1_500_000) throw new Error('The combined files exceed 1.5 MB.')
      const tracks = await Promise.all(selected.map(file => {
        if (!file) throw new Error('Missing track.')
        return file.text()
      }))
      const draft = { title: title.value, eventId: eventId.value, date: date.value, car: car.value, tracks,
        ...(skin.value ? { extraReward: { skinId: skin.value, topRank: Number(rank.value) } } : {}) }
      const row = decodeCupSummary(await request({ action: 'preview', draft }))
      if (!current()) return
      prepared = { row, draft }
      review.replaceChildren(draftDetails(row), element('p', 'admin-muted', 'Track readiness validated. Actual test races have not been completed.'))
      save.hidden = false
      status.textContent = 'Review the exact schedule, track order and rewards before saving.'
    })
  }
  async function saveDraft() {
    const next = prepared
    if (!next || busy || !current() || !window.confirm('Save this private Cup draft: ' + next.row.definition.title + '? No player will see it.')) return
    await run(async () => {
      await request({ action: 'save', draft: next.draft, confirmed: next.row.id })
      if (!current()) return
      resetReview()
      status.textContent = 'Private draft saved.'
      await load()
    })
  }
  function download(content: string, name: string) {
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
    const link = element('a')
    link.href = url
    link.download = name
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  function showDraft(row: Summary) {
    const detail = draftDetails(row)
    const actions = element('div', 'admin-actions')
    for (const [index, track] of row.tracks.entries()) {
      actions.append(button('Download round ' + (index + 1), 'admin-cup-download-' + index, () => { void run(async () => {
        const value = await request({ action: 'open', id: row.id }) as { files?: unknown }
        if (!current()) return
        if (!Array.isArray(value.files) || typeof value.files[index] !== 'string') throw new Error('Missing frozen track export.')
        download(value.files[index], 'round-' + (index + 1) + '-' + track.revision.slice(0, 12) + '.trackforge.json')
      }) }, 'tf-menu-action'))
    }
    actions.append(button('Download ordered practice set', 'admin-cup-practice', () => { void run(async () => {
      const value = await request({ action: 'open', id: row.id }) as { files?: unknown }
      if (!current()) return
      if (!Array.isArray(value.files) || value.files.length !== 3 || value.files.some(file => typeof file !== 'string'))
        throw new Error('Missing frozen track exports.')
      for (const [index, track] of row.tracks.entries()) {
        const content = value.files[index]
        if (typeof content !== 'string') throw new Error('Missing frozen track export for round ' + (index + 1) + '.')
        download(content, 'round-' + (index + 1) + '-' + track.revision.slice(0, 12) + '.trackforge.json')
      }
      status.textContent = 'Download requests sent in Cup order. If your browser blocks multiple downloads, use the individual round buttons above. Practice each round manually; no completion is recorded.'
    }) }, 'tf-menu-action'))
    actions.append(button('Delete draft', 'admin-cup-delete', () => {
      if (busy || !current() || !window.confirm('Permanently delete private draft ' + row.definition.title + '?')) return
      void run(async () => {
        await request({ action: 'delete', id: row.id, confirmed: row.id })
        if (current()) { status.textContent = 'Draft deleted.'; await load() }
      })
    }, 'tf-menu-action button-danger'))
    detail.append(actions)
    return detail
  }
  async function load() {
    const result = await request() as { items?: unknown }
    if (!current()) return
    if (!Array.isArray(result.items)) throw new Error('Invalid draft list.')
    const items = result.items.map(decodeCupSummary)
    history.replaceChildren(...items.map(showDraft))
    const scheduled = [...items].sort((a, b) => a.definition.date.localeCompare(b.definition.date) || a.definition.title.localeCompare(b.definition.title))
    schedule.replaceChildren(...scheduled.map(row => {
      const slot = createUiSurface('article', 'admin-case', 'dense')
      slot.dataset.date = row.definition.date
      slot.append(element('time', 'admin-muted', row.definition.date + ' · Monday UTC'),
        element('h3', '', row.definition.title),
        element('p', '', 'Track readiness: 3 frozen exports validated · practice: not recorded'),
        element('p', 'admin-muted', row.tracks.map((track, index) => (index + 1) + '. ' + track.name).join(' → ')))
      return slot
    }))
    if (!scheduled.length) schedule.append(element('p', 'admin-empty', 'No scheduled drafts.'))
    if (!items.length) history.append(element('p', 'admin-empty', 'No saved drafts.'))
  }
  return { element: panel, refresh: () => run(load) }
}
