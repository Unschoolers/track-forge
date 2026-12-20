// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { requireFixture } from '../fixtures/requireFixture'
import type { StudioSummary } from '@/domain/contentStudio/catalog'
import { createBackgroundPicker, type ListBackgrounds } from '@/ui/admin/backgroundPicker'

const item: StudioSummary = { kind: 'card-background', id: 'dunes', label: 'Dunes', rarity: 'Common',
  car: 'red', revision: 'a'.repeat(64), state: 'published', publishedAt: 1, updatedAt: 1 }
const ref = { id: item.id, revision: item.revision }
const key = `${ref.id}@${ref.revision}`

function setup(list: ListBackgrounds) {
  const select = vi.fn()
  const picker = createBackgroundPicker({ list, select, inherit: 'Use season default' })
  const input = requireFixture(picker.element.querySelector('select'))
  function choose(value: string) {
    input.value = value
    input.dispatchEvent(new Event('change'))
  }
  return { ...picker, select, input, choose }
}

it('shows only published, distinct revisions and supports returning to inheritance', async () => {
  const next = { ...item, revision: 'b'.repeat(64) }
  const picker = setup(async () => [item, { ...item, id: 'draft', state: 'draft' }, { ...item, id: 'driver', kind: 'avatar' }, item, next])
  await Promise.resolve()
  expect([...picker.input.options].map(option => option.value)).toEqual(['', 'hearth', 'circuit', key, `dunes@${next.revision}`])
  picker.choose(key)
  expect(picker.select).toHaveBeenCalledWith(ref)
  picker.choose('')
  expect(picker.select).toHaveBeenLastCalledWith(undefined)
})

it('keeps a pinned scene visible while the library loads and respects an intervening edit', async () => {
  const picker = setup(async () => [item])
  picker.set(ref)
  expect(picker.input.value).toBe(key)
  picker.choose('circuit')
  await Promise.resolve()
  expect(picker.input.value).toBe('circuit')
  expect(picker.select).toHaveBeenCalledTimes(1)
})

it('preserves the saved revision on failure and rebinds its label after retry without editing', async () => {
  const list = vi.fn<ListBackgrounds>().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([item])
  const picker = setup(list)
  picker.set(ref)
  await Promise.resolve()
  const error = picker.element.querySelector<HTMLElement>('[role=status]')
  expect(error?.hidden).toBe(false)
  expect(picker.input.value).toBe(key)
  picker.element.querySelector('button')?.click()
  await Promise.resolve()
  expect(error?.hidden).toBe(true)
  expect(picker.input.selectedOptions[0]?.text).toContain('Dunes')
  expect(picker.input.value).toBe(key)
  expect(picker.select).not.toHaveBeenCalled()
})
