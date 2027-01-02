// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { expect, it, vi } from 'vitest'
import { createCupDraftPanel } from '@/ui/admin/cupDraftPanel'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { raceLineup, RACE_FILE_INPUT, useRaceCalibrationWorker } from '../fixtures/cupCalibrationWorker'

useRaceCalibrationWorker()

it('starts private and never exposes a publish action; rejects deletion without confirmation', async () => {
  const id = 'a'.repeat(64)
  const row = { id, definition: { title: 'Winter Cup', id: 'winter', date: '2027-01-04', car: 'green' },
    tracks: ['one', 'two', 'three'].map(name => ({ name, revision: id })) }
  const request = vi.fn(async () => ({ items: [row] }))
  const confirmation = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(false)
  try {
    const panel = createCupDraftPanel(request, () => true)
    await panel.refresh()
    expect(panel.element.textContent).toContain('Winter Cup')
    expect(panel.element.textContent).toContain('PRIVATE DRAFT')
    expect(panel.element.textContent).toContain('Create a Cup')
    expect(panel.element.querySelector('.admin-cup-draft')).not.toBeNull()
    expect(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-save"]')?.hidden).toBe(true)
    expect(panel.element.querySelector('[data-action="admin-cup-publish"]')).toBeNull()
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-delete"]')?.click()
    expect(confirmation).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledOnce()
  } finally { confirmation.mockRestore() }
})

it('shows drafts in schedule order and keeps individual exports separate from in-game practice', async () => {
  const id = 'b'.repeat(64)
  const tracks = ['one', 'two', 'three'].map((name, index) => ({ name, revision: String(index + 1).repeat(64) }))
  const row = (date: string, title: string) => ({ id: id, definition: { title, id: title.toLowerCase(), date, car: 'green' }, tracks })
  const request = vi.fn(async (body?: Record<string, unknown>) => body?.action === 'open'
    ? { files: ['track-one', 'track-two', 'track-three'] }
    : { items: [row('2027-02-01', 'Later Cup'), row('2027-01-04', 'Earlier Cup')] })
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:practice')
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  try {
    const panel = createCupDraftPanel(request, () => true)
    await panel.refresh()
    const dates = [...panel.element.querySelectorAll<HTMLElement>('[data-date]')].map(slot => slot.dataset.date)
    expect(dates).toEqual(['2027-01-04', '2027-02-01'])
    expect(panel.element.textContent).toContain('3 frozen exports validated · certification: not checked')
    const rounds = [...panel.element.querySelectorAll('.admin-cup-track-order li')]
    expect(rounds.map(round => [...round.children].map(child => child.textContent).join(' '))).toEqual([
      'ROUND 1 one', 'ROUND 2 two', 'ROUND 3 three', 'ROUND 1 one', 'ROUND 2 two', 'ROUND 3 three',
    ])
    expect(panel.element.querySelector('[data-action="admin-cup-practice"]')).toBeNull()
    expect(panel.element.textContent).toContain('No track downloads or imports are needed.')
    expect(panel.element.querySelector('[data-action="admin-cup-copy-practice-id"]')).toBeNull()
    expect(panel.element.textContent).toContain('Championship → Cup testing')
    for (let index = 0; index < 3; index++) {
      panel.element.querySelector<HTMLButtonElement>(`[data-action="admin-cup-download-${index}"]`)?.click()
      await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(index + 1))
      await vi.waitFor(() => expect(panel.element.querySelector<HTMLButtonElement>(`[data-action="admin-cup-download-${index}"]`)?.disabled).toBe(false))
    }
    expect(request).toHaveBeenCalledWith({ action: 'open', id })
    expect(panel.element.querySelectorAll('[data-action^="admin-cup-download-"]')).toHaveLength(6)
    expect(click.mock.instances.map(anchor => (anchor as HTMLAnchorElement).download)).toEqual([
      'round-1-111111111111.trackforge.json', 'round-2-222222222222.trackforge.json', 'round-3-333333333333.trackforge.json',
    ])
  } finally { createUrl.mockRestore(); click.mockRestore() }
})

it('updates artwork and invalidates a reviewed draft when the featured car changes', async () => {
  const id = 'a'.repeat(64)
  const request = vi.fn().mockResolvedValue({
    id, definition: { title: 'Sprint', date: '2027-01-04', id: 'sprint', car: 'blue', ...raceLineup(3) },
    tracks: ['A', 'B', 'C'].map(name => ({ name, revision: id })),
  })
  const { element } = createCupDraftPanel(request, () => true)
  const car = element.querySelector('select')
  const image = element.querySelector('img')
  const save = element.querySelector<HTMLButtonElement>('[data-action="admin-cup-save"]')
  if (!car || !image || !save) throw new Error('Missing draft controls')
  const original = image.src
  for (const field of element.querySelectorAll(RACE_FILE_INPUT)) {
    Object.defineProperty(field, 'files', { value: [{ size: 2, text: async () => '{}' }] })
  }
  element.querySelector<HTMLButtonElement>('[data-action="admin-cup-preview"]')?.click()
  await vi.waitFor(() => expect(save.hidden).toBe(false))
  car.value = 'red'
  car.dispatchEvent(new Event('change'))
  expect(image.src).not.toBe(original)
  expect(save.hidden).toBe(true)
  expect(element.querySelector('.admin-cup-review')?.childElementCount).toBe(0)
  expect(element.querySelector('[aria-label="Cup Studio status"]')?.textContent).toBe('')
  expect(request).toHaveBeenCalledTimes(1)
})

it('explains included Legendary rewards independently of the optional body skin catalog', () => {
  const panel = createCupDraftPanel(vi.fn(), () => true)
  const selects = panel.element.querySelectorAll('select')
  const car = selects[0], skin = panel.element.querySelector<HTMLSelectElement>('[aria-label="Optional extra vehicle skin"]')
  if (!car || !skin) throw new Error('Missing reward controls')
  car.value = 'green'
  car.dispatchEvent(new Event('change'))
  expect(panel.element.textContent).toContain('Top 3 Legendary cards')
  expect(panel.element.textContent).toContain('Optional body skin from the registered vehicle catalog.')
  expect(skin.disabled).toBe(false)
  expect(skin.textContent).toContain('Monster Truck 1980')
  car.value = 'blue'
  car.dispatchEvent(new Event('change'))
  expect(skin.disabled).toBe(true)
  expect(panel.element.textContent).toContain('Legendary racer rewards are already included.')
  expect(panel.element.querySelector('.admin-cup-legendary-preview')?.getAttribute('src')).toContain('s1-blue-legendary.webp')
  expect(panel.element.textContent).not.toContain('podium avatars')
  car.value = 'yellow'
  car.dispatchEvent(new Event('change'))
  expect(skin.disabled).toBe(false)
  expect(skin.textContent).toContain('Vintage 1920')
})

it('reuses the exact saved track exports when changing the featured vehicle', async () => {
  const id = 'a'.repeat(64)
  const row = { id, definition: { title: 'Green Monster', id: 'green-monster', date: '2026-12-21', car: 'green' },
    tracks: ['A', 'B', 'C'].map((name, index) => ({ name, revision: String(index + 1).repeat(64) })) }
  const files = ['track-one', 'track-two', 'track-three']
  const request = vi.fn(async (body?: Record<string, unknown>) => {
    if (body?.action === 'open') return { ...row, files }
    if (body?.action === 'preview') return { ...row, id: 'b'.repeat(64), definition: { ...row.definition, car: 'red', ...raceLineup(3) } }
    return { items: [row] }
  })
  const panel = createCupDraftPanel(request, () => true)
  await panel.refresh()
  panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-reuse-draft"]')?.click()
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Reusing frozen rounds: A · B · C'))
  const car = panel.element.querySelector('select')
  if (!car) throw new Error('Missing featured car selector.')
  car.value = 'red'
  car.dispatchEvent(new Event('change'))
  panel.element.querySelector<HTMLButtonElement>('[data-action="admin-cup-preview"]')?.click()
  await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ action: 'preview', draft: {
    title: 'Green Monster', eventId: 'green-monster', date: '2026-12-21', car: 'red', tracks: files, ...raceLineup(3),
  } }))
  expect(panel.element.querySelector<HTMLButtonElement>('[data-action=admin-cup-save]')?.hidden).toBe(false)
  expect(panel.element.querySelector('.admin-cup-review')?.textContent).toContain('00:12.000')
})

it('guides creation through sequential steps and preserves inputs on Back', () => {
  const { element } = createCupDraftPanel(vi.fn(), () => true)
  const next = element.querySelector<HTMLButtonElement>('[data-action="admin-cup-next"]')
  const back = element.querySelector<HTMLButtonElement>('[data-action="admin-cup-back"]')
  const panels = [...element.querySelectorAll<HTMLElement>('.admin-cup-wizard-step')]
  if (!next || !back) throw new Error('Missing wizard navigation')
  expect(panels.map(panel => panel.hidden)).toEqual([false, true, true, true])
  next.click()
  expect(element.querySelector('[role=alert]')?.textContent).toContain('Enter a Cup title')
  const inputs = panels[0]?.querySelectorAll('input')
  if (!inputs?.[0] || !inputs[1] || !inputs[2]) throw new Error('Missing event fields')
  inputs[0].value = 'Winter Sprint'
  inputs[0].dispatchEvent(new Event('input'))
  inputs[2].value = '2027-01-04'
  inputs[2].dispatchEvent(new Event('change'))
  expect(inputs[1].value).toMatch(/^winter-sprint-2027-01-04-[a-f0-9]{16}$/)
  next.click()
  expect(panels.map(panel => panel.hidden)).toEqual([true, false, true, true])
  next.click()
  expect(element.querySelector('[role=alert]')?.textContent).toContain('Choose a track export')
  back.click()
  expect(inputs[0].value).toBe('Winter Sprint')
  expect(panels[0]?.hidden).toBe(false)
})

it('reorders selected track exports through the same immutable lineup rule as custom Cups', async () => {
  const id = 'a'.repeat(64)
  const request = vi.fn().mockResolvedValue({ id, definition: { title: 'Sprint', date: '2027-01-04', id: 'sprint', car: 'blue', ...raceLineup(3) },
    tracks: ['B', 'A', 'C'].map(name => ({ name, revision: id })) })
  const { element } = createCupDraftPanel(request, () => true)
  const files = [...element.querySelectorAll(RACE_FILE_INPUT)]
  for (const [index, file] of files.entries()) {
    Object.defineProperty(file, 'files', { value: [{ size: 2, text: async () => String(index) }] })
  }
  element.querySelector<HTMLButtonElement>('[data-action="admin-cup-round-down-0"]')?.click()
  expect([...element.querySelectorAll(RACE_FILE_INPUT)]).toEqual([files[1], files[0], files[2]])
  element.querySelector<HTMLButtonElement>('[data-action="admin-cup-preview"]')?.click()
  await vi.waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({
    action: 'preview', draft: expect.objectContaining({ tracks: ['1', '0', '2'] }),
  })))
})

it('adds and removes rounds while keeping individual settings attached to reordered tracks', async () => {
  const request = vi.fn().mockResolvedValue({ id: 'a'.repeat(64), definition: { title: 'Sprint', date: '2027-01-04', id: 'sprint', car: 'blue', ...raceLineup(2),
    roundSettings: [{ laps: 1, lighting: 'day', weather: 'clear' }, { laps: 5, lighting: 'night', weather: 'snowstorm' }] },
    tracks: ['B', 'A'].map(name => ({ name, revision: 'a'.repeat(64) })) })
  const { element } = createCupDraftPanel(request, () => true)
  element.querySelector<HTMLButtonElement>('[data-action="admin-cup-add-round"]')?.click()
  expect(element.querySelectorAll('.admin-cup-round-card')).toHaveLength(4)
  element.querySelector<HTMLButtonElement>('[data-action="admin-cup-round-remove-3"]')?.click()
  element.querySelector<HTMLButtonElement>('[data-action="admin-cup-round-remove-2"]')?.click()
  const cards = [...element.querySelectorAll('.admin-cup-round-card')]
  expect(cards).toHaveLength(2)
  for (const [index, card] of cards.entries()) {
    const file = card.querySelector(RACE_FILE_INPUT)
    if (!file) throw new Error('Missing track input')
    Object.defineProperty(file, 'files', { value: [{ size: 2, text: async () => String(index) }] })
  }
  const first = cards[0]
  if (!first) throw new Error('Missing first round')
  const laps = first.querySelector<HTMLSelectElement>('[aria-label="Laps"]')
  const lighting = first.querySelector<HTMLSelectElement>('[aria-label="Lighting"]')
  const weather = first.querySelector<HTMLSelectElement>('[aria-label="Weather"]')
  if (!laps || !lighting || !weather) throw new Error('Missing race conditions')
  expect(Array.from(laps.options, option => option.value)).toEqual(['1', '2', '3', '4', '5'])
  laps.value = '5'; lighting.value = 'night'; weather.value = 'snowstorm'
  element.querySelector<HTMLButtonElement>('[data-action="admin-cup-round-down-0"]')?.click()
  element.querySelector<HTMLButtonElement>('[data-action="admin-cup-preview"]')?.click()
  await vi.waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({ action: 'preview', draft: expect.objectContaining({
    tracks: ['1', '0'], roundSettings: [{ laps: 1, lighting: 'day', weather: 'clear' }, { laps: 5, lighting: 'night', weather: 'snowstorm' }],
  }) })))
})

it('keeps certification readiness and optional legacy practice status independent', async () => {
  const id = 'a'.repeat(64)
  const snapshot = weeklyCup(WEEKLY_CUP_START)
  const row = { id, definition: { title: 'Winter Cup', id: 'winter', date: '2027-01-04', car: 'green' },
    tracks: ['one', 'two', 'three'].map(name => ({ name, revision: id })) }
  const request = vi.fn(async (body?: Record<string, unknown>) => {
    if (body?.action === 'publication-preview') return { draftId: id, configuration: {
      schemaVersion: 1, source: 'published', revision: 'b'.repeat(64), snapshot },
      target: { status: 'future' }, practiceRequired: true, publicationAvailable: false }
    if (body?.action === 'practice-receipt') return { receipt: { draftId: id, recordedAt: 1 } }
    return { items: [row] }
  })
  const panel = createCupDraftPanel(request, () => true)
  await panel.refresh()
  const root = panel.element
  const preflight = root.querySelector<HTMLButtonElement>('[data-action="admin-cup-preflight"]')
  const legacy = root.querySelector<HTMLButtonElement>('[data-action="admin-cup-practice-receipt"]')
  if (!preflight || !legacy) throw new Error('Missing readiness controls.')
  preflight.click()
  await vi.waitFor(() => expect(root.textContent).toContain('3 frozen exports validated · certification: see preflight below'))
  await vi.waitFor(() => expect(legacy.disabled).toBe(false))
  legacy.click()
  await vi.waitFor(() => expect(root.textContent).toContain('Legacy practice: recorded'))
  expect(root.textContent).toContain('3 frozen exports validated · certification: see preflight below')
  expect(root.textContent).toContain('Server certification')
  await vi.waitFor(() => expect(preflight.disabled).toBe(false))
  preflight.click()
  await vi.waitFor(() => expect(preflight.disabled).toBe(false))
  expect(root.textContent).toContain('Legacy practice: recorded')
  expect(root.textContent).toContain('3 frozen exports validated · certification: see preflight below')
})

it('copies draft metadata with explicit confirmation and refreshes the saved drafts', async () => {
  const id = 'a'.repeat(64)
  const row = { id, definition: { title: 'Winter Cup', id: 'winter', date: '2027-01-04', car: 'green' },
    tracks: ['one', 'two', 'three'].map(name => ({ name, revision: id })) }
  const next = { ...row, id: 'b'.repeat(64), definition: { ...row.definition, title: 'Winter Sprint', date: '2027-01-11' } }
  const request = vi.fn(async (body?: Record<string, unknown>) => body?.action === 'edit-draft-metadata' ? next : { items: [row] })
  const confirmation = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  try {
    const panel = createCupDraftPanel(request, () => true)
    await panel.refresh()
    const card = panel.element.querySelector('.admin-cup-draft')
    const title = card?.querySelector<HTMLInputElement>('input:not([type=date])')
    const date = card?.querySelector<HTMLInputElement>('input[type=date]')
    if (!title || !date) throw new Error('Missing metadata controls.')
    title.value = next.definition.title
    date.value = next.definition.date
    card?.querySelector<HTMLButtonElement>('[data-action="admin-cup-save-metadata"]')?.click()
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ action: 'edit-draft-metadata', id, confirmed: id,
      title: next.definition.title, date: next.definition.date }))
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Private draft copy saved.'))
    expect(confirmation).toHaveBeenCalledOnce()
  } finally { confirmation.mockRestore() }
})

it('opens on the schedule when a calendar is available and keeps creation one tap away', () => {
  const panel = createCupDraftPanel(vi.fn(), () => true, vi.fn()).element
  expect(panel.querySelector('[aria-pressed="true"]')?.textContent).toBe('Schedule')
  panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-view-0"]')?.click()
  expect(panel.querySelector('[aria-pressed="true"]')?.textContent).toBe('Create Cup')
})

it('opens Drift Studio without moving the existing saved drafts destination', () => {
  const studio = createCupDraftPanel(vi.fn(), () => true, vi.fn())
  const { element: panel } = studio
  const openDrift = panel.querySelector<HTMLButtonElement>('[data-action="admin-cup-view-3"]')
  expect(panel.querySelector('.admin-drift-studio')).toBeNull()
  openDrift?.click()
  const file = panel.querySelector('.admin-drift-studio input[type=file]')
  expect(file).not.toBeNull()
  expect(panel.querySelector('[aria-pressed="true"]')?.textContent).toBe('Drift Studio')
  expect(file?.closest('[hidden]')).toBeNull()
  studio.showView('drafts')
  expect(panel.querySelector('[aria-pressed="true"]')?.textContent).toBe('Saved drafts')
  expect(file?.closest('[hidden]')).not.toBeNull()
  openDrift?.click()
  expect(panel.querySelector('.admin-drift-studio input[type=file]')).toBe(file)
  expect(panel.querySelectorAll('.admin-drift-studio')).toHaveLength(1)
})

it('offers published racers independently of the vehicle and previews the Common card', async () => {
  const revision = 'a'.repeat(64)
  const racer = { definition: { id: 'nova', label: 'Nova', avatar: { car: 'blue' as const, rarity: 'Common' as const }, cards: { Common: { id: 'nova-card', revision } },
    scenes: { Common: { background: 'hearth' as const, framing: { x: 0.2, y: -0.25, scale: 1.3 } } } }, revision, state: 'published' as const, updatedAt: 1 }
  const older = { ...racer, revision: 'b'.repeat(64), updatedAt: 0 }
  const client = { listRacers: vi.fn().mockResolvedValue([older, racer, { ...racer, definition: { ...racer.definition, id: 'draft' }, state: 'draft' }]),
    readAsset: vi.fn().mockResolvedValue({ state: 'draft', content: { kind: 'racer-card', car: 'blue', rarity: 'Common', artwork: { type: 'upload', dataUrl: 'data:image/png;base64,AA==' } } }) }
  const panel = createCupDraftPanel(vi.fn().mockResolvedValue({ items: [] }), () => true, undefined, undefined, { racerClient: client })
  await panel.refresh()
  const select = [...panel.element.querySelectorAll('select')].find(item => [...item.options].some(option => option.value === `nova:${revision}`))
  if (!select) throw new Error('Missing racer selector')
  expect([...select.options].map(option => option.value)).toEqual(['', `nova:${revision}`, `nova:${older.revision}`])
  select.value = `nova:${revision}`
  select.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(panel.element.querySelector<HTMLImageElement>('img[alt="Nova Common racer card"]')?.hidden).toBe(false))
  expect(client.readAsset).toHaveBeenCalledWith(racer.definition.cards.Common)
  expect(panel.element.querySelector('img[alt="Nova avatar"]')?.getAttribute('src')).toBeTruthy()
  const face = panel.element.querySelector<HTMLElement>('.admin-cup-racer-preview .racer-reveal-front')
  expect(face?.dataset.cupBackground).toBe('custom')
  expect(face?.style.getPropertyValue('--card-background')).toContain('hearth')
  expect(face?.style.getPropertyValue('--driver-x')).toBe('20%')
  expect(face?.style.getPropertyValue('--driver-y')).toBe('-25%')
  expect(face?.style.getPropertyValue('--driver-scale')).toBe('1.3')
})

it('previews bundled Common card and its Common avatar variant without requesting remote card art', async () => {
  const revision = 'c'.repeat(64)
  const racer = { definition: { id: 'spark', label: 'Spark', avatar: { car: 'blue' as const, rarity: 'Common' as const },
    avatarVariants: { Common: { car: 'red' as const, rarity: 'Legendary' as const } },
    cards: { Common: { car: 'green' as const, rarity: 'Legendary' as const } },
    scenes: { Common: { background: 'circuit' as const, framing: { x: -0.1, y: 0.1, scale: 1.1 } } } }, revision, state: 'published' as const, updatedAt: 1 }
  const client = { listRacers: vi.fn().mockResolvedValue([racer]), readAsset: vi.fn() }
  const panel = createCupDraftPanel(vi.fn().mockResolvedValue({ items: [] }), () => true, undefined, undefined, { racerClient: client })
  await panel.refresh()
  const select = panel.element.querySelector<HTMLSelectElement>('[aria-label="Racer reward"]')
  if (!select) throw new Error('Missing racer selector')
  const defaultPreview = panel.element.querySelector<HTMLImageElement>('.admin-cup-legendary-preview')
  expect(defaultPreview?.hidden).toBe(false)
  select.value = `spark:${revision}`
  select.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(panel.element.querySelector('img[alt="Spark Common racer card"]')).not.toBeNull())
  const { racerArtwork, racerPortrait } = await import('@/presentation/racerArtwork')
  expect(panel.element.querySelector<HTMLImageElement>('img[alt="Spark Common racer card"]')?.getAttribute('src')).toBe(racerArtwork('green', 'Legendary'))
  expect(panel.element.querySelector<HTMLImageElement>('img[alt="Spark avatar"]')?.getAttribute('src')).toBe(racerPortrait('red', 'Legendary'))
  const face = panel.element.querySelector<HTMLElement>('.admin-cup-racer-preview .racer-reveal-front')
  expect(face?.dataset.cupBackground).toBe('circuit')
  expect(face?.style.getPropertyValue('--driver-x')).toBe('-10%')
  expect(face?.style.getPropertyValue('--driver-scale')).toBe('1.1')
  expect(client.readAsset).not.toHaveBeenCalled()
  select.value = ''
  select.dispatchEvent(new Event('change'))
  expect(defaultPreview?.hidden).toBe(false)
  expect(panel.element.querySelector<HTMLElement>('.admin-cup-racer-preview')?.hidden).toBe(true)
})

it('launches verification only after the confirmed draft is saved and opens its immutable exports', async () => {
  const id = 'a'.repeat(64)
  const row = { id, definition: { title: 'Sprint', date: '2027-01-04', id: 'sprint', car: 'blue', ...raceLineup(2) },
    tracks: ['A', 'B'].map(name => ({ name, revision: id })) }
  const request = vi.fn(async (body?: Record<string, unknown>) => {
    if (body?.action === 'preview' || body?.action === 'save') return row
    if (body?.action === 'open') return { ...row, files: ['one', 'two'] }
    if (body?.action === 'publication-preview') throw new Error('Server unavailable')
    return { items: [row] }
  })
  const panel = createCupDraftPanel(request, () => true)
  const confirmation = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  try {
    panel.element.querySelector<HTMLButtonElement>('[data-action=admin-cup-round-remove-2]')?.click()
    for (const field of panel.element.querySelectorAll(RACE_FILE_INPUT)) {
      Object.defineProperty(field, 'files', { value: [{ size: 2, text: async () => '{}' }] })
    }
    const save = panel.element.querySelector<HTMLButtonElement>('[data-action=admin-cup-save]')
    panel.element.querySelector<HTMLButtonElement>('[data-action=admin-cup-preview]')?.click()
    await vi.waitFor(() => expect(save?.hidden).toBe(false))
    expect(request).toHaveBeenCalledOnce()
    save?.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Server unavailable'))
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ action: 'save', confirmed: id }))
    expect(request).toHaveBeenCalledWith({ action: 'publication-preview', id })
    expect(request).toHaveBeenCalledWith({ action: 'open', id })
    expect(panel.element.querySelector('[data-action=admin-cup-publish]')).toBeNull()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Verify and optimize'))
  } finally { panel.dispose(); confirmation.mockRestore() }
})
