// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createCupRoundEditor } from '@/ui/admin/cupRoundEditor'
import { createCupTrackPicker } from '@/ui/admin/cupTrackPicker'
import { createCupDraftPanel } from '@/ui/admin/cupDraftPanel'
import { cupEventId } from '@/ui/admin/cupEventId'

const own = { id: 'a'.repeat(64), key: 'mine', name: 'Harbor', author: 'You' }
const community = { id: 'b'.repeat(64), key: 'c'.repeat(64), name: 'Rally', author: 'Driver',
  preview: { points: [{ x: 0, y: 0 }, { x: 500, y: 500 }], closed: false, environmentId: 'desert' } }
const click = (root: HTMLElement, action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()

it('loads only on opening, toggles community, shows a preview and freezes the selected bytes', async () => {
  const request = vi.fn(async (body?: Record<string, unknown>) => body?.action === 'track-select'
    ? { ...community, content: 'frozen-community' } : { items: [body?.source === 'community' ? community : own] })
  const changed = vi.fn()
  const picker = createCupTrackPicker(request, changed, vi.fn())
  expect(request).not.toHaveBeenCalled()
  picker.root.open = true
  picker.root.dispatchEvent(new Event('toggle'))
  await vi.waitFor(() => expect(picker.root.textContent).toContain('Harbor'))
  click(picker.root, 'admin-cup-track-community')
  await vi.waitFor(() => expect(picker.root.textContent).toContain('Rally'))
  expect(picker.root.querySelector('svg')).not.toBeNull()
  expect(request).toHaveBeenCalledWith({ action: 'track-list', kind: 'all', source: 'community', q: '', sort: 'new' })
  click(picker.root, 'admin-cup-track-select')
  await vi.waitFor(() => expect(picker.content()).toBe('frozen-community'))
  expect(request).toHaveBeenCalledWith({ action: 'track-select', source: 'community', id: community.id, key: community.key })
  expect(picker.root.open).toBe(false)
})

it('ignores a late catalog result after switching source and refuses a changed selection revision', async () => {
  let resolveOwn: (value: unknown) => void = () => undefined
  const request = vi.fn((body?: Record<string, unknown>) => {
    if (body?.source === 'mine') return new Promise(resolve => { resolveOwn = resolve })
    return Promise.resolve(body?.action === 'track-select' ? { ...community, key: 'changed', content: 'wrong' } : { items: [community] })
  })
  const picker = createCupTrackPicker(request, vi.fn(), vi.fn())
  picker.root.open = true
  picker.root.dispatchEvent(new Event('toggle'))
  click(picker.root, 'admin-cup-track-community')
  await vi.waitFor(() => expect(picker.root.textContent).toContain('Rally'))
  resolveOwn({ items: [own] })
  await Promise.resolve()
  expect(picker.root.textContent).not.toContain('Harbor')
  click(picker.root, 'admin-cup-track-select')
  await vi.waitFor(() => expect(picker.root.textContent).toContain('Track revision changed'))
  expect(picker.content()).toBeUndefined()
})

it('preserves selected catalog bytes when moving rounds alongside manual imports', async () => {
  const request = vi.fn(async (body?: Record<string, unknown>) => body?.action === 'track-select' ?
    { ...own, content: 'selected-export' } : { items: [own] })
  const editor = createCupRoundEditor(vi.fn(), request)
  const rounds = [...editor.root.querySelectorAll<HTMLElement>('.admin-cup-round-card')]
  const picker = rounds[0]?.querySelector<HTMLDetailsElement>('.admin-cup-track-picker')
  if (!picker) throw new Error('Missing picker')
  picker.open = true
  picker.dispatchEvent(new Event('toggle'))
  await vi.waitFor(() => expect(picker.textContent).toContain('Harbor'))
  click(picker, 'admin-cup-track-select')
  await vi.waitFor(() => expect(picker.open).toBe(false))
  for (const [index, round] of rounds.slice(1).entries()) {
    const file = round.querySelector('input[type=file]')
    Object.defineProperty(file, 'files', { value: [{ size: 10, text: async () => `file-${index}` }] })
  }
  click(editor.root, 'admin-cup-round-down-0')
  expect((await editor.read()).tracks).toEqual(['file-0', 'selected-export', 'file-1'])
})

it('generates a stable readable event ID from the title without requiring manual input', () => {
  const { element } = createCupDraftPanel(vi.fn(), () => true)
  const inputs = element.querySelectorAll<HTMLInputElement>('.admin-cup-wizard-step:first-of-type input')
  const title = inputs[0] ?? element.querySelector<HTMLInputElement>('input[maxlength="80"]')
  const id = element.querySelector<HTMLInputElement>('input[maxlength="64"]')
  if (!title || !id) throw new Error('Missing event fields')
  title.value = 'Été Cup!'
  title.dispatchEvent(new Event('input'))
  expect(id.value).toMatch(/^ete-cup-[a-f0-9]{16}$/)
  expect(id.readOnly).toBe(true)
  const first = id.value
  title.dispatchEvent(new Event('input'))
  expect(id.value).toBe(first)
  expect(cupEventId('A'.repeat(80), '0123456789abcdef')).toHaveLength(64)
  expect(cupEventId('  ', '0123456789abcdef')).toBe('')
})


it('keeps an empty search page and its pagination when reopened', async () => {
  const request = vi.fn().mockResolvedValue({ items: [], cursor: 'next-page' })
  const picker = createCupTrackPicker(request, vi.fn(), vi.fn())
  picker.root.open = true
  picker.root.dispatchEvent(new Event('toggle'))
  await vi.waitFor(() => expect(picker.root.textContent).toContain('Continue to the next page'))
  picker.root.open = false
  picker.root.open = true
  picker.root.dispatchEvent(new Event('toggle'))
  expect(request).toHaveBeenCalledTimes(1)
  click(picker.root, 'admin-cup-track-next')
  expect(request).toHaveBeenLastCalledWith({ action: 'track-list', kind: 'all', source: 'mine', q: '', cursor: 'next-page' })
})

it.each(['mine', 'community'])('selects Drift from %s with the saved clock, then switches back to Race', async source => {
  const item = source === 'mine' ? own : community
  const drift = { ...item, drift: { seconds: 51, laps: 2 } }
  const request = vi.fn(async (body?: Record<string, unknown>) => {
    if (body?.action === 'track-list') return { items: [drift, own] }
    return body?.kind === 'drift' ? { ...drift, content: 'slide' } : { ...own, content: 'race' }
  })
  const editor = createCupRoundEditor(vi.fn(), request)
  click(editor.root, 'admin-cup-round-remove-2')
  click(editor.root, 'admin-cup-round-remove-1')
  const picker = editor.root.querySelector<HTMLDetailsElement>('.admin-cup-track-picker')
  if (!picker) throw new Error('Missing browser')
  picker.open = true
  picker.dispatchEvent(new Event('toggle'))
  if (source === 'community') click(picker, 'admin-cup-track-community')
  await vi.waitFor(() => expect(picker.textContent).toContain('Drift'))
  await vi.waitFor(() => expect(picker.querySelectorAll('.admin-cup-track-option')).toHaveLength(2))
  click(picker, 'admin-cup-track-select')
  await vi.waitFor(() => expect(editor.root.textContent).toContain('51s limit'))
  expect(request).toHaveBeenCalledWith({ action: 'track-select', id: item.id, key: item.key, source, kind: 'drift' })
  expect(await editor.read()).toEqual({ tracks: ['slide'], roundTimers: [51], roundSettings: [{ lighting: 'day', weather: 'clear', laps: 2 }] })
  picker.open = true
  picker.querySelectorAll<HTMLButtonElement>('.admin-cup-track-option')[1]?.click()
  await vi.waitFor(() => expect(editor.root.textContent).toContain('ROUND 1 · RACE'))
  expect((await editor.read()).roundTimers).toEqual([null])
})
