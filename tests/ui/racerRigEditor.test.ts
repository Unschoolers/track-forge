// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRacerRigEditor } from '@/ui/admin/contentStudio/racerRigEditor'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'
import { defaultRigProfile, loadRigProfile, rigLandmarks } from '@/presentation/racerMotion/rigEditing'

const animation = vi.hoisted(() => ({ play: vi.fn(), stop: vi.fn(), tap: vi.fn(), intensity: vi.fn() }))
vi.mock('@/ui/admin/contentStudio/racerRigPreview', () => ({ createRigPreview: () => animation }))
vi.mock('@/ui/admin/contentStudio/racerLayeredRigAssets', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/admin/contentStudio/racerLayeredRigAssets')>(),
  rigArtworkSha256: vi.fn(async () => 'a'.repeat(64)),
}))
const emptyRequest = async (body?: Record<string, unknown>, route?: string) =>
  route === 'racer-rigs' ? (body?.action === 'status' ? { records: [] } : { record: null }) : { items: [] }
const key = 'src/assets/avatars/s1-red.webp'
const yellowKey = 'src/assets/avatars/s1-yellow-legendary.webp'
let editor: ReturnType<typeof createRacerRigEditor>

function control<T extends HTMLElement>(selector: string): T {
  const node = editor.querySelector<T>(selector)
  if (!node) throw new Error(`Missing control: ${selector}`)
  return node
}
function action(name: string) { return control<HTMLButtonElement>(`[data-action="racer-rig-${name}"]`) }
function artworkOption(artworkKey: string) {
  return control<HTMLButtonElement>(`[data-action="racer-rig-artwork-option"][data-artwork-key="${artworkKey}"]`)
}
function visibleArtworkOptions() {
  return [...editor.querySelectorAll<HTMLButtonElement>('[data-action="racer-rig-artwork-option"]')]
    .filter(option => !option.closest('[hidden]'))
}
function openGallery() {
  if (action('artwork-browser').getAttribute('aria-expanded') !== 'true') action('artwork-browser').click()
}
function showAllArtwork() {
  openGallery()
  if (action('legendary-only').getAttribute('aria-pressed') === 'true') action('legendary-only').click()
}
async function chooseRedCommon() {
  showAllArtwork()
  artworkOption(key).click()
  await vi.waitFor(() => {
    expect(control<HTMLElement>('.racer-rig-workspace').hidden).toBe(false)
    expect(action('artwork-browser').textContent).toContain('Red · Cup · Common')
  })
}
function slide(name: string, value: string) {
  const input = control<HTMLInputElement>(`input[aria-label="${name}"]`)
  input.value = value
  input.dispatchEvent(new Event('input'))
}
beforeEach(async () => {
  vi.clearAllMocks()
  localStorage.clear()
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(async () => {}) })
  editor = createRacerRigEditor(createRacerClient(vi.fn(emptyRequest)))
  document.body.append(editor)
  await editor.refresh()
  await vi.waitFor(() => expect(control<HTMLElement>('.racer-rig-workspace').hidden).toBe(false))
  await chooseRedCommon()
})
afterEach(() => { editor.dispose(); editor.remove(); vi.restoreAllMocks() })

it('adjusts a selected landmark, saves intensity and coordinates, then reloads the same profile', async () => {
  action('head').click()
  slide('Horizontal', '180')
  slide('Movement intensity', '55')
  expect(editor.dirty()).toBe(true)
  action('save').click()
  expect(editor.dirty()).toBe(false)
  expect(loadRigProfile(localStorage, key)).toMatchObject({ intensity: .55, rig: { head: [180, 43] } })
  editor.dispose(); editor.remove()
  editor = createRacerRigEditor(createRacerClient(vi.fn(emptyRequest)))
  document.body.append(editor)
  await editor.refresh()
  await chooseRedCommon()
  await vi.waitFor(() => expect(control<HTMLInputElement>('input[aria-label="Movement intensity"]').value).toBe('55'))
})

it('plays idle, accepts a tap from the artwork or button, updates intensity and stops on suspension', () => {
  action('play').click()
  expect(animation.play).toHaveBeenCalledWith(expect.objectContaining({ intensity: 1 }))
  control<HTMLCanvasElement>('.racer-rig-canvas').click()
  action('tap').click()
  expect(animation.tap).toHaveBeenCalledTimes(2)
  slide('Movement intensity', '40')
  expect(animation.intensity).toHaveBeenLastCalledWith(.4)
  editor.suspend()
  expect(animation.stop).toHaveBeenCalled()
  expect(action('tap').disabled).toBe(true)
  expect(editor.dirty()).toBe(true)
})

it('opens a searchable artwork gallery and returns to the workspace after choosing a pose', async () => {
  const browser = action('artwork-browser')
  expect(browser.getAttribute('aria-label')).toBe('Change artwork')
  expect(browser.getAttribute('aria-expanded')).toBe('false')
  expect(browser.textContent).toContain('Red · Cup · Common')
  const workArea = control<HTMLElement>('.racer-rig-work-area')

  showAllArtwork()
  expect(browser.getAttribute('aria-expanded')).toBe('true')
  expect(workArea.hidden).toBe(true)
  expect(action('legendary-only').getAttribute('aria-pressed')).toBe('false')
  expect(visibleArtworkOptions()).toHaveLength(16)
  expect(artworkOption(key).getAttribute('aria-pressed')).toBe('true')
  expect(artworkOption(yellowKey).getAttribute('aria-pressed')).toBe('false')
  expect(artworkOption(yellowKey).querySelector('img')?.getAttribute('src')).toBeTruthy()

  const search = control<HTMLInputElement>('input[aria-label="Search artwork"]')
  search.value = 'yellow'
  search.dispatchEvent(new Event('input'))
  expect(visibleArtworkOptions()).toHaveLength(4)
  expect(visibleArtworkOptions().every(option => option.dataset.artworkKey?.includes('yellow'))).toBe(true)
  action('legendary-only').click()
  expect(visibleArtworkOptions()).toHaveLength(2)
  expect(visibleArtworkOptions().every(option => option.dataset.artworkKey?.includes('legendary'))).toBe(true)

  artworkOption(yellowKey).click()
  await vi.waitFor(() => {
    expect(browser.getAttribute('aria-expanded')).toBe('false')
    expect(workArea.hidden).toBe(false)
    expect(control<HTMLElement>('.racer-rig-workspace').hidden).toBe(false)
    expect(browser.textContent).toContain('Yellow · Cup · Legendary')
  })
  openGallery()
  expect(artworkOption(yellowKey).getAttribute('aria-pressed')).toBe('true')
  browser.click()
  expect(browser.getAttribute('aria-expanded')).toBe('false')
  expect(workArea.hidden).toBe(false)
  expect(editor.dirty()).toBe(false)
})

it('keeps an unsaved rig when the artwork switch is cancelled', () => {
  slide('Movement intensity', '30')
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(false)
  openGallery()
  artworkOption(yellowKey).click()
  expect(confirm).toHaveBeenCalled()
  expect(action('artwork-browser').textContent).toContain('Red · Cup · Common')
  expect(editor.dirty()).toBe(true)
  expect(control<HTMLInputElement>('input[aria-label="Movement intensity"]').value).toBe('30')
  showAllArtwork()
  expect(artworkOption(key).getAttribute('aria-pressed')).toBe('true')
  expect(artworkOption(yellowKey).getAttribute('aria-pressed')).toBe('false')
  action('artwork-browser').click()
  expect(control<HTMLElement>('.racer-rig-work-area').hidden).toBe(false)
})

it('moves a joint with touch-style pointer coordinates at a scaled portrait size', () => {
  const overlay = control<HTMLElement>('.racer-rig-overlay')
  vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 50, 210, 280))
  const send = (name: string, x: number, y: number) => overlay.dispatchEvent(new MouseEvent(name, { bubbles: true, button: 0, clientX: x, clientY: y }))
  send('pointerdown', 120, 75)
  send('pointermove', 130, 80)
  send('pointerup', 130, 80)
  action('save').click()
  expect(loadRigProfile(localStorage, key).rig.head).toEqual([220, 60])
})

it('shows short codes and full joint names, without relying on colors', () => {
  expect(action('head').textContent).toBe('HD')
  expect(action('hair').textContent).toBe('HR')
  expect(action('eye0').textContent).toBe('LE')
  expect(action('eye1').textContent).toBe('RE')
  expect(action('eye0').getAttribute('aria-label')).toBe('Left eye')
  expect(action('eye1').getAttribute('aria-label')).toBe('Right eye')
  const picker = control<HTMLSelectElement>('select[aria-label="Selected joint"]')
  expect([...picker.options].map(option => option.text)).toContain('LE – Left eye')
  expect(picker.options).toHaveLength(10)
  picker.value = 'eye1'
  picker.dispatchEvent(new Event('change'))
  expect(action('eye1').getAttribute('aria-pressed')).toBe('true')
  expect(editor.dirty()).toBe(false)
})

it('uses E for a single visible eye and hides the absent eye', () => {
  action('eye1').click()
  const count = control<HTMLSelectElement>('select[aria-label="Visible eyes"]')
  count.value = '1'
  count.dispatchEvent(new Event('change'))
  expect(action('eye0').textContent).toBe('E')
  expect(action('eye1').hidden).toBe(true)
  expect(action('head').getAttribute('aria-pressed')).toBe('true')
})

function scaledOverlay() {
  const overlay = control<HTMLElement>('.racer-rig-overlay')
  vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 50, 210, 280))
  return overlay
}
function pointer(target: Element, name: string, x: number, y: number) {
  target.dispatchEvent(new MouseEvent(name, { bubbles: true, button: 0, clientX: x, clientY: y }))
}
function selectJoint(id: string) {
  const picker = control<HTMLSelectElement>('select[aria-label="Selected joint"]')
  picker.value = id
  picker.dispatchEvent(new Event('change'))
}

it('zooms and fits the art without editing the rig, with a separate pan mode', () => {
  const image = control<HTMLImageElement>('.racer-rig-image')
  const value = control<HTMLOutputElement>('.racer-rig-zoom-value')
  const overlay = scaledOverlay()
  expect(value.textContent).toBe('100%')
  action('zoom-in').click()
  expect(value.textContent).toBe('150%')
  const centered = image.style.transform
  expect(centered).toContain('scale(1.5)')
  action('pan').click()
  expect(action('pan').getAttribute('aria-pressed')).toBe('true')
  pointer(overlay, 'pointerdown', 120, 100)
  pointer(overlay, 'pointermove', 100, 80)
  pointer(overlay, 'pointerup', 100, 80)
  expect(image.style.transform).not.toBe(centered)
  expect(editor.dirty()).toBe(false)
  action('zoom-out').click()
  expect(value.textContent).toBe('100%')
  expect(action('pan').getAttribute('aria-pressed')).toBe('false')
  action('zoom-in').click()
  action('zoom-fit').click()
  expect(value.textContent).toBe('100%')
  expect(image.style.transform).toBe('translate(0%, 0%) scale(1)')
  expect(editor.dirty()).toBe(false)
})

it('maps a zoomed tap back to unscaled artwork coordinates when selecting an offscreen joint', () => {
  const overlay = scaledOverlay()
  action('zoom-in').click()
  selectJoint('prop')
  // At 150%, selected prop [298,206] centers to translation [-210,-29].
  // Scaled portrait client [134,187] is projected frame [228,274].
  pointer(overlay, 'pointerdown', 134, 187)
  pointer(overlay, 'pointerup', 134, 187)
  action('save').click()
  expect(loadRigProfile(localStorage, key).rig.prop).toEqual([292, 202])
})

it('hides zoom and the named joint selector while playing and keeps zoom when returning to edit', () => {
  action('zoom-in').click()
  action('play').click()
  expect(action('zoom-in').closest('[hidden]')).not.toBeNull()
  expect(control('select[aria-label="Selected joint"]').closest('[hidden]')).not.toBeNull()
  action('play').click()
  expect(action('zoom-in').closest('[hidden]')).toBeNull()
  expect(control('.racer-rig-zoom-value').textContent).toBe('150%')
})

function countJoints(label: string, value: string) {
  const count = control<HTMLSelectElement>(`select[aria-label="${label}"]`)
  count.value = value
  count.dispatchEvent(new Event('change'))
}

function jointOptions() {
  return [...control<HTMLSelectElement>('select[aria-label="Selected joint"]').options]
}

function chestLandmark(profile: ReturnType<typeof loadRigProfile>, id: string) {
  const point = rigLandmarks(profile).find(item => item.id === id)
  if (!point) throw new Error(`Missing chest landmark: ${id}`)
  return point
}

it('identifies both named chest joints and drags one independently on the artwork', () => {
  const before = defaultRigProfile(key)
  const left = chestLandmark(before, 'chest0')
  expect(action('chest0').textContent).toBe('LB')
  expect(action('chest1').textContent).toBe('RB')
  expect(action('chest0').getAttribute('aria-label')).toBe('Left chest')
  expect(action('chest1').getAttribute('aria-label')).toBe('Right chest')
  expect(jointOptions().map(option => option.text)).toEqual(expect.arrayContaining(['LB – Left chest', 'RB – Right chest']))

  const overlay = scaledOverlay()
  pointer(action('chest0'), 'pointerdown', 120, 120)
  pointer(overlay, 'pointermove', 130, 125)
  pointer(overlay, 'pointerup', 130, 125)
  expect(action('chest0').getAttribute('aria-pressed')).toBe('true')
  expect(action('chest1').getAttribute('aria-pressed')).toBe('false')
  expect(control<HTMLSelectElement>('select[aria-label="Selected joint"]').value).toBe('chest0')
  action('save').click()
  const saved = loadRigProfile(localStorage, key)
  expect(chestLandmark(saved, 'chest0')).toEqual({ ...left, x: left.x + 20, y: left.y + 10 })
  expect(chestLandmark(saved, 'chest1')).toEqual(chestLandmark(before, 'chest1'))
  expect(saved.rig.head).toEqual(before.rig.head)
})

it('saves and reloads independent chest radii and movement percentages', async () => {
  action('chest0').click()
  slide('Chest radius', '28')
  slide('Chest movement', '20')
  selectJoint('chest1')
  slide('Chest radius', '45')
  slide('Chest movement', '80')
  action('chest0').click()
  expect(control<HTMLInputElement>('input[aria-label="Chest radius"]').value).toBe('28')
  expect(control<HTMLInputElement>('input[aria-label="Chest movement"]').value).toBe('20')
  expect(editor.dirty()).toBe(true)
  action('save').click()
  expect(editor.dirty()).toBe(false)

  editor.dispose(); editor.remove()
  editor = createRacerRigEditor(createRacerClient(vi.fn(emptyRequest)))
  document.body.append(editor)
  await editor.refresh()
  await chooseRedCommon()
  selectJoint('chest0')
  expect(control<HTMLInputElement>('input[aria-label="Chest radius"]').value).toBe('28')
  expect(control<HTMLInputElement>('input[aria-label="Chest movement"]').value).toBe('20')
  selectJoint('chest1')
  expect(control<HTMLInputElement>('input[aria-label="Chest radius"]').value).toBe('45')
  expect(control<HTMLInputElement>('input[aria-label="Chest movement"]').value).toBe('80')
  selectJoint('head')
  expect(control('input[aria-label="Chest radius"]').closest('[hidden]')).not.toBeNull()
  expect(control('input[aria-label="Chest movement"]').closest('[hidden]')).not.toBeNull()
  expect(editor.dirty()).toBe(false)
})

it('can omit either the second chest joint or both and clears an absent selection', () => {
  selectJoint('chest1')
  countJoints('Chest joints', '1')
  expect(action('chest0').hidden).toBe(false)
  expect(action('chest1').hidden).toBe(true)
  expect(action('head').getAttribute('aria-pressed')).toBe('true')
  expect(jointOptions().map(option => option.value)).not.toContain('chest1')

  countJoints('Chest joints', '2')
  expect(action('chest1').hidden).toBe(false)
  selectJoint('chest0')
  countJoints('Chest joints', '0')
  expect(action('chest0').hidden).toBe(true)
  expect(action('chest1').hidden).toBe(true)
  expect(action('head').getAttribute('aria-pressed')).toBe('true')
  expect(jointOptions().map(option => option.value)).not.toContain('chest0')
  expect(jointOptions().map(option => option.value)).not.toContain('chest1')
  action('save').click()
  expect(rigLandmarks(loadRigProfile(localStorage, key)).some(point => point.id.startsWith('chest'))).toBe(false)
})

async function chooseArtwork(value: string, eyes: string, chest: string) {
  showAllArtwork()
  artworkOption(value).click()
  await vi.waitFor(() => {
    expect(control<HTMLElement>('.racer-rig-work-area').hidden).toBe(false)
    expect(control<HTMLElement>('.racer-rig-workspace').hidden).toBe(false)
    expect(control<HTMLSelectElement>('select[aria-label="Visible eyes"]').value).toBe(eyes)
    expect(control<HTMLSelectElement>('select[aria-label="Chest joints"]').value).toBe(chest)
  })
}

it('refreshes joint options when different saved profiles have the same joint count', async () => {
  await chooseArtwork(yellowKey, '1', '2')
  countJoints('Visible eyes', '2')
  countJoints('Chest joints', '1')
  action('save').click()

  await chooseArtwork(key, '2', '2')
  countJoints('Visible eyes', '1')
  action('save').click()
  expect(jointOptions()).toHaveLength(9)
  expect(jointOptions().map(option => option.value)).toContain('chest1')
  expect(jointOptions().map(option => option.value)).not.toContain('eye1')

  await chooseArtwork(yellowKey, '2', '1')
  expect(jointOptions()).toHaveLength(9)
  expect(jointOptions().map(option => option.value)).toContain('eye1')
  expect(jointOptions().map(option => option.value)).not.toContain('chest1')
})

it('finds artwork by either ID and shows both IDs in the gallery and workspace without fetching images during search', async () => {
  const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII='
  const thumbnail = { dataUrl, width: 2, height: 1 }
  const revision = 'a'.repeat(64)
  const identity = { id: 'racer-card:precision', label: 'Precision Racer', rarity: 'Legendary', car: 'blue', kind: 'racer-card' } as const
  const metadata = { revision, state: 'draft', updatedAt: 1 }
  const summary = { ...identity, ...metadata, thumbnail }
  const previous = { ...summary, revision: 'b'.repeat(64) }
  const racer = {
    ...metadata,
    definition: { id: 'apex-driver', label: 'Apex', avatar: { starterId: 'starter:rebel' }, cards: { Legendary: { id: identity.id, revision } } },
  }
  const readAsset = vi.fn(async () => ({ record: {
    ...metadata, thumbnail, content: { ...identity, artwork: { type: 'upload', ...thumbnail } },
  } }))
  const request = vi.fn(async (body?: Record<string, unknown>, route?: string) => {
    if (route === 'racer-rigs') return emptyRequest(body, route)
    if (route === 'racers') return { items: [racer] }
    return body ? readAsset() : { items: [summary, previous] }
  })

  editor.dispose(); editor.remove()
  editor = createRacerRigEditor(createRacerClient(request))
  document.body.append(editor)
  await editor.refresh()
  await vi.waitFor(() => expect(control<HTMLElement>('.racer-rig-workspace').hidden).toBe(false))
  openGallery()
  const uploadedKey = `upload:${identity.id}@${revision}`
  expect(artworkOption(uploadedKey).textContent).toContain('Art ID aaaaaaaa')
  expect(artworkOption(uploadedKey).textContent).toContain('Racer ID apex-driver')
  expect(artworkOption(`upload:${identity.id}@${previous.revision}`).textContent).toContain('No racer linked')
  expect(artworkOption(uploadedKey).querySelector('img')?.getAttribute('src')).toBe(dataUrl)
  const search = control<HTMLInputElement>('input[aria-label="Search artwork"]')
  for (const term of ['AAAAAAAA', 'racer id apex-driver']) {
    search.value = term
    search.dispatchEvent(new Event('input'))
    expect(visibleArtworkOptions()).toEqual([artworkOption(uploadedKey)])
  }
  expect(readAsset).not.toHaveBeenCalled()

  artworkOption(uploadedKey).click()
  await vi.waitFor(() => {
    expect(action('artwork-browser').textContent).toContain(identity.label)
    expect(action('artwork-browser').textContent).toContain('Art ID aaaaaaaa')
    expect(action('artwork-browser').textContent).toContain('Racer ID apex-driver')
    expect(control<HTMLElement>('.racer-rig-editor-identity').textContent).toContain('Art ID aaaaaaaa')
    expect(control<HTMLElement>('.racer-rig-editor-identity').textContent).toContain('Racer ID apex-driver')
    expect(control<HTMLElement>('.racer-rig-workspace').hidden).toBe(false)
    expect(control<HTMLImageElement>('.racer-rig-image').getAttribute('src')).toBe(dataUrl)
  })
  expect(readAsset).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith({ action: 'read', id: identity.id, revision }, 'content-studio')
})

it('defaults to a fitted Legendary and only shows Legendary artwork until the filter is disabled', async () => {
  editor.dispose(); editor.remove()
  editor = createRacerRigEditor(createRacerClient(vi.fn(emptyRequest)))
  document.body.append(editor)
  await editor.refresh()
  await vi.waitFor(() => expect(control<HTMLElement>('.racer-rig-workspace').hidden).toBe(false))
  expect(action('artwork-browser').textContent).toContain('Yellow · Cup · Legendary')

  openGallery()
  expect(action('legendary-only').getAttribute('aria-pressed')).toBe('true')
  expect(visibleArtworkOptions()).toHaveLength(8)
  expect(visibleArtworkOptions().every(option => option.dataset.artworkKey?.includes('legendary'))).toBe(true)
  expect(artworkOption(yellowKey).getAttribute('aria-pressed')).toBe('true')

  action('legendary-only').click()
  expect(action('legendary-only').getAttribute('aria-pressed')).toBe('false')
  expect(visibleArtworkOptions()).toHaveLength(16)
  expect(visibleArtworkOptions()).toContain(artworkOption(key))
  expect(artworkOption(yellowKey).getAttribute('aria-pressed')).toBe('true')
  expect(editor.dirty()).toBe(false)
})

it('offers custom Legendary artwork export without changing the active rig', () => {
  expect(action('export-legendary').textContent).toBe('Export Legendary artwork')
  expect(action('export-legendary').disabled).toBe(false)
  expect(action('artwork-browser').textContent).toContain('Red · Cup · Common')
  expect(editor.dirty()).toBe(false)
})
